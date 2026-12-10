// work-context-incremental.js - 日报热路径：单 project 按需增量消化
// 由 ai.js getRecentWorkContext() 在 wiki file mtime 变化时调用
// 不阻塞主日报太久：单 project LLM 调用 + 同步写缓存

const fs = require('fs');
const path = require('path');
const { digestOneProject, parseUpdateBlocks, tierForMtime } = require('./work-context-digest');

const WHITELIST = path.join(__dirname, 'work-context-whitelist.json');
const CACHE_ROOT = path.join(__dirname, '..', '.work-context-cache');
const WIKI_ROOT = process.env.WIKI_PROJECTS_ROOT || require('path').join(__dirname, '..', 'data', 'wiki', 'projects');

function loadJson(p, defaultVal) {
  try { return JSON.parse(fs.readFileSync(p, 'utf-8')); } catch { return defaultVal; }
}
function saveJson(p, obj) {
  fs.writeFileSync(p, JSON.stringify(obj, null, 2), 'utf-8');
}

/**
 * 单 project 增量消化（同步调用，~10-30s）
 * @returns {Promise<{ok, error?, summary?}>}
 */
async function ensureFresh(project) {
  const wikiPath = `${WIKI_ROOT}/${project.name}.md`;
  if (!fs.existsSync(wikiPath)) {
    return { ok: false, error: 'wiki file not found' };
  }

  const tier = tierForMtime(wikiPath, { active_threshold_days: 7, warm_threshold_days: 15 });
  return digestOneProject(project, wikiPath, 'incremental', tier);
}

/**
 * 读 cache 或触发增量消化（热路径入口）
 * @param {object} project - { name, alias }
 * @returns {Promise<{history, delta} | null>}
 */
async function readOrDigest(project) {
  const safe = project.name.replace(/[\/\\:]/g, '_');
  const summaryPath = path.join(CACHE_ROOT, 'projects', safe, 'summary.json');
  const wikiPath = `${WIKI_ROOT}/${project.name}.md`;

  if (!fs.existsSync(wikiPath)) return null;

  // 1. cache 存在 + fp 一致 → 直接读
  const fpPath = path.join(CACHE_ROOT, 'projects', safe, 'last-digest-fp.txt');
  const currentFp = (() => {
    try { const s = fs.statSync(wikiPath); return `${s.mtimeMs}|${s.size}`; } catch { return null; }
  })();
  const lastFp = fs.existsSync(fpPath) ? fs.readFileSync(fpPath, 'utf-8').trim() : null;

  if (currentFp && lastFp === currentFp && fs.existsSync(summaryPath)) {
    // 命中缓存
    const summary = loadJson(summaryPath, null);
    if (summary) {
      return { history: summary.history || '', delta: summary.delta || '' };
    }
  }

  // 2. cache 缺失或过期 → 同步消化
  const result = await ensureFresh(project);
  if (!result.ok) {
    console.error(`[work-context-incremental] digest failed for ${project.name}: ${result.error}`);
    // 兜底：返回旧 cache（哪怕过期了也比没有好）
    if (fs.existsSync(summaryPath)) {
      const summary = loadJson(summaryPath, null);
      if (summary) return { history: summary.history || '', delta: summary.delta || '' };
    }
    // 无任何 cache → 记录失败到 registry，下次 digest 重试
    const regPath = path.join(CACHE_ROOT, '_registry.json');
    const reg = loadJson(regPath, { projects: {} });
    reg.projects = reg.projects || {};
    reg.projects[project.name] = {
      last_digest_at: new Date().toISOString(),
      last_mode: 'incremental',
      last_tier: 'unknown',
      last_ok: false,
      last_error: result.error || 'unknown',
      last_error_type: result.errorType || 'unknown',
      last_retriable: result.retriable !== false,
      last_elapsed_ms: result.elapsed || null,
    };
    reg.updated = new Date().toISOString();
    try { saveJson(regPath, reg); } catch (e) { console.error('[incremental] registry update failed:', e.message); }
    return null;
  }

  // 3. 消化完成，读新 cache
  const summary = loadJson(summaryPath, null);
  if (summary) {
    // 更新 _registry（report 用）
    const regPath = path.join(CACHE_ROOT, '_registry.json');
    const reg = loadJson(regPath, { projects: {} });
    reg.projects = reg.projects || {};
    reg.projects[project.name] = {
      last_digest_at: new Date().toISOString(),
      last_mode: 'incremental',
      last_tier: summary.tier || 'unknown',
      last_ok: true,
      last_error: null,
      last_error_type: null,
      last_retriable: false,
      last_elapsed_ms: summary.elapsed_ms || null,
      last_char_count: summary.char_count || null,
    };
    reg.updated = new Date().toISOString();
    try { saveJson(regPath, reg); } catch (e) { console.error('[incremental] registry update failed:', e.message); }
    return { history: summary.history || '', delta: summary.delta || '' };
  }
  return null;
}

module.exports = { ensureFresh, readOrDigest };
