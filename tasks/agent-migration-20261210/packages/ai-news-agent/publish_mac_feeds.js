const fs = require('fs');
const path = require('path');
const { scrape } = require('./src/scrape');
const { FEEDS } = require('./src/config');
const { sha256 } = require('./src/feed-package');

function writeJsonAtomic(file, value) {
  const partial = `${file}.partial-${process.pid}`;
  fs.writeFileSync(partial, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(partial, file);
}

function shanghaiDate() {
  return process.env.AI_NEWS_FEED_DATE || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
}

async function main() {
  const root = process.env.AI_NEWS_FEED_ROOT;
  if (!root) throw new Error('AI_NEWS_FEED_ROOT is required');
  fs.mkdirSync(root, { recursive: true });
  const date = shanghaiDate();
  const latestPath = path.join(root, 'latest.json');
  let revision = 1;
  if (fs.existsSync(latestPath)) {
    try {
      const previous = JSON.parse(fs.readFileSync(latestPath, 'utf8'));
      if (previous.date === date) revision = Number(previous.revision || 0) + 1;
    } catch (_) {}
  }
  let packageName = `pkg-${date}-r${revision}`;
  while (fs.existsSync(path.join(root, packageName))) {
    revision += 1;
    packageName = `pkg-${date}-r${revision}`;
  }
  const packageDir = path.join(root, packageName);
  const sourcesDir = path.join(packageDir, 'sources');
  fs.mkdirSync(sourcesDir, { recursive: true });
  const timeWindowHours = Number(process.env.AI_NEWS_TIME_WINDOW_HOURS || 96);
  const items = await scrape(timeWindowHours);
  if (!Array.isArray(items) || items.length === 0) throw new Error('EMPTY_FEED: refusing to publish an empty READY package');
  const sourceCounts = {};
  for (const item of items) {
    const source = item.source || 'unknown';
    sourceCounts[source] = (sourceCounts[source] || 0) + 1;
  }
  const expectedSources = [...FEEDS.map(feed => feed.name), 'GitHub'];
  const missingSources = expectedSources.filter(source => !sourceCounts[source]);
  const generatedAt = new Date().toISOString();
  const itemsPath = path.join(sourcesDir, 'items.json');
  writeJsonAtomic(itemsPath, { schema: 'ai-news-items.v1', date, generated_at: generatedAt, time_window_hours: timeWindowHours, items });
  const manifestPath = path.join(packageDir, 'manifest.json');
  const manifest = {
    schema: 'ai-news-feed.v1', date, revision, generated_at: generatedAt, item_count: items.length,
    source_counts: sourceCounts,
    missing_sources: missingSources,
    degraded: missingSources.length > 0,
    warnings: missingSources.length ? ['Some configured sources produced no items; inspect publisher logs before production cutover'] : [],
    sources: [{ id: 'public-feeds', type: 'rss+github', freshness: generatedAt, sha256: sha256(itemsPath), bytes: fs.statSync(itemsPath).size, path: 'sources/items.json' }],
    privacy: { public_sources_only: true },
  };
  writeJsonAtomic(manifestPath, manifest);
  const ready = { schema: 'ai-news-ready.v1', date, revision, manifest_sha256: sha256(manifestPath), generated_at: generatedAt };
  writeJsonAtomic(path.join(packageDir, 'READY'), ready);
  writeJsonAtomic(latestPath, { schema: 'ai-news-latest.v1', package: packageName, date, revision, manifest_sha256: ready.manifest_sha256, generated_at: generatedAt });
  console.log('PACKAGE', packageDir);
  console.log('MANIFEST_SHA256', ready.manifest_sha256);
  console.log('ITEM_COUNT', items.length);
  console.log('REVISION', revision);
  console.log('MISSING_SOURCES', JSON.stringify(missingSources));
}

main().then(() => process.exit(0)).catch(error => {
  console.error('[publisher]', error.code ? `${error.code}: ${error.message}` : error.message);
  process.exit(1);
});
