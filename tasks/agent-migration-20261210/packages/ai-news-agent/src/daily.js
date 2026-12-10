// daily.js - 每日资讯快报主脚本
// 用法: node daily.js [mode]
// mode: 'daily' | 'monday' | 'friday' | 'catchup'
// 不传 mode 则根据当前星期自动判断

const fs = require('fs');
const path = require('path');
const { PATHS } = require('./config');
const { scrape } = require('./scrape');
const { loadFeedPackage, resolveFeedPackage } = require('./feed-package');
const { summarizeItems, generateWorkAnalysis } = require('./ai');
const { sendDailyReport, sendWeeklySummary } = require('./feishu');
const { checkReportsNeeded, markDailySent, markWeeklySent, getThisWeekDailies, formatDate, getWeekKey } = require('./state');

const MODE_LABELS = {
  monday: '周一扩大版',
  friday: '周五版（含周报汇总）',
  daily: '日常版',
  catchup: '补发版',
};

// ===== 主流程 =====

async function main() {
  const args = process.argv.slice(2);
  let mode = args[0];
  const dryRun = process.env.AI_NEWS_DRY_RUN === '1';
  const validateOnly = process.env.AI_NEWS_VALIDATE_ONLY === '1';
  const llmDryRun = process.env.AI_NEWS_LLM_DRY_RUN === '1';

  // 自动判断模式
  if (!mode) {
    const day = new Date().getDay(); // 0=周日, 6=周六
    if (day === 0 || day === 6) {
      console.log('[daily] 今天是周末，不发报（周六/日静默）');
      process.exit(0);
    }
    if (day === 1) {
      mode = 'monday';
    } else if (day === 5) {
      mode = 'friday';
    } else {
      mode = 'daily';
    }
  }

  console.log(`\n========== AI 资讯快报 | ${MODE_LABELS[mode] || mode} ==========\n`);

  // 工作背景：验证模式下完全跳过，避免发现逻辑写状态或触发外部通知
  if (!dryRun && !validateOnly && !llmDryRun) {
    try {
      const { discoverNewProjects, notifyFeishu } = require('./work-context-discover');
      discoverNewProjects()
        .then(({ new: candidates }) => {
          if (candidates && candidates.length > 0) {
            return notifyFeishu(candidates);
          }
        })
        .catch(e => console.error('[main] discover failed:', e.message));
    } catch (e) {
      console.error('[main] discover import failed:', e.message);
    }
  }

  // 状态检查
  const { dailyNeeded, weeklyNeeded, today, weekKey } = checkReportsNeeded();
  console.log(`[check] 今日报告: ${dailyNeeded ? '需要发送' : '已发送'}`);
  console.log(`[check] 周报: ${weeklyNeeded ? '需要发送' : '已发送'}`);

  // 确定时间窗口（小时）
  let timeWindowHours;
  let targetCount;

  if (mode === 'monday') {
    // 周一：周五到现在，30条
    timeWindowHours = null; // 抓全量，让 state 里的去重处理
    targetCount = 30;
  } else {
    // 周二~五：昨天到现在，10条
    timeWindowHours = 36; // 留点余量
    targetCount = 10;
  }

  targetCount = Math.max(1, Number(process.env.AI_NEWS_TARGET_COUNT || targetCount));

  // 抓取：优先消费 Mac 发布到 NFS 的完整 READY 包；无配置时保留原抓取路径
  let feedPackageDir = process.env.AI_NEWS_FEED_PACKAGE || '';
  let latest = null;
  if (!feedPackageDir && process.env.AI_NEWS_FEED_ROOT) {
    const resolved = resolveFeedPackage(process.env.AI_NEWS_FEED_ROOT);
    feedPackageDir = resolved.packageDir;
    latest = resolved.latest;
  }
  let allItems;
  let feedMeta = null;
  if (feedPackageDir) {
    const feed = loadFeedPackage(feedPackageDir, { maxAgeHours: Number(process.env.AI_NEWS_FEED_MAX_AGE_HOURS || 4) });
    feedMeta = feed.manifest;
    if (latest && latest.manifest_sha256 !== feed.ready.manifest_sha256) {
      throw new Error('LATEST_HASH_MISMATCH: latest.json and READY disagree');
    }
    allItems = feed.items;
    if (timeWindowHours) {
      const cutoff = Date.now() - timeWindowHours * 3600000;
      allItems = allItems.filter(item => new Date(item.publishedAt).getTime() >= cutoff);
    }
    console.log(`[feed-package] revision=${feed.manifest.revision} items=${allItems.length} age_hours=${feed.ageHours.toFixed(2)}`);
  } else {
    console.log(`[scrape] 开始抓取...`);
    allItems = await scrape(timeWindowHours);
  }
  const items = allItems.slice(0, targetCount);

  if (items.length === 0) {
    if (feedPackageDir || validateOnly) throw new Error('EMPTY_FEED: no usable items');
    console.log('[main] 没有抓取到任何内容，退出');
    process.exit(0);
  }

  if (validateOnly) {
    console.log(JSON.stringify({ validate_only: true, totalScraped: allItems.length, selectedCount: items.length, source: feedPackageDir ? 'mac_nfs_ready' : 'direct_scrape', degraded: feedMeta ? feedMeta.degraded === true : false, missing_sources: feedMeta ? (feedMeta.missing_sources || []) : [] }, null, 2));
    console.log('[validate-only] skip LLM, Feishu, archive and state updates');
    return;
  }

  // 生成 AI 摘要（逐条）
  console.log(`[ai] 生成 ${items.length} 条摘要...`);
  const summarized = await summarizeItems(items);

  // 为每条添加工作和行动分析（一次性生成）
  console.log('[ai] 生成工作联系分析...');
  const workAnalysis = await generateWorkAnalysis(summarized);

  // 发飞书
  console.log('[feishu] 发送飞书消息...');
  const now = new Date();
  const isMonday = mode === 'monday';

  if (dryRun) {
    console.log(JSON.stringify({ dry_run: true, totalScraped: allItems.length, sentCount: items.length, items: summarized.map(i => ({ title: i.title, url: i.url, source: i.source })) }, null, 2));
    console.log('[dry-run] skip Feishu, archive and state updates');
    return;
  }
  if (llmDryRun) {
    console.log(JSON.stringify({ llm_dry_run: true, totalScraped: allItems.length, selectedCount: items.length, source: feedPackageDir ? 'mac_nfs_ready' : 'direct_scrape', summarized, workAnalysis }, null, 2));
    console.log('[llm-dry-run] skip Feishu, archive and state updates');
    return;
  }
  await sendDailyReport(summarized, now, workAnalysis, isMonday, allItems.length);

  // 存档
  const archiveData = {
    mode,
    date: now.toISOString(),
    totalScraped: allItems.length,
    sentCount: items.length,
    items: summarized.map(i => ({
      title: i.title, url: i.url, source: i.source,
      publishedAt: i.publishedAt, aiSummary: i.aiSummary,
    })),
    workAnalysis,
  };

  const dailyPath = path.join(PATHS.daily, `${today}.json`);
  fs.writeFileSync(dailyPath, JSON.stringify(archiveData, null, 2), 'utf-8');
  console.log(`[archive] 日报存档: ${dailyPath}`);

  // 标记状态
  markDailySent(today, items.length);

  // 周五：汇总本周所有日报
  if (mode === 'friday' && weeklyNeeded) {
    console.log('[main] 生成周报汇总...');
    const weekDailies = getThisWeekDailies();
    const weekAnalysis = await generateWorkAnalysis(weekDailies.flatMap(d => d.items || []).slice(0, 50));

    await sleep(2000);
    const totalWeekItems = weekDailies.reduce((sum, d) => sum + (d.sentCount || 0), 0);
    await sendWeeklySummary(totalWeekItems, weekKey, weekAnalysis);
    markWeeklySent(weekKey, totalWeekItems);

    const weeklyPath = path.join(PATHS.weekly, `${weekKey}.json`);
    fs.writeFileSync(weeklyPath, JSON.stringify({
      weekKey, date: now.toISOString(),
      dailies: weekDailies.length,
      totalItems: totalWeekItems,
      analysis: weekAnalysis,
    }, null, 2), 'utf-8');
    console.log(`[archive] 周报存档: ${weeklyPath}`);
  }

  console.log('\n========== 完成 ==========\n');
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

main().catch(e => {
  console.error('[ERROR]', e.message);
  process.exit(1);
});
