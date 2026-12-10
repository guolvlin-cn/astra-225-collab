const { spawnSync } = require('child_process');

function contentToString(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(block => typeof block === 'string' ? block : (block.text || '')).join('\n');
  return String(content || '');
}

function buildPrompt(messages, system) {
  const lines = [
    'This is an isolated LLM backend request. Do not use tools, read files, or access external systems. Answer the requested content directly.',
  ];
  if (system) lines.push(`System:\n${contentToString(system)}`);
  for (const message of messages || []) {
    const role = message.role || 'user';
    lines.push(`${role[0].toUpperCase() + role.slice(1)}:\n${contentToString(message.content)}`);
  }
  return lines.join('\n\n');
}

function estimateTokens(text) {
  if (!text) return 0;
  const chinese = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const rest = text.length - chinese;
  return Math.ceil(chinese / 2 + rest / 0.75);
}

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

function getDateSystemPrompt() {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const weekday = ['日', '一', '二', '三', '四', '五', '六'][now.getDay()];
  return `今天的真实日期是 ${today}（周${weekday}）。请以此为准回答所有时间相关问题，不要使用模型内部的系统时间。`;
}

function runAstra(prompt, options) {
  const binary = options.binary || process.env.ASTRA_BIN || 'astra';
  const args = ['chat', '--no-resume', '-y', '--permission-mode', 'deny', '--json', '--no-color', '--stdin'];
  if (options.model) args.push('--model', options.model);
  const result = spawnSync(binary, args, {
    input: prompt,
    encoding: 'utf8',
    timeout: options.timeoutMs || 300000,
    maxBuffer: 100 * 1024 * 1024,
    killSignal: 'SIGTERM',
    env: { ...process.env, NO_COLOR: '1' },
  });
  if (result.error) throw result.error;
  let data;
  try {
    data = JSON.parse(result.stdout || '');
  } catch (error) {
    throw new Error(`Astra CLI returned non-JSON output (status=${result.status}): ${(result.stderr || '').slice(-300)}`);
  }
  if (result.status !== 0 || data.success !== true || data.final_state !== 'completed') {
    throw new Error(`Astra backend failed (status=${result.status}, final_state=${data.final_state || 'unknown'}): ${(data.warning || data.error_kind || result.stderr || '').toString().slice(-300)}`);
  }
  if ((data.tool_calls_count || 0) !== 0 || (data.tools_used || []).length !== 0) {
    throw new Error('Astra backend safety violation: tools were used in deny mode');
  }
  if (typeof data.text !== 'string' || !data.text.trim()) throw new Error('Astra backend returned empty text');
  return data;
}

async function llm(messages, options = {}) {
  const retries = options.retries === undefined ? 2 : options.retries;
  const prompt = buildPrompt(messages, options.system || getDateSystemPrompt());
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const raw = runAstra(prompt, options);
      if (options.returnThinking) {
        return { text: raw.text, thinking: '', raw, usage: raw.qualified_usage || {}, stopReason: raw.final_state };
      }
      return raw.text;
    } catch (error) {
      lastError = error;
      if (/safety violation/.test(error.message)) throw error;
      if (attempt < retries) {
        const wait = (attempt + 1) * 2000;
        console.warn(`[astra-llm] attempt ${attempt + 1} failed; retrying in ${wait / 1000}s: ${error.message.slice(0, 160)}`);
        await new Promise(resolve => setTimeout(resolve, wait));
      }
    }
  }
  throw lastError;
}

module.exports = { llm, estimateTokens, chunkByToken, getDateSystemPrompt, buildPrompt };
