// work-context-discover.js - 白名单自发现
// 扫 wiki/projects/，找 frontmatter 含 tags: [project, ...] 但不在白名单的文件
// 写 discoveries.json + 飞书通知（复用日报通道）

const fs = require('fs');
const path = require('path');
const { FEISHU } = require('./config');
const { sendText } = require('./feishu');

const WHITELIST = path.join(__dirname, 'work-context-whitelist.json');
const CACHE_ROOT = path.join(__dirname, '..', '.work-context-cache');
const DISCOVERIES = path.join(CACHE_ROOT, 'discoveries.json');
const WIKI_ROOT = process.env.WIKI_PROJECTS_ROOT || require('path').join(__dirname, '..', 'data', 'wiki', 'projects');

function loadJson(p, defaultVal) {
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch { return defaultVal; }
}
function saveJson(p, obj) {
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf-8');
}

function isProjectFile(filepath) {
  try {
    const content = fs.readFileSync(filepath, 'utf-8');
    const fm = content.match(/^---\n([\s\S]*?)\n---/);
    if (!fm) return false;
    const front = fm[1];

    // 强信号: frontmatter 有 [project] tag
    const hasProjectTag = /tags:\s*\[[^\]]*project/i.test(front);

    // 弱信号: 有 frontmatter + H1 标题 + 文件名不在黑名单 (个人笔记/迁移/历史/无标题/隐藏目录)
    const hasFrontmatter = fm && fm[1].trim().length > 0;
    const hasH1 = /^# .+$/m.test(content);
    const filename = filepath.split('/').pop();

    // 排除隐藏目录文件（.claude / .mcp.json / .vscode 等）
    if (filename.startsWith('.')) return false;

    const blacklist = [
      /^wiki\.md$/, /AGENTS\.md/, /CLAUDE\.md/, /^未命名/,
      /human-eval-notes/, /kiro-memory-system/, /lesson-standard/,
      /memoria-human-eval/, /table-copy/, /thinkpad-t460-ai/,
      /work-report-agent-migrate/, /2018-05-04/, /\.txt\.md$/,
    ];
    const inBlacklist = blacklist.some(rx => rx.test(filename));

    // 强信号 OR (frontmatter + H1 + 非黑名单 + 非隐藏)
    return hasProjectTag || (hasFrontmatter && hasH1 && !inBlacklist);
  } catch { return false; }
}

function discoverNewProjects() {
  const whitelist = loadJson(WHITELIST, { projects: [] });
  const whitelistedNames = new Set(whitelist.projects.map(p => p.name));
  const existingDiscoveries = loadJson(DISCOVERIES, { candidates: [], confirmed: [] });

  const candidates = [];
  let files = [];
  try { files = fs.readdirSync(WIKI_ROOT); } catch { return { new: [], total: 0 }; }

  for (const f of files) {
    if (!f.endsWith('.md')) continue;
    const fullPath = path.join(WIKI_ROOT, f);
    if (!isProjectFile(fullPath)) continue;
    const name = f.replace(/\.md$/, '');
    if (whitelistedNames.has(name)) continue;
    // 已发现的也跳过
    if (existingDiscoveries.candidates.some(c => c.name === name && !c.confirmed)) continue;
    if (existingDiscoveries.confirmed.some(c => c.name === name)) continue;

    try {
      const stat = fs.statSync(fullPath);
      const content = fs.readFileSync(fullPath, 'utf-8');
      const fmMatch = content.match(/^---\n([\s\S]*?)\n---/);
      const firstHeading = content.match(/^# (.+)$/m);
      candidates.push({
        name,
        alias: firstHeading ? firstHeading[1].trim() : name,
        size_kb: Math.round(stat.size / 1024),
        mtime: stat.mtime.toISOString(),
        first_line: content.split('\n').find(l => l.trim() && !l.startsWith('---')) || '',
        discovered_at: new Date().toISOString(),
        confirmed: false,
      });
    } catch {}
  }

  if (candidates.length > 0) {
    existingDiscoveries.candidates = [
      ...(existingDiscoveries.candidates || []),
      ...candidates,
    ];
    saveJson(DISCOVERIES, existingDiscoveries);
  }
  return { new: candidates, total: existingDiscoveries.candidates.length };
}

async function notifyFeishu(candidates) {
  if (candidates.length === 0) return;
  let msg = `🔔 Work-Context 发现 ${candidates.length} 个新项目候选\n`;
  msg += `时间：${new Date().toLocaleString('zh-CN')}\n`;
  msg += `━━━━━━━━━━━━━━━━━\n`;
  for (const c of candidates) {
    msg += `• ${c.name} (${c.alias})\n`;
    msg += `  ${c.size_kb}KB | ${c.first_line.slice(0, 60)}\n`;
  }
  msg += `\n回复「确认」→ 全部加入白名单\n`;
  msg += `回复「确认 <name>」→ 加入指定项目\n`;
  msg += `回复「跳过 <name>」→ 标记为已忽略\n`;
  msg += `回复「全部跳过」→ 清空候选列表`;

  try {
    await sendText(FEISHU.chatId, msg);
  } catch (e) {
    console.error('[discover] feishu notify failed:', e.message);
  }
}

async function main() {
  const { new: candidates, total } = discoverNewProjects();
  console.log(`[discover] ${candidates.length} new candidates (${total} total in queue)`);
  if (candidates.length > 0) {
    await notifyFeishu(candidates);
  }
}

if (require.main === module) {
  main().catch(e => { console.error(e); process.exit(1); });
}

module.exports = { discoverNewProjects, notifyFeishu };
