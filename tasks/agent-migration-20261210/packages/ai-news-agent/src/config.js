const path = require('path');
const AGENT_DIR = process.env.AI_NEWS_AGENT_DIR || path.resolve(__dirname, '..');

// AI 资讯快报 Agent 配置
// ============================================================

const FEISHU = {
  appId: process.env.FEISHU_APP_ID || '',
  appSecret: process.env.FEISHU_APP_SECRET || '',
  chatId: process.env.FEISHU_CHAT_ID || '',
};

// 2026-06-01: 升级到 MiniMax-M3（上下文 1,000,000）
// maxTokens 是输出上限（4K），与上下文窗口 1M 无关，无需调整
const MINIMAX = {
  baseUrl: process.env.MINIMAX_BASE_URL || 'https://api.minimaxi.com/anthropic',
  model: process.env.MINIMAX_MODEL || 'MiniMax-M3',
  maxTokens: Number(process.env.MINIMAX_MAX_TOKENS || 4096),
};

// 资讯来源配置
const FEEDS = [
  {
    name: 'Hacker News',
    url: 'https://hnrss.org/frontpage',
    lang: 'en',
    type: 'news',
    hnScoreMin: 50, // 只取 score >= 50
    count: 30,
    aiKeywords: ['AI', 'LLM', 'GPT', 'Gemini', 'machine learning', 'neural', 'Agent', 'RAG', 'embedding', 'inference'],
  },
  {
    name: 'Arxiv cs.AI',
    url: 'https://arxiv.org/rss/cs.AI',
    lang: 'en',
    type: 'paper',
    count: 15,
    aiKeywords: [],
  },
  {
    name: 'TechCrunch AI',
    url: 'https://www.techcrunch.com/category/artificial-intelligence/feed/',
    lang: 'en',
    type: 'news',
    count: 10,
    aiKeywords: [],
  },
  {
    name: 'MIT Tech Review',
    url: 'https://www.technologyreview.com/feed/',
    lang: 'en',
    type: 'news',
    count: 10,
    aiKeywords: ['AI', 'artificial intelligence', 'machine learning', 'LLM', 'GPT', 'neural', 'agent'],
  },
  {
    name: '36氪 AI',
    url: 'https://36kr.com/feed',
    lang: 'zh',
    type: 'news',
    count: 10,
    aiKeywords: ['AI', '人工智能', '大模型', 'LLM', 'Agent', 'ChatGPT'],
  },
];

// 黑白名单（暂不启用，先由用户使用中调整）
const FILTER = {
  whitelist: [], // ['LLM', 'Agent', 'RAG'] // 空=不限制
  blacklist: [], // ['crypto', 'NFT']      // 空=不限制
};

// GitHub 热点配置（AI相关，不限语言）
const GITHUB = {
  searchUrl: 'https://api.github.com/search/repositories',
  query: 'AI OR LLM OR Agent OR RAG',
  perPage: 40,
  sort: 'stars',
  // 热度评分权重
  weights: { stars: 2, dailyStars: 8, forks: 1, contributors: 2 },
  // 取 Top 热度的数量
  topN: 12,
};

// 存档路径
const PATHS = {
  base: AGENT_DIR,
  daily: path.join(AGENT_DIR, 'archive', 'daily'),
  weekly: path.join(AGENT_DIR, 'archive', 'weekly'),
  state: path.join(AGENT_DIR, 'state.json'),
};

// 用户背景（用于 AI 分析）
// 注意：currentProjects 已废弃（曾硬编码"华力威"系错名），项目清单以
// work-context 白名单 + wiki 摘要为唯一权威源（见 ai.js getRecentWorkContext）。
// 此处 interests / role 用于人物画像，不作为项目清单。
const USER_CONTEXT = {
  name: process.env.USER_DISPLAY_NAME || 'guolvlin',
  role: process.env.USER_ROLE || 'AI / Agent',
  company: process.env.USER_COMPANY || '',
  interests: [
    'AI 前沿技术',
    'LLM / Agent / RAG',
    '半导体制造业 AI 落地',
    'AI 平台产品架构',
    'MLOps / 数据治理',
  ],
  currentProjects: [], // 废弃：见 work-context 白名单
  workFocus: 'AI 平台产品架构 + 半导体/制造业 Agent 落地',
};

module.exports = { FEISHU, MINIMAX, FEEDS, FILTER, GITHUB, PATHS, USER_CONTEXT };
