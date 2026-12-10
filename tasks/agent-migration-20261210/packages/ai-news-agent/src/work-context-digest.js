// work-context-digest.js - 工作背景 mapreduce 消化主控
// 每周二 09:30 跑（晚 wiki 周一 12:00 一天）
// 对白名单 N 个 project 并发 spawn subagent 跑摘要+增量消化
//
// 流程：
//   1. 读 whitelist.json → 拿 N 个 project
//   2. 对每个 project 检查 last-digest-fp.txt 决定 cold/incremental
//   3. 4 并发 × 5 批（≤ 20 项目）mapreduce 跑 subagent
//   4. 收集结果，update _registry.json
//   5. 飞书通知完成/失败汇总
//
// 用法：node work-context-digest.js [--dry-run] [--project <name>]

const fs = require('fs');
const path = require('path');
const { llm } = require('../vendor/minimax-m3/client.js');
const { FEISHU } = require('./config');
const { sendText } = require('./feishu');
const WIKI_PROJECTS_ROOT = process.env.WIKI_PROJECTS_ROOT || require('path').join(__dirname, '..', 'data', 'wiki', 'projects');
const { loadRecentNotesForProject } = require('./work-context-notes-loader');

const WHITELIST = path.join(__dirname, 'work-context-whitelist.json');
const CACHE_ROOT = path.join(__dirname, '..', '.work-context-cache');
const REGISTRY = path.join(CACHE_ROOT, '_registry.json');
const DISCOVERIES = path.join(CACHE_ROOT, 'discoveries.json');

const CONCURRENCY = 4;            // R1/R5: 4 并发
const BATCH_COUNT = 5;            // R1/R5: 5 批
const SUBAGENT_TIMEOUT = 180;     // R2: 3min/单 subagent

// ===== 工具：带超时的 Promise（外层硬超时，不依赖 skill 内部重试） =====
// R2: 3min 上限，超时直接放弃，由下次 digest 重试
async function withTimeout(promise, ms, label) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          const e = new Error(`timeout after ${ms}ms (${label})`);
          e.code = 'ETIMEOUT';
          reject(e);
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// === 工具函数 ===

function loadJson(p, defaultVal) {
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch { return defaultVal; }
}
function saveJson(p, obj) {
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf-8');
}
function ensureDir(p) {
  if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
}
function fileFingerprint(p) {
  try { const s = fs.statSync(p); return `${s.mtimeMs}|${s.size}`; } catch { return null; }
}
function daysSince(ts) { return (Date.now() - ts) / (1000 * 60 * 60 * 24); }
function projectCacheDir(name) {
  // 把项目名 sanitize 成目录名（处理空格/中文/特殊字符）
  const safe = name.replace(/[\/\\:]/g, '_');
  return path.join(CACHE_ROOT, 'projects', safe);
}
function isFileStale(wikiPath, fpPath) {
  const current = fileFingerprint(wikiPath);
  const last = fs.existsSync(fpPath) ? fs.readFileSync(fpPath, 'utf-8').trim() : null;
  return { stale: current !== last, current, last };
}

function tierForMtime(wikiPath, whitelist) {
  // R3: ≤7d 5x, 8-15d 3x, >15d 1x
  try {
    const mtime = fs.statSync(wikiPath).mtimeMs;
    const days = daysSince(mtime);
    if (days <= whitelist.active_threshold_days) return 'active';
    if (days <= whitelist.warm_threshold_days) return 'warm';
    return 'cold';
  } catch { return 'cold'; }
}

function tierToMultiplier(tier) {
  return { active: 5, warm: 3, cold: 1 }[tier] || 1;
}

// === 核心：单 project 消化（subagent 内部任务 = 在主进程执行，省一次 IPC） ===
//
// 设计：subagent 在本架构里 = "独立 LLM 上下文"，主进程直接调 llm() 即可达到同样隔离效果。
// 真正的 sessions_spawn 仅在"主进程想释放自己的上下文"时使用；这里 LLM 调用本身不污染主上下文。
// 因此：map 阶段就是"对每个 project 调一次 llm 跑摘要"——并发用 Promise.all 控制，4 并发 × 5 批。

async function digestOneProject(project, wikiPath, mode, tier) {
  const dir = projectCacheDir(project.name);
  ensureDir(dir);
  const summaryPath = path.join(dir, 'summary.json');
  const fpPath = path.join(dir, 'last-digest-fp.txt');
  const logPath = path.join(dir, 'digest.log');

  const startTime = Date.now();
  const log = (msg) => {
    const line = `[${new Date().toISOString()}] [${project.name}] [${mode}/${tier}] ${msg}`;
    fs.appendFileSync(logPath, line + '\n');
    console.log(line);
  };

  try {
    const wikiContent = fs.readFileSync(wikiPath, 'utf-8');
    const fp = fileFingerprint(wikiPath);

    let existingSummary = null;
    if (fs.existsSync(summaryPath)) {
      try { existingSummary = JSON.parse(fs.readFileSync(summaryPath, 'utf-8')); } catch {}
    }

    const multiplier = tierToMultiplier(tier);
    const historyBudget = 1000 * multiplier;
    const deltaBudget = 1500 * multiplier;

    let prompt;
    // 加载最近 14 天的 Apple Notes 导出物（2026-06-05 律麟要求 wiki/notes 作为二级数据源）
    const notesSection = loadRecentNotesForProject(project.name);
    if (mode === 'cold' || !existingSummary) {
      // 冷启动：读全量 → 生成初始 history 摘要
      // 节选 wiki 内容（取前 N 字避免 prompt 爆）
      const truncated = wikiContent.length > 30000
        ? wikiContent.slice(0, 15000) + '\n\n[... 中间截断 ...]\n\n' + wikiContent.slice(-15000)
        : wikiContent;
      prompt = `你是技术项目摘要专家。请基于以下 wiki 项目页面内容 + 近期 Apple Notes，生成 ${historyBudget} 字以内的中文摘要。

要求：
- 提炼：项目目标/客户/核心进展/关键文档/卡点/下一步
- 不要照抄原文，要精炼
- 用 markdown bullet 列表
- 不要标题直接出 bullet
- Apple Notes 含原始会议要点/纪要，请融合进摘要

项目名：${project.name}（${project.alias}）
项目页内容：
\`\`\`
${truncated}
\`\`\`${notesSection}

输出（≤ ${historyBudget} 字）：`;
    } else {
      // 增量消化：现有 history + 提取 delta 块
      // delta = 上次消化后新增的 Update 块
      const lastFp = existingSummary.last_fp || '';
      // 简化：用 last_fp 时间戳和当前 wiki 全文 hash 对比
      // 实际：解析 ## Update YYYY-MM-DD HH:MM 块，提取 updated > lastDigestAt 的块
      const updateBlocks = parseUpdateBlocks(wikiContent);
      const lastDigestAt = existingSummary.last_digest_at || '1970-01-01T00:00:00Z';
      const newBlocks = updateBlocks.filter(b => b.timestamp > lastDigestAt);
      // 增量模式下也拼 Apple Notes（2026-06-05 律麟要求 notes 作为二级数据源）
      const deltaText = (newBlocks.slice(-10).map(b => b.content).join('\n\n') + (notesSection || '')).slice(0, 8000);

      if (!deltaText.trim()) {
        log('no new blocks, skip llm');
        existingSummary.last_fp = fp;
        existingSummary.last_digest_at = new Date().toISOString();
        saveJson(summaryPath, existingSummary);
        return { ok: true, project: project.name, mode, tier, skipped: true, elapsed: Date.now() - startTime };
      }

      prompt = `你是技术项目摘要增量压缩专家。请基于以下"历史摘要 + 新增内容"生成压缩后的新历史摘要。

要求：
- 总长 ≤ ${historyBudget} 字
- 保留历史关键信息（项目目标/客户/核心文档）
- 增量部分用 "[新] " 前缀标注
- 旧信息被新信息覆盖时，替换而非堆叠
- 用 markdown bullet

项目：${project.name}（${project.alias}）

==== 历史摘要 ====
${existingSummary.history || '（暂无）'}

==== 新增内容（${newBlocks.length} 块） ====
${deltaText}

输出新历史摘要（≤ ${historyBudget} 字）：`;
    }

    // 外层 3min 硬超时 + 内部只重试 1 次（外层失败由下次 digest 重试，避免拖慢批次）
    const text = await withTimeout(
      llm([{ role: 'user', content: prompt }], Math.ceil(historyBudget * 2), 1),
      SUBAGENT_TIMEOUT * 1000,
      `${project.name}/${mode}`
    );

    // 解析新 history 摘要
    const newHistory = text.trim();

    // 提取最新 delta 块（增量消化模式下），作为 delta 缓存
    let delta = '';
    if (mode === 'incremental' || (existingSummary && mode !== 'cold')) {
      const updateBlocks = parseUpdateBlocks(wikiContent);
      const lastDigestAt = (existingSummary && existingSummary.last_digest_at) || '1970-01-01T00:00:00Z';
      const newBlocks = updateBlocks.filter(b => b.timestamp > lastDigestAt);
      delta = newBlocks.slice(-5).map(b => `[${b.timestamp}] ${b.content.slice(0, 600)}`).join('\n').slice(0, deltaBudget);
    }

    const elapsed = Date.now() - startTime;
    const newSummary = {
      project: project.name,
      alias: project.alias,
      history: newHistory,
      delta,
      last_fp: fp,
      last_digest_at: new Date().toISOString(),
      tier,
      mode,
      char_count: newHistory.length,
      elapsed_ms: elapsed,
      update_count: (existingSummary && existingSummary.update_count) || 0,
    };
    saveJson(summaryPath, newSummary);
    fs.writeFileSync(fpPath, fp);
    log(`done in ${elapsed}ms, history=${newHistory.length}ch, delta=${delta.length}ch`);
    return { ok: true, project: project.name, mode, tier, elapsed, charCount: newHistory.length };
  } catch (e) {
    const elapsed = Date.now() - startTime;
    // 区分可重试 vs 永久错误
    const isTimeout = e.code === 'ETIMEOUT' || /timeout/i.test(e.message);
    const isTransient = isTimeout || /5\d\d|network|abort/i.test(e.message);
    log(`FAILED in ${elapsed}ms: ${e.message} (${isTransient ? 'transient→will retry next digest' : 'permanent'})`);
    return {
      ok: false,
      project: project.name,
      mode,
      tier,
      error: e.message,
      errorType: isTimeout ? 'timeout' : (isTransient ? 'transient' : 'permanent'),
      retriable: isTransient,
      elapsed,
    };
  }
}

// 解析 wiki markdown 的 ## Update YYYY-MM-DD HH:MM 块
function parseUpdateBlocks(content) {
  const blocks = [];
  const re = /^## Update (\d{4}-\d{2}-\d{2} \d{2}:\d{2})$/gm;
  let match;
  const positions = [];
  while ((match = re.exec(content)) !== null) {
    positions.push({ ts: match[1].replace(' ', 'T') + ':00Z', start: match.index + match[0].length });
  }
  for (let i = 0; i < positions.length; i++) {
    const end = i + 1 < positions.length ? positions[i + 1].start - ('## Update '.length + 20) : content.length;
    const blockContent = content.slice(positions[i].start, end).trim();
    blocks.push({ timestamp: positions[i].ts, content: blockContent });
  }
  return blocks;
}

// === 核心：mapreduce 调度 ===

async function runMapReduce(projects, mode, dryRun = false) {
  console.log(`[digest] start mode=${mode} projects=${projects.length} concurrency=${CONCURRENCY}`);
  const results = [];

  // 分批：4 并发 × 5 批 = 最多 20 个
  const batches = [];
  for (let i = 0; i < projects.length; i += CONCURRENCY) {
    batches.push(projects.slice(i, i + CONCURRENCY));
    if (batches.length >= BATCH_COUNT) break;
  }

  for (let bi = 0; bi < batches.length; bi++) {
    const batch = batches[bi];
    console.log(`[digest] batch ${bi + 1}/${batches.length}: ${batch.map(p => p.name).join(', ')}`);
    const batchResults = await Promise.all(
      batch.map(async (proj) => {
        const realWikiPath = `${WIKI_PROJECTS_ROOT}/${proj.name}.md`;
        if (dryRun) {
          return { ok: true, project: proj.name, mode, tier: '?', dryRun: true };
        }
        return digestOneProject(proj, realWikiPath, mode, proj.tier);
      })
    );
    results.push(...batchResults);
  }

  return results;
}

function updateRegistry(results) {
  const reg = loadJson(REGISTRY, { _schema: '...', updated: '', cache_root: CACHE_ROOT, projects: {} });
  for (const r of results) {
    if (!reg.projects[r.project]) reg.projects[r.project] = {};
    reg.projects[r.project] = {
      last_digest_at: new Date().toISOString(),
      last_mode: r.mode,
      last_tier: r.tier,
      last_ok: r.ok,
      last_error: r.error || null,
      last_error_type: r.errorType || null,
      last_retriable: r.retriable || false,
      last_elapsed_ms: r.elapsed || null,
      last_char_count: r.charCount || null,
    };
  }
  reg.updated = new Date().toISOString();
  saveJson(REGISTRY, reg);
}

async function sendFeishuSummary(results, mode) {
  const ok = results.filter(r => r.ok);
  const fail = results.filter(r => !r.ok);
  const skipped = results.filter(r => r.skipped);

  let msg = `🤖 Work-Context Digest | ${mode} mode\n`;
  msg += `时间：${new Date().toLocaleString('zh-CN')}\n`;
  msg += `━━━━━━━━━━━━━━━━━\n`;
  msg += `✅ 成功：${ok.length} | ⏭️ 跳过：${skipped.length} | ❌ 失败：${fail.length}\n`;
  msg += `总计：${results.length} 个项目\n`;
  if (ok.length > 0) {
    const total = ok.reduce((s, r) => s + (r.elapsed || 0), 0);
    msg += `⏱️ 总耗时：${(total / 1000).toFixed(1)}s\n`;
  }
  if (fail.length > 0) {
    msg += `\n失败项目：\n`;
    for (const f of fail.slice(0, 5)) {
      msg += `• ${f.project} (${f.tier}): ${f.error}\n`;
    }
  }
  msg += `\n🔧 下次消化：每周二 09:30 / 日报按需触发`;

  try {
    await sendText(FEISHU.chatId, msg);
  } catch (e) {
    console.error('[digest] feishu notify failed:', e.message);
  }
}

// === 入口 ===

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const projectArgIdx = args.indexOf('--project');
  const singleProject = projectArgIdx >= 0 ? args[projectArgIdx + 1] : null;

  const whitelist = loadJson(WHITELIST, null);
  if (!whitelist) {
    console.error('[digest] whitelist not found:', WHITELIST);
    process.exit(1);
  }

  let projects = whitelist.projects.filter(p => p.active);
  if (singleProject) {
    projects = projects.filter(p => p.name === singleProject);
  }

  // 计算 tier
  for (const p of projects) {
    const wikiPath = `${WIKI_PROJECTS_ROOT}/${p.name}.md`;
    p.tier = tierForMtime(wikiPath, whitelist);
  }

  console.log(`[digest] tier distribution:`, projects.reduce((acc, p) => {
    acc[p.tier] = (acc[p.tier] || 0) + 1; return acc;
  }, {}));

  // 决定 mode：cold or incremental
  // 简化为：调用者传 --cold 走 cold，否则 incremental
  const mode = args.includes('--cold') ? 'cold' : 'incremental';

  const results = await runMapReduce(projects, mode, dryRun);

  if (!dryRun) {
    updateRegistry(results);
    await sendFeishuSummary(results, mode);
  }

  const okCount = results.filter(r => r.ok).length;
  const failCount = results.filter(r => !r.ok).length;
  console.log(`[digest] done. ok=${okCount} fail=${failCount}`);
  process.exit(failCount > 0 ? 1 : 0);
}

if (require.main === module) {
  main().catch(e => { console.error(e); process.exit(1); });
}

module.exports = { digestOneProject, parseUpdateBlocks, tierForMtime, runMapReduce, withTimeout };
