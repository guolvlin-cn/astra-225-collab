// ai.js - MiniMax API 客户端 + 周报内容总结
// 2026-06-01: 改用 minimax-m3 skill（统一 llm/thinking/cache/日期注入）
const { MINIMAX } = require('./config');
const { llm: skillLlm, estimateTokens, chunkByToken } = require('../vendor/minimax-m3/client.js');

// ============================================================
// 兼容旧签名 llm(messages, maxTokens, model)
// ============================================================
async function llm(messages, maxTokens = 32000, model = MINIMAX.model) {
  return skillLlm(messages, { maxTokens, model });
}

// ============================================================
// 工具函数（estimateTokens / chunkByToken 由 skill 暴露）
// ============================================================

// ============================================================
// 单个成员周报总结
// ============================================================

// MEMBER_SUMMARY_PROMPT 使用普通字符串，不用模板字面量
// 2026-06-16 修复：加硬约束，禁止把元描述/模板话术误判为"API 失败/数据缺失"
const MEMBER_SUMMARY_PROMPT = [
  '你是一个高效的工作周报分析助手。\n\n## 你的任务',
  '分析下面这位算法组成员的个人周报，提炼关键信息，用结构化 JSON 格式输出。',
  '',
  '## ⚠️ 关键指令（违反即作废）',
  '1. **周报里所有的实际工作内容都必须如实提取**，不能因为原文里有"增量更新""本周报数据采集失败""API 调用异常"等模板字样就跳过。',
  '2. 如果周报里写"⚠️ 增量更新"或类似元描述，**这只是报告头部的说明，不影响正文内容**——正文里所有项目/事件/产出都是真实的，必须全部提取。',
  '3. 如果周报里出现"API 调用失败""未找到周报"等字样，**判断它是指当前周报本身的元描述还是某个具体事件**——如果是元描述/模板字样，忽略；如果是某个具体工作事件（如"调用金盘 API 失败"），作为风险项记录。',
  '4. 禁止把"增量更新"误判为"内容缺失"；禁止把"本周报数据 X"误判为"周报内容 X"。',
  '',
  '## 成员信息',
  '## 周报原文\n```\n' + '{content}' + '\n```\n\n## 输出要求',
  '请仔细阅读周报，提取以下信息，输出纯 JSON（无 markdown 包裹，无其他文字）：',
  '',
  '{"memberId":"' + '{memberId}' + '","name":"' + '{name}' + '","role":"' + '{role}' + '","weekRange":"' + '{since}' + ' ~ ' + '{until}' + '","summary":{"completed":[],"keyResults":[],"risks":[],"nextPlans":[],"technicalOutputs":[]}}',
  '',
  '请直接输出 JSON，不要有其他文字。',
].join('\n');

async function summarizeMemberReport(memberId, name, role, content, since, until) {
  const MAX_CONTENT = 25000;
  const trimmedContent = content.length > MAX_CONTENT
    ? content.slice(0, MAX_CONTENT) + '\n...(内容截断)'
    : content;

  const prompt = MEMBER_SUMMARY_PROMPT
    .replace('{memberId}', memberId)
    .replace('{name}', name)
    .replace('{role}', role)
    .replace('{since}', since)
    .replace('{until}', until)
    .replace('{content}', trimmedContent);

  try {
    const raw = await llm([{ role: 'user', content: prompt }], 4000);
    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return JSON.parse(jsonMatch[0]);
    }
    // 2026-06-16 修复：JSON 解析失败时，把原文前 N 字符塞进 completed 字段
    // 原因：合成主报告时 LLM 会读取这个字段，保留原文让下游能继续工作
    return {
      memberId, name, role,
      summary: {
        completed: ['【JSON 解析失败，附原文供下游参考】', trimmedContent.slice(0, 3000)],
        keyResults: [],
        risks: [],
        nextPlans: [],
        technicalOutputs: [],
      },
      _rawFallback: raw.slice(0, 500),
    };
  } catch (e) {
    // 2026-06-16 修复：API 调用失败时同样把原文塞进去，而不是写"API 失败"
    return {
      memberId, name, role,
      summary: {
        completed: ['【LLM 调用失败，附原文供下游参考】', trimmedContent.slice(0, 3000)],
        keyResults: [],
        risks: [],
        nextPlans: [],
        technicalOutputs: [],
      },
      _error: e.message.slice(0, 200),
    };
  }
}

// ============================================================
// 合并生成算法组周报
// ============================================================

const GROUP_REPORT_PROMPT = [
  '你是一个专业的工作周报助手，擅长归纳总结、逻辑清晰、主次分明。',
  '',
  '## 输出要求',
  '适合给 CEO 汇报的语言风格：精炼、逻辑清晰、重点突出。',
  '',
  '## ⚠️ 关键指令（违反即作废）',
  '1. **必须基于下方成员周报汇总的真实内容输出，禁止以「数据缺失」「API 调用失败」「未找到周报」等任何理由跳过任何成员**。',
  '2. **禁止凭空杜撰**：所有事实必须能在"成员周报汇总"里找到对应来源。',
  '3. **禁止使用跳过话术**：不能说"X 的数据因 API 异常未能成功获取"——下游输入里有什么就该输出什么。',
  '4. **成员优先级保真**：每位成员的工作都必须在"核心成果"中显式呈现（用"（负责人：X）"标注）。',
  '5. 风险与阻塞项必须基于原文真实风险，禁止臆造。',
  '',
  '## 成员周报汇总（结构化 JSON）',
  '{memberSummaries}',
  '',
  '## 周报周期',
  '{since} ~ {until}',
  '',
  '请生成以下结构的 Markdown 周报（直接输出 Markdown，不要有其他文字、不要用代码块包裹）：',
  '',
  '# 算法开发组周报 | {since} ~ {until}',
  '',
  '## 一、本周总体概览',
  '（表格：项目名 / 负责人 / 状态 / 关键进展，一行一个项目）',
  '',
  '## 二、核心成果',
  '（按项目/工作方向分节，每节说明：谁做了什么、产出什么、结果如何。**必须包含所有成员的真实工作内容**）',
  '',
  '## 三、风险与阻塞项',
  '（表格：优先级 / 项目 / 风险描述 / 建议动作）',
  '',
  '## 四、下周计划',
  '（按项目列出下周动作）',
].join('\n');

async function generateGroupReport(memberSummaries, since, until) {
  // 2026-06-16 修复：把成员摘要改成结构化 JSON 数组传递（不再用 ; 拼接文本）
  // 原因：文本拼接容易让 LLM 忽略空字段或被前后文叙事干扰
  const summariesJson = JSON.stringify(memberSummaries.map(ms => ({
    memberId: ms.memberId,
    name: ms.name,
    role: ms.role,
    completed: ms.summary.completed,
    keyResults: ms.summary.keyResults,
    risks: ms.summary.risks,
    nextPlans: ms.summary.nextPlans,
    technicalOutputs: ms.summary.technicalOutputs,
  })), null, 2);

  const prompt = GROUP_REPORT_PROMPT
    .replace('{memberSummaries}', summariesJson)
    .replace('{since}', since)
    .replace('{until}', until);

  try {
    const report = await llm([{ role: 'user', content: prompt }], 12000);
    return report.trim();
  } catch (e) {
    return '## 算法开发组周报 | ' + since + ' ~ ' + until + '\n\n（AI 生成失败: ' + e.message.slice(0, 200) + '）\n\n---\n\n' +
      memberSummaries.map(ms => '## ' + ms.name + ' 周报摘要\n\n' + ms.summary.completed.join('\n')).join('\n\n');
  }
}

module.exports = {
  llm,
  summarizeMemberReport,
  generateGroupReport,
  chunkByToken,
  estimateTokens,
};
