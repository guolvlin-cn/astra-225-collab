// work-context-notes-loader.js
// 加载 wiki/notes/ 下与项目相关的最近笔记，递归所有子文件夹
//
// 2026-06-05 新增：律麟要求 AI 日报读工作背景时，把 Apple Notes 导出物
// 作为二级数据源。本模块职责：
//   1. 递归扫 wiki/notes/ 全部子目录（不漏嵌套）
//   2. 按别名关键词匹配 note 路径，过滤出与项目相关的 notes
//   3. 按 mtime 窗口过滤（只取最近 14 天的，避免 prompt 爆）
//   4. 返回拼接好的 markdown 段，供 digestOneProject 拼到 prompt 末尾
//
// 匹配规则（律麟确认）：
//   - note 路径含 `项目/<segment>/` 段即视为该 project 相关
//   - segment 来自 alias 的核心实体关键词（手写映射表，避免泛词误伤）
//   - 顶层文件夹 `周重点工作`/`product review`/`recruiting` 默认对所有 active 项目可见
//     （按需可关）
//
// 不做的事：
//   - 不做语义匹配（不读 note title 关键词），只做路径段匹配
//   - 不改 wiki/projects/<name>.md，不动现有 digest 流程
//   - 不做缓存（频次低：digest 每周二跑 1 次；增量触发也只 1 次/项目）

const fs = require('fs');
const path = require('path');

const NOTES_ROOT = process.env.WIKI_NOTES_ROOT || require('path').join(__dirname, '..', 'data', 'wiki', 'notes');

// 项目名/别名 → Apple Notes 子文件夹片段
// 只列有"具体客户/项目实体"的项目；泛词（Agent/平台/工具）不映射
// 多个 segment 用数组（"金盘"和"数字员工"都是金盘相关）
const ALIAS_TO_SEGMENTS = {
  'zhongding-ai-factory':     ['中鼎'],
  'hh-semiconductor-huaxian': ['华虹半导体'],
  'hh-semiconductor-move':    ['华虹半导体'],  // 同客户：华虹的 Move 项目共享华虹 notes
  'smic-ocr':                 ['中芯国际'],
  'smic-sow':                 ['中芯国际'],
  'nb-smic':                  ['中芯国际'],
  '06 金盘':                   ['金盘'],
  'digital-employee-jp':      ['金盘'],  // 数字员工 JP 也归金盘
  '09 永利casino':             ['永利casino'],
  'AI-platform':              [],  // AI 中台 — 泛词不映射
  'ai-platform-moi':          [],  // MOI 评估 — 泛词不映射
  // 其余项目（palantir/mo/ai-news-agent/work-report-agent/matrixclaw 等）默认不映射
  // 它们不在 Apple Notes 的"项目"文件夹下，无对应 notes
};

// 默认对所有项目可见的顶层文件夹（律麟的"周重点工作"等）
const ALWAYS_VISIBLE_FOLDERS = ['周重点工作', 'product review', 'recruiting'];

const RECENT_DAYS = 30;  // 只取最近 30 天的 notes（律麟 2026-06-06：超出 1 个月不关心）
const MAX_BYTES_PER_NOTE = 2000;  // 单 note body 截断
const MAX_TOTAL_BYTES = 96 * 1024;  // 整个 project 拼出的 notes 段总长上限 (96KB = 24K tokens)
// 30 天窗口下 zhongding 实际 34.9KB，96K cap 永不触发截断；保留 cap 是双保险
// WARN 阈值：当 notes 段超 64K 时 loader 主动告警（占 1M 上下文约 2%）
const WARN_BYTES = 64 * 1024;

/**
 * 递归收集 NOTES_ROOT 下所有 .md 文件（含子文件夹）
 * 返回 [{path, mtime, size}, ...]
 */
function collectAllNotes() {
  if (!fs.existsSync(NOTES_ROOT)) return [];
  const out = [];
  const stack = [NOTES_ROOT];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(fullPath);
        continue;
      }
      if (entry.isFile() && entry.name.endsWith('.md')) {
        try {
          const stat = fs.statSync(fullPath);
          out.push({ path: fullPath, relPath: path.relative(NOTES_ROOT, fullPath), mtime: stat.mtime, size: stat.size });
        } catch {}
      }
    }
  }
  return out;
}

/**
 * 判定一个 note 路径是否属于某 project
 * @param {string} relPath - note 相对 NOTES_ROOT 的路径，如 "项目/中鼎/2026-06-05 ...md"
 * @param {string} projectName
 * @param {string[]} segments - ALIAS_TO_SEGMENTS[projectName]
 * @returns {boolean}
 */
function belongsToProject(relPath, projectName, segments) {
  // 1. segment 匹配：`项目/<segment>/` 段路径
  if (segments && segments.length > 0) {
    for (const seg of segments) {
      // 用 path.sep 兼容（macOS = '/'）
      if (relPath.includes(`${path.sep}项目${path.sep}${seg}${path.sep}`) ||
          relPath.startsWith(`项目${path.sep}${seg}${path.sep}`)) {
        return true;
      }
    }
  }
  // 2. 顶层文件夹对所有 active 项目可见
  for (const folder of ALWAYS_VISIBLE_FOLDERS) {
    if (relPath.startsWith(`${folder}${path.sep}`)) return true;
  }
  return false;
}

/**
 * 加载与某项目相关的最近 notes，拼成 markdown 段
 * @param {string} projectName - 白名单项目名
 * @returns {string} 拼接好的 markdown 段（可能为空）
 */
function loadRecentNotesForProject(projectName) {
  const segments = ALIAS_TO_SEGMENTS[projectName] || [];
  // 如果既无 segment 也不在 always-visible 范围 → 跳过（节省扫描）
  // 但 always-visible 让"周重点工作"等顶层 notes 对所有项目可见
  // 所以不需要此 early return

  const allNotes = collectAllNotes();
  const cutoff = Date.now() - RECENT_DAYS * 86400 * 1000;
  const matching = allNotes
    .filter(n => n.mtime.getTime() >= cutoff)
    .filter(n => belongsToProject(n.relPath, projectName, segments))
    .sort((a, b) => b.mtime - a.mtime);  // 新的在前

  if (matching.length === 0) return '';

  const lines = [`\n\n==== 近期 Apple Notes（最近 ${RECENT_DAYS} 天，${matching.length} 条） ====\n`];
  let totalBytes = 0;
  let notesPushed = 0;  // 已实际 push 的 notes 数（用于截断提示算剩余）
  for (const n of matching) {
    if (totalBytes >= MAX_TOTAL_BYTES) {
      lines.push(`\n...（剩余 ${matching.length - notesPushed} 条 notes 因总长限制被截断）`);
      break;
    }
    const title = path.basename(n.relPath, '.md');
    const dateStr = n.mtime.toISOString().split('T')[0];
    lines.push(`\n--- [${dateStr}] ${title} ---`);
    lines.push(`(路径: notes/${n.relPath})`);
    try {
      let body = fs.readFileSync(n.path, 'utf-8');
      if (body.length > MAX_BYTES_PER_NOTE) {
        body = body.slice(0, MAX_BYTES_PER_NOTE) + '\n... (截断)';
      }
      lines.push(body);
      totalBytes += body.length;
      notesPushed++;
    } catch (e) {
      lines.push(`(读取失败: ${e.message})`);
      // 读取失败不计入 notesPushed
    }
  }
  // 接近上限警告（占 1M 上下文 1%+ 时提醒）
  if (totalBytes >= WARN_BYTES) {
    console.warn(
      `[notes-loader] WARN: project="${projectName}" notes 段 ${(totalBytes/1024).toFixed(1)}KB ` +
      `(>${WARN_BYTES/1024}KB 阈值) — 占 1M 上下文约 ${(totalBytes/1.5/1_000_000*100).toFixed(2)}%。` +
      `考虑缩 RECENT_DAYS 或 MAX_TOTAL_BYTES。`
    );
  }
  return lines.join('\n');
}

module.exports = {
  loadRecentNotesForProject,
  collectAllNotes,            // 导出供测试
  ALIAS_TO_SEGMENTS,          // 导出供测试
  ALWAYS_VISIBLE_FOLDERS,
  RECENT_DAYS,
};
