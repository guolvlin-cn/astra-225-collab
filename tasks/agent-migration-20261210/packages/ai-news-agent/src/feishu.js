// feishu.js - 飞书消息推送（使用 Lark SDK）
const { Client } = require('@larksuiteoapi/node-sdk');
const { FEISHU } = require('./config');

let client = null;

function getClient() {
  if (!client) {
    client = new Client({
      appId: FEISHU.appId,
      appSecret: FEISHU.appSecret,
    });
  }
  return client;
}

/**
 * 发送富文本消息到飞书群
 * @param {string} content - 飞书 post 格式的 content JSON 字符串
 */
async function sendPost(chatId, content) {
  const lark = getClient();
  const resp = await lark.im.message.create({
    data: {
      receive_id: chatId,
      msg_type: 'post',
      content: JSON.stringify(content),
    },
    params: { receive_id_type: 'chat_id' },
  });
  if (resp.code !== 0) {
    throw new Error(`飞书发送失败: ${resp.msg}`);
  }
  return resp;
}

/**
 * 构建飞书 post 消息的 content（支持多文本块）
 * 格式参考：https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/im-v1/message/create
 */
function buildPostContent(blocks) {
  // blocks: [{ tag: 'text', text: '...' }, { tag: 'a', text: '链接', href: '...' }, ...]
  return {
    zh_cn: {
      title: '',
      content: blocks.map(block => [block]),
    },
  };
}

/**
 * 发送普通文本消息
 */
async function sendText(chatId, text) {
  const lark = getClient();
  const resp = await lark.im.message.create({
    data: {
      receive_id: chatId,
      msg_type: 'text',
      content: JSON.stringify({ text }),
    },
    params: { receive_id_type: 'chat_id' },
  });
  if (resp.code !== 0) {
    throw new Error(`飞书发送失败: ${resp.msg}`);
  }
  return resp;
}

/**
 * 格式化日期标题
 */
function formatReportDate(date) {
  const d = new Date(date);
  const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const dayName = weekdays[d.getDay()];
  return `${d.getMonth() + 1}月${d.getDate()}日 ${dayName}`;
}

/**
 * 生成日报卡片格式
 */
function buildDailyReport(items, date, isMonday = false, totalItems = 0) {
  const dateStr = formatReportDate(date);
  const title = isMonday
    ? `🤖 AI 资讯快报 | ${dateStr}（本周首日·扩大版）`
    : `🤖 AI 资讯快报 | ${dateStr}`;

  const subtitle = isMonday
    ? `📦 本周精选 ${totalItems} 条 · 今日呈现 Top ${items.length} 条`
    : `📦 本期 ${items.length} 条精选`;

  // 构建消息内容
  const blocks = [];

  // 标题
  blocks.push({ tag: 'text', text: title, text_style: { bold: true, font_size: 18 } });
  blocks.push({ tag: 'text', text: subtitle, text_style: { bold: false, font_size: 14, color: 'gray' } });
  blocks.push({ tag: 'text', text: '━━━━━━━━━━━━━━━━━', text_style: {} });
  blocks.push({ tag: 'text', text: ' ', text_style: {} });

  // 每条资讯
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const num = isMonday ? `[${i + 1}]` : `📌`;

    blocks.push({ tag: 'text', text: `${num} ${item.title}`, text_style: { bold: true } });
    blocks.push({ tag: 'text', text: `${item.source} | ${item.publishedAgo}`, text_style: { color: 'gray', font_size: 12 } });
    blocks.push({ tag: 'text', text: ' ' });

    if (item.aiSummary) {
      blocks.push({ tag: 'text', text: '💡 ' + item.aiSummary });
    } else if (item.summary) {
      blocks.push({ tag: 'text', text: '💡 ' + item.summary.slice(0, 200) });
    }
    blocks.push({ tag: 'text', text: ' ' });

    // 工作联系
    if (item.workConnection) {
      blocks.push({ tag: 'text', text: '🌟 ' + item.workConnection, text_style: { color: 'orange' } });
      blocks.push({ tag: 'text', text: ' ' });
    }

    // 行动建议
    if (item.actionSuggestion) {
      blocks.push({ tag: 'text', text: '💬 ' + item.actionSuggestion, text_style: { color: 'blue' } });
      blocks.push({ tag: 'text', text: ' ' });
    }

    blocks.push({ tag: 'text', text: `🔗 ${item.url}`, text_style: { color: 'grey' } });
    blocks.push({ tag: 'text', text: '━━━━━━━━━━━━━━━━━', text_style: {} });
    blocks.push({ tag: 'text', text: ' ', text_style: {} });
  }

  return buildPostContent(blocks);
}

/**
 * 发送日报
 */
async function sendDailyReport(items, date, workAnalysis, isMonday = false, totalItems = 0) {
  const content = buildDailyReport(items, date, isMonday, totalItems);

  console.log(`[feishu] 发送日报到群 ${FEISHU.chatId}，共 ${items.length} 条`);
  await sendPost(FEISHU.chatId, content);

  // 工作分析单独发一条
  if (workAnalysis) {
    await sleep(1000);
    const analysisContent = buildPostContent([
      { tag: 'text', text: '━━━━━━━━━━━━━━━━━', text_style: {} },
      { tag: 'text', text: '💡 律麟，本期对你的启发：', text_style: { bold: true, font_size: 16 } },
      { tag: 'text', text: ' ', text_style: {} },
      ...workAnalysis.split('\n').map(line => ({ tag: 'text', text: line, text_style: {} })),
      { tag: 'text', text: ' ', text_style: {} },
      { tag: 'text', text: '🔧 由 AI 资讯 Agent 生成 | 回复"详细/跳过/更多"可交互', text_style: { color: 'gray', font_size: 11 } },
    ]);
    await sendPost(FEISHU.chatId, analysisContent);
  }
}

/**
 * 发送周五周报汇总
 */
async function sendWeeklySummary(weeklyItems, weekLabel, workAnalysis) {
  const blocks = [
    { tag: 'text', text: `📊 本周 AI 资讯汇总 | ${weekLabel}`, text_style: { bold: true, font_size: 18 } },
    { tag: 'text', text: `📦 本周共采集 ${weeklyItems} 条精选资讯`, text_style: { color: 'gray', font_size: 14 } },
    { tag: 'text', text: '━━━━━━━━━━━━━━━━━', text_style: {} },
    { tag: 'text', text: ' ', text_style: {} },
  ];

  const content = buildPostContent(blocks);
  console.log(`[feishu] 发送周报汇总到群 ${FEISHU.chatId}`);
  await sendPost(FEISHU.chatId, content);

  if (workAnalysis) {
    await sleep(1000);
    const analysisContent = buildPostContent([
      { tag: 'text', text: '━━━━━━━━━━━━━━━━━', text_style: {} },
      { tag: 'text', text: `📈 本周趋势分析 | ${weekLabel}`, text_style: { bold: true, font_size: 16 } },
      { tag: 'text', text: ' ', text_style: {} },
      ...workAnalysis.split('\n').map(line => ({ tag: 'text', text: line, text_style: {} })),
      { tag: 'text', text: ' ', text_style: {} },
      { tag: 'text', text: '🔧 由 AI 资讯 Agent 生成 | 如需详细报告请回复"本周全部"', text_style: { color: 'gray', font_size: 11 } },
    ]);
    await sendPost(FEISHU.chatId, analysisContent);
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

module.exports = { sendPost, sendText, sendDailyReport, sendWeeklySummary, buildPostContent, buildDailyReport };
