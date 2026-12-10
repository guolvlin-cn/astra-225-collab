// ai.js - AI 摘要 + 分析（通过 Astra CLI 使用 225 当前模型）
// 2026-12-10: 改用 Astra chat --permission-mode deny；无工具调用、无需 MiniMax 密钥
const fs = require('fs');
const path = require('path');
const { MINIMAX, USER_CONTEXT } = require('./config');

// news items 截断常量（2026-06-06 律麟要求：news 放 48K 防重要信息丢失）
// 1M 上下文预算：news items ≤ 48KB ≈ 3% 1M 窗口；22 项目 max prompt 总 9% 1M
const MAX_BYTES_PER_ITEM = 1500;      // 单条 news summary 上限（防单条 5KB+ 极端情况）
const MAX_TOTAL_ITEM_BYTES = 48 * 1024;  // 15 条 news 总长上限 48KB
const WARN_ITEM_TOTAL_BYTES = 32 * 1024;  // 超 32KB 时主动 WARN（占 1M 上下文约 2%）
const { llm: skillLlm } = require('../vendor/astra-llm/client.js');

// 兼容旧签名 llm(messages, maxTokens, retries)
async function llm(messages, maxTokens = 32000, retries = 3) {
  return skillLlm(messages, { maxTokens, retries });
}

/**
 * 从周报 markdown 内容中解析结构化项目信息
 * 提取：项目名、关键进展、卡点/风险、待追踪事项
 */
function extractProjectFromSection(lines, startIdx) {
  const projects = [];
  let i = startIdx;

  // 匹配 "#### 项目/xxx" 或 "#### xxx项目"
  const projectRe = /^#### (.+)$/;
  // 跳过表格行、分隔线、空行
  const skipRe = /^\||^---+|^[*#]|^\s*$/;

  while (i < lines.length) {
    const line = lines[i].trim();
    if (projectRe.test(line)) {
      const projectName = line.replace(projectRe, '$1').replace(/^项目\//, '');
      // 过滤掉非项目条目（文件路径、特殊标记）
      if (/^[~=\/]/.test(projectName.trim()) || projectName.includes('agent/')) {
        i++; continue;
      }
      const items = [];
      let j = i + 1;

      while (j < lines.length) {
        const nextLine = lines[j].trim();
        // 遇到下一个项目 heading 就停
        if (projectRe.test(lines[j])) break;
        // 跳过纯表格行
        if (/^\|.*\|$/.test(nextLine) && !nextLine.includes('-')) { j++; continue; }
        if (skipRe.test(nextLine)) { j++; continue; }
        // 收集关键句（含问题、风险、待、计划、完成等关键词）
        if (nextLine && nextLine.length > 10) {
          // 标注类型
          let tag = '';
          if (/问题|卡点|受阻|风险|bug/i.test(nextLine)) tag = '[❌卡点]';
          else if (/待|计划|下一步|跟进|pending/i.test(nextLine)) tag = '[📋待办]';
          else if (/完成|解决|已|上线|交付|重大版本|突破/i.test(nextLine)) tag = '[✅完成]';
          else tag = '[📝]';

          // 截取前120字符
          const text = nextLine.slice(0, 120);
          items.push(`${tag} ${text}`);
        }
        j++;
      }

      if (items.length > 0) {
        projects.push({ name: projectName, items: items.slice(0, 8) });
      }
      i = j;
    } else {
      i++;
    }
  }

  return projects;
}

/**
 * 解析单份周报为结构化上下文
 */
function parseWeeklyReport(filepath) {
  try {
    const content = fs.readFileSync(filepath, 'utf-8');
    const lines = content.split('\n');

    // 从标题行提取日期范围
    const titleMatch = content.match(/(\d{4}-\d{2}-\d{2}) ~ (\d{4}-\d{2}-\d{2})/);
    const weekLabel = titleMatch
      ? `${titleMatch[1]}~${titleMatch[2]}`
      : path.basename(filepath, '.md');

    // 提取 ## 📌 本周完成 之后的段落
    const completeIdx = lines.findIndex(l => l.trim() === '## 📌 本周完成');
    if (completeIdx === -1) return null;

    // 找下一个顶极标题
    let endIdx = lines.length;
    for (let i = completeIdx + 1; i < lines.length; i++) {
      if (lines[i].startsWith('## ')) { endIdx = i; break; }
    }

    const sectionLines = lines.slice(completeIdx, endIdx);
    const projects = extractProjectFromSection(sectionLines, 0);

    return { weekLabel, projects };
  } catch {
    return null;
  }
}

/**
 * 读取白名单内 project 的工作背景（来自 wiki）
 * 替换旧版 ~/report 周报数据源 → wiki 源（更细粒度、更新更频繁）
 * 流程：对每个 project 调 readOrDigest（cache 命中秒读，cache miss 同步消化）
 * 4 并发 batch 跑，避免单 project 拖累
 */
async function getRecentWorkContext(_weeks = 4) {
  const fsLocal = require('fs');
  const pathLocal = require('path');
  const whitelistPath = pathLocal.join(__dirname, 'work-context-whitelist.json');
  let whitelist;
  try {
    whitelist = JSON.parse(fsLocal.readFileSync(whitelistPath, 'utf-8'));
  } catch (e) {
    console.error('[ai] whitelist not found:', whitelistPath);
    return '';
  }
  const projects = (whitelist.projects || []).filter(p => p.active);
  if (projects.length === 0) return '';

  const { readOrDigest } = require('./work-context-incremental');
  // 4 并发跑（mapreduce 模式，单 project 失败不影响其他）
  const CONCURRENCY = 4;
  const results = [];
  for (let i = 0; i < projects.length; i += CONCURRENCY) {
    const batch = projects.slice(i, i + CONCURRENCY);
    const batchResults = await Promise.all(
      batch.map(async (p) => {
        try {
          const r = await readOrDigest(p);
          return r ? { ok: true, project: p, ...r } : { ok: false, project: p };
        } catch (e) {
          console.error(`[ai] work-context read failed for ${p.name}:`, e.message);
          return { ok: false, project: p, error: e.message };
        }
      })
    );
    results.push(...batchResults);
  }

  const ok = results.filter(r => r.ok);
  if (ok.length === 0) {
    console.warn('[ai] work-context: 0 projects have data, returning empty');
    return '';
  }

  const lines = ['\n\n===== 律麟近期工作背景（wiki 数据源）=====\n'];
  for (const r of ok) {
    lines.push(`【${r.project.alias || r.project.name}】`);
    if (r.history) {
      lines.push('  [历史摘要]');
      for (const ln of r.history.split('\n').slice(0, 12)) {
        if (ln.trim()) lines.push(`    ${ln}`);
      }
    }
    if (r.delta) {
      lines.push('  [近期更新]');
      for (const ln of r.delta.split('\n').slice(0, 8)) {
        if (ln.trim()) lines.push(`    ${ln}`);
      }
    }
    lines.push('');
  }
  return lines.join('\n');
}

/**
 * 为单条资讯生成中文摘要
 */
async function summarizeItem(item) {
  const prompt = `请用中文简洁概括以下资讯的核心内容，只输出摘要正文，不要解释：

标题：${item.title}
来源：${item.source} (${item.publishedAgo})
${item.summary ? `内容：${item.summary}` : ''}`;

  try {
    const summary = await llm([
      { role: 'user', content: prompt }
    ], 400);
    // 截断到 120 字（留余量），避免超长
    const trimmed = summary.trim().slice(0, 120);
    return trimmed;
  } catch (e) {
    console.error('[ai] 摘要失败:', e.message);
    return item.summary || '';
  }
}

/**
 * 为多条资讯生成对用户工作的联系分析（双向关联）
 * 1. 新闻 → 工作影响（原有）
 * 2. 工作 → 值得关注的外部进展（新增）
 */
async function generateWorkAnalysis(items) {
  const workContext = await getRecentWorkContext(4);

  const context = `
用户背景：
- 姓名：${USER_CONTEXT.name}
- 职位：${USER_CONTEXT.role}
- 关注领域：${USER_CONTEXT.interests.join('、')}
- 关注焦点：${USER_CONTEXT.workFocus}

⚠️ 项目清单与客户名约束（重要，违反即作废）：
1. 下方「===== 律麟近期工作背景（wiki 数据源）=====」中列出的项目为唯一权威来源，
   请用其中【】括号内的 alias 作为客户/项目名（已校对过正确写法）。
2. **禁止编造 wiki 中不存在的客户名或公司名**（历史上曾出现"华力威"这样的错名。
   矩阵起源当前半导体客户主要为"华虹半导体"/"中芯国际 SMIC"等，以 wiki 实际清单为准）。
3. 当 wiki 中没有某项目时，直接跳过，不要写"暂无"或编造关联。
${workContext}
`;

  const itemList = items.slice(0, 15).map((item, i) => {
    // 2026-06-06 律麟要求：news items 加 maxBytes 截断防 1M 上下文超限
    // 单条 summary 上限 + 15 条总长上限 + WARN 阈值
    let summary = item.summary || '（无摘要）';
    if (summary.length > MAX_BYTES_PER_ITEM) {
      summary = summary.slice(0, MAX_BYTES_PER_ITEM) + '\n...（截断）';
    }
    return `
${i + 1}. 【${item.source}】${item.title}
   链接：${item.url}
   摘要：${summary}
   ${item.githubStars ? `⭐ ${item.githubStars} stars | 语言: ${item.githubLang || '未知'}` : ''}`;
  });
  // 总量截断（极端场景：某些来源如 GitHub 长 README，单条超 5KB）
  const itemListStr = itemList.join('\n');
  let finalItemList = itemListStr;
  let itemListBytes = itemListStr.length;
  if (itemListBytes > MAX_TOTAL_ITEM_BYTES) {
    // 简单截断到上限（保留前 N 条）
    const truncated = itemList.slice(0).reduce((acc, cur, i) => {
      if (acc.length + cur.length + 1 > MAX_TOTAL_ITEM_BYTES) {
        acc.push(`\n...（剩余 ${15 - i} 条 news 因总长限制被截断）`);
        return acc;
      }
      acc.push(cur);
      return acc;
    }, []).join('\n');
    finalItemList = truncated;
    itemListBytes = truncated.length;
  }
  if (itemListBytes >= WARN_ITEM_TOTAL_BYTES) {
    console.warn(
      `[news-loader] WARN: 15 条 news items 总长 ${(itemListBytes/1024).toFixed(1)}KB ` +
      `(>${WARN_ITEM_TOTAL_BYTES/1024}KB 阈值) — 占 1M 上下文约 ${(itemListBytes/1.5/1_000_000*100).toFixed(2)}%。` +
      `考虑缩 MAX_BYTES_PER_ITEM 或 MAX_TOTAL_ITEM_BYTES。`
    );
  }

  const prompt = `你是${USER_CONTEXT.name}的AI助手，${USER_CONTEXT.role}。请对以下本周AI资讯做双向关联分析：

① 新闻 → 工作影响：从资讯中发现哪些对用户当前工作有直接价值的机会或风险
② 工作 → 外部进展：结合用户当前项目（见下方工作背景），指出哪些外部资讯值得关注

${context}

资讯列表：
${itemList}

请按以下格式输出（用飞书支持的markdown）：

## 🔍 本期资讯与你的工作联系

【开源技术 × 产品结合】
针对值得跟进的开源技术/工具/GitHub项目，说明：
• 技术名称：（GitHub项目请用 "owner/repo" 格式）
• 适配场景：（结合用户工作场景）
• 开源库地址：（如有请附上）
• 跟进建议：（1-2句）

【GitHub 热点 × 值得关注】
• 项目名 & 简介
• 核心技术亮点
• 对用户工作的潜在价值
• Star 数（反映社区热度）

【论文 × 研究跟进】
• 论文标题
• 核心贡献：（1-2句）
• 论文地址：（附链接）
• 对工作的潜在价值：（1-2句）

【行业动态 × 战略参考】
哪些行业动态值得在产品规划中参考？

## 🔄 你的工作 × 本期资讯（值得关注的外部进展）

遍历上方工作背景 wiki 中列出的**所有项目**（不要只挑 1-2 个最像的），
对每个项目评估本期资讯是否有值得关注的外部进展，格式：
• 【项目 alias】：哪条新闻值得关注 + 为什么（1-2句）

**要求**：
- wiki 中有 N 个项目，输出应尽量覆盖 5-10 个最相关的项目，不是一两个
- 半导体/制造业相关项目（华虹、中芯国际、中鼎流体、宁波中芯等）应优先覆盖
- 完全没有关联的项目可以省略，但不要漏掉半导体/制造业这种高关联领域
- 项目名一律使用 wiki 【】 中的 alias，不要自行简称或改名

## 💡 行动建议（3-5条）

按优先级列出最值得立即行动的事项，每条包含：
• 行动：具体做什么
• 理由：为什么重要
• 预期收益：有什么价值

注意：只输出有价值的内容，如果没有合适的请如实说明"暂无特别值得跟进的"。`;

  try {
    const analysis = await llm([
      { role: 'user', content: prompt }
    ], 2500);
    return analysis.trim();
  } catch (e) {
    console.error('[ai] 工作分析失败:', e.message);
    return '（AI分析生成失败，可手动查看上方内容）';
  }
}

/**
 * 批量生成单条摘要（带并发控制）
 */
async function summarizeItems(items, concurrency = 2) {
  const results = [];
  for (let i = 0; i < items.length; i += concurrency) {
    const batch = items.slice(i, i + concurrency);
    const batchResults = await Promise.all(batch.map(item => summarizeItem(item)));
    batch.forEach((item, j) => {
      results.push({ ...item, aiSummary: batchResults[j] });
    });
    if (i + concurrency < items.length) {
      await sleep(1000); // 避免限速
    }
  }
  return results;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { summarizeItem, summarizeItems, generateWorkAnalysis, llm };
