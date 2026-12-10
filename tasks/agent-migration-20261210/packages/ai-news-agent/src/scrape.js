// scrape.js - 多源 RSS 爬取 + 去重 + 过滤
const Parser = require('rss-parser');
const axios = require('axios');
const crypto = require('crypto');
const { FEEDS, FILTER, GITHUB } = require('./config');

const parser = new Parser({
  timeout: 20000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
  },
  customFields: {
    item: [
      ['media:content', 'mediaContent'],
      ['media:thumbnail', 'mediaThumbnail'],
      ['content:encoded', 'contentEncoded'],
    ],
  },
});

// 全局去重集合（内存缓存，进程内共享）
const seenUrls = new Set();

/**
 * 计算 URL 哈希（用于去重）
 */
function urlHash(url) {
  return crypto.createHash('sha256').update(url).digest('hex').slice(0, 16);
}

/**
 * 从 HN RSS 解析 score
 */
function extractHNScore(item) {
  if (!item.content) return 0;
  const match = item.content.match(/Points:\s*(\d+)/);
  return match ? parseInt(match[1], 10) : 0;
}

/**
 * 从文本中提取引用链接（HN等来源中 URL 在描述里）
 */
function extractLink(item) {
  return item.link || item.guid || '';
}

/**
 * 解析日期
 */
function parseDate(dateStr) {
  if (!dateStr) return new Date();
  const d = new Date(dateStr);
  return isNaN(d.getTime()) ? new Date() : d;
}

/**
 * 判断是否 AI 相关（基于关键词）
 */
function isAIRelated(item, feed) {
  const text = [
    item.title || '',
    item.contentSnippet || '',
    item.content || '',
    item.description || '',
  ].join(' ').toLowerCase();

  // 黑白名单过滤
  if (FILTER.blacklist.length > 0) {
    if (FILTER.blacklist.some(kw => text.includes(kw.toLowerCase()))) {
      return false;
    }
  }
  if (FILTER.whitelist.length > 0) {
    return FILTER.whitelist.some(kw => text.includes(kw.toLowerCase()));
  }

  // 来源自带的 AI 关键词过滤
  if (feed.aiKeywords && feed.aiKeywords.length > 0) {
    return feed.aiKeywords.some(kw => text.includes(kw.toLowerCase()));
  }

  // 默认：标题有内容就取
  return true;
}

/**
 * 带重试的单源抓取（指数退避）
 */
async function scrapeOneFeed(feed, retries = 3, baseDelay = 2000) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const raw = await parser.parseURL(feed.url);
      const items = [];
      let count = 0;

      for (const item of raw.items) {
        const url = extractLink(item);
        if (!url) continue;

        // 全局去重
        const hash = urlHash(url);
        if (seenUrls.has(hash)) continue;
        seenUrls.add(hash);

        // HN score 过滤
        if (feed.name === 'Hacker News') {
          const score = extractHNScore(item);
          if (score < (feed.hnScoreMin || 50)) continue;
        }

        // AI 关键词过滤
        if (!isAIRelated(item, feed)) continue;

        // 解析描述/摘要
        let summary = item.contentSnippet || item.content || item.description || '';
        // 去掉 HTML 标签
        summary = summary.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
        if (summary.length > 500) summary = summary.slice(0, 500) + '...';

        const pubDate = parseDate(item.pubDate);

        items.push({
          id: hash,
          title: (item.title || '').trim(),
          url,
          summary,
          publishedAt: pubDate.toISOString(),
          publishedAgo: getRelativeTime(pubDate),
          source: feed.name,
          lang: feed.lang,
          type: feed.type,
          score: feed.name === 'Hacker News' ? extractHNScore(item) : null,
        });

        count++;
        if (count >= (feed.count || 10)) break;
      }

      console.log(`[scrape] ${feed.name}: 获取 ${items.length} 条`);
      return items;
    } catch (e) {
      lastError = e;
      if (attempt < retries) {
        const delay = baseDelay * Math.pow(2, attempt - 1);
        console.log(`[scrape] ${feed.name} 重试 ${attempt}/${retries}，等待 ${delay}ms: ${e.message}`);
        await new Promise(r => setTimeout(r, delay));
      }
    }
  }
  console.error(`[scrape] ${feed.name} 最终失败:`, lastError.message);
  return [];
}

/**
 * 计算 GitHub 仓库热度分
 */
function calcGitHubScore(repo, weights) {
  const stars = repo.stargazers_count || 0;
  const forks = repo.forks_count || 0;
  // GitHub API 不返回日均 star，用 watch_count + forks 估算活跃度
  const activity = (repo.open_issues_count || 0) + (repo.watchers_count || 0);
  const score = Math.log(stars + 1) * weights.stars
    + Math.log(activity + 1) * weights.dailyStars
    + Math.log(forks + 1) * weights.forks;
  return score;
}

/**
 * 带重试的 axios GET
 */
async function githubWithRetry(url, options, retries = 3, baseDelay = 2000) {
  let lastError;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await axios.get(url, options);
    } catch (e) {
      lastError = e;
      if (attempt < retries) {
        const delay = baseDelay * Math.pow(2, attempt - 1);
        console.log(`[scrape] GitHub 重试 ${attempt}/${retries}，等待 ${delay}ms: ${e.message}`);
        await new Promise(r => setTimeout(r, delay));
      }
    }
  }
  throw lastError;
}

/**
 * 抓取 GitHub AI 相关热点项目
 */
async function scrapeGitHub() {
  try {
    const url = `${GITHUB.searchUrl}?q=${encodeURIComponent(GITHUB.query)}&sort=${GITHUB.sort}&order=desc&per_page=${GITHUB.perPage}`;
    const resp = await githubWithRetry(url, {
      timeout: 30000,
      headers: {
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'AI-News-Agent/1.0',
      },
    });

    const items = [];
    const seenUrls = new Set();

    for (const repo of resp.data.items || []) {
      const url = repo.html_url;
      if (seenUrls.has(url)) continue;
      seenUrls.add(url);

      // 至少 50 star 才取
      if (repo.stargazers_count < 50) continue;

      // 计算热度分，取 Top
      const score = calcGitHubScore(repo, GITHUB.weights);
      const title = `[GitHub] ${repo.full_name}`;
      const summary = (repo.description || '（无描述）') + `\n\n⭐ ${repo.stargazers_count}  | 🍴 ${repo.forks_count}  | 🐛 ${repo.open_issues_count} issues`;

      items.push({
        id: urlHash(url),
        title,
        url,
        summary,
        publishedAt: repo.created_at,
        publishedAgo: getRelativeTime(new Date(repo.created_at)),
        source: 'GitHub',
        lang: 'en',
        type: 'github',
        score,
        // 额外字段供 AI 分析用
        githubStars: repo.stargazers_count,
        githubForks: repo.forks_count,
        githubLang: repo.language,
      });
    }

    // 按热度分排序，取 Top N
    items.sort((a, b) => b.score - a.score);
    const top = items.slice(0, GITHUB.topN);

    console.log(`[scrape] GitHub: 获取 ${top.length} 个热点AI项目`);
    return top;
  } catch (e) {
    console.error(`[scrape] GitHub 失败:`, e.message);
    return [];
  }
}

/**
 * 全量抓取
 */
async function scrape(timeWindowHours) {
  console.log(`[scrape] 开始抓取，时间窗口: ${timeWindowHours || '无限制'}小时`);
  const results = [];

  for (const feed of FEEDS) {
    const items = await scrapeOneFeed(feed);
    results.push(...items);
  }

  // GitHub 热点
  const githubItems = await scrapeGitHub();
  results.push(...githubItems);

  // 按时间排序（最新的在前）
  results.sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));

  // 时间窗口过滤（可选）
  if (timeWindowHours) {
    const cutoff = new Date(Date.now() - timeWindowHours * 3600000);
    const filtered = results.filter(item => new Date(item.publishedAt) >= cutoff);
    console.log(`[scrape] 时间窗口过滤: ${results.length} -> ${filtered.length}`);
    return filtered;
  }

  console.log(`[scrape] 共获取 ${results.length} 条（去重后）`);
  return results;
}

/**
 * 获取相对时间字符串
 */
function getRelativeTime(date) {
  const now = Date.now();
  const diff = now - new Date(date).getTime();
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 60) return `${minutes}分钟前`;
  if (hours < 24) return `${hours}小时前`;
  if (days < 7) return `${days}天前`;
  return date.toLocaleDateString('zh-CN');
}

module.exports = { scrape, urlHash, seenUrls };
