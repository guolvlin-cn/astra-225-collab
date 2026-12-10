// minimax-m3 client.js
// M3 Anthropic 兼容 API 封装
// 配套 SKILL.md 使用

// 用 Node 18+ 内置 fetch，零依赖
const fs = require('fs');
const path = require('path');

// ===== 配置 =====
const CONFIG = {
  baseUrl: 'https://api.minimaxi.com/anthropic',
  model: 'MiniMax-M3',
  // 缓存当天日期，同一天内多次调用用同一字符串 → prompt cache 命中
  _dateCache: null,
  _dateCacheDay: null,
};

// ===== Token =====
function getToken() {
  if (process.env.MINIMAX_API_KEY) return process.env.MINIMAX_API_KEY;
  throw new Error('MINIMAX_API_KEY environment variable is required');
}

// ===== Client（用 fetch） =====
let _token = null;
function getAuthHeaders() {
  if (!_token) _token = getToken();
  return {
    'Content-Type': 'application/json',
    'x-api-key': _token,
    'anthropic-version': '2023-06-01',
  };
}

async function callApi(body, timeoutMs = 120000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(`${CONFIG.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      const err = new Error(`HTTP ${resp.status}: ${errText.slice(0, 500)}`);
      err.response = { status: resp.status, data: errText };
      throw err;
    }
    return await resp.json();
  } finally {
    clearTimeout(timer);
  }
}

// ===== 日期注入（带日内缓存） =====
function getDateSystemPrompt() {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  // 同一天复用同一字符串 → prompt cache 命中
  if (CONFIG._dateCacheDay === today && CONFIG._dateCache) return CONFIG._dateCache;
  const weekday = ['日','一','二','三','四','五','六'][now.getDay()];
  CONFIG._dateCache = `今天的真实日期是 ${today}（周${weekday}）。请以此为准回答所有时间相关问题，不要使用模型内部的系统时间。`;
  CONFIG._dateCacheDay = today;
  return CONFIG._dateCache;
}

// ===== 解析 content 块 =====
function parseContent(content) {
  if (!Array.isArray(content)) return { text: '', thinking: '', raw: content };
  const textBlock = content.find(c => c.type === 'text');
  const thinkingBlock = content.find(c => c.type === 'thinking');
  return {
    text: textBlock?.text || '',
    thinking: thinkingBlock?.thinking || '',
    raw: content,  // 多轮回带用整个数组
  };
}

// ===== 主调用函数 =====
/**
 * @param {Array<{role,content}>} messages
 * @param {Object} [opts]
 * @param {string} [opts.system]       - system prompt（不传则注入日期）
 * @param {number} [opts.maxTokens=32000]
 * @param {string} [opts.model]
 * @param {number} [opts.retries=3]
 * @param {boolean} [opts.returnThinking=false] - true 返回 {text,thinking,raw,usage}
 * @param {Object} [opts.thinking]    - {type:'adaptive'|'enabled', budget_tokens?:number}
 * @param {number} [opts.temperature]
 * @param {number} [opts.topP]
 * @returns {Promise<string|Object>}
 */
async function llm(messages, opts = {}) {
  const {
    system: userSystem,
    maxTokens = 32000,
    model = CONFIG.model,
    retries = 3,
    returnThinking = false,
    thinking = { type: 'adaptive' },
    temperature,
    topP,
  } = opts;

  // 优先用用户的 system，追加日期（确保 prompt cache key 稳定）
  let system = userSystem || '';
  const datePrompt = getDateSystemPrompt();
  system = system ? `${system}\n\n${datePrompt}` : datePrompt;

  const body = {
    model,
    max_tokens: maxTokens,
    system,
    messages,
  };
  if (thinking) body.thinking = thinking;
  if (temperature !== undefined) body.temperature = temperature;
  if (topP !== undefined) body.top_p = topP;

  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const resp = await callApi(body);
      const { text, thinking: t, raw } = parseContent(resp.content);
      if (returnThinking) {
        return {
          text,
          thinking: t,
          raw,
          usage: resp.usage || {},
          stopReason: resp.stop_reason,
        };
      }
      // 没拿到 text 就 fallback 到 thinking 末尾（M3 行为兼容）
      if (!text && t) {
        const tail = t.slice(-500);
        const lastPunct = Math.max(tail.lastIndexOf('。'), tail.lastIndexOf('.'));
        return lastPunct >= 0 ? tail.slice(lastPunct + 1).trim() : tail.slice(-300).trim();
      }
      return text;
    } catch (e) {
      lastErr = e;
      const status = e.response?.status;
      const isAbort = e.name === 'AbortError';
      const isRetryable =
        (status >= 500 && status < 600) ||
        isAbort;
      if (attempt < retries && isRetryable) {
        const wait = (attempt + 1) * 5000;
        console.warn(`[minimax-m3] 调用失败(${e.message})，${wait / 1000}s 后重试...`);
        await new Promise(r => setTimeout(r, wait));
        continue;
      }
      throw e;
    }
  }
  throw lastErr;
}

// ===== 工具：估算 token 数（粗算） =====
function estimateTokens(text) {
  if (!text) return 0;
  const chinese = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const rest = text.length - chinese;
  return Math.ceil(chinese / 2 + rest / 0.75);
}

// ===== 工具：按 token 切块 =====
function chunkByToken(text, maxTokens = 8000) {
  const paragraphs = text.split(/\n\n+/);
  const chunks = [];
  let current = '';
  let currentTokens = 0;
  for (const para of paragraphs) {
    const paraTokens = estimateTokens(para);
    if (currentTokens + paraTokens > maxTokens && current.length > 0) {
      chunks.push(current.trim());
      current = para;
      currentTokens = paraTokens;
    } else {
      current += '\n\n' + para;
      currentTokens += paraTokens;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

module.exports = {
  llm,
  parseContent,
  estimateTokens,
  chunkByToken,
  getDateSystemPrompt,
  CONFIG,
};
