const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function fail(code, message) {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  throw error;
}

function readJson(file, code) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    fail(code, `${file}: ${error.message}`);
  }
}

function loadFeedPackage(packageDir, options = {}) {
  const root = path.resolve(packageDir);
  const now = options.now ? new Date(options.now) : new Date();
  const maxAgeHours = Number(options.maxAgeHours || 4);
  const readyPath = path.join(root, 'READY');
  if (!fs.existsSync(readyPath)) fail('READY_MISSING', readyPath);
  const ready = readJson(readyPath, 'READY_INVALID');
  if (ready.schema !== 'ai-news-ready.v1') fail('READY_INVALID', 'unexpected schema');
  const manifestPath = path.join(root, 'manifest.json');
  if (!fs.existsSync(manifestPath)) fail('MANIFEST_MISSING', manifestPath);
  if (sha256(manifestPath) !== ready.manifest_sha256) fail('MANIFEST_HASH_MISMATCH', manifestPath);
  const manifest = readJson(manifestPath, 'MANIFEST_INVALID');
  if (manifest.schema !== 'ai-news-feed.v1') fail('MANIFEST_INVALID', 'unexpected schema');
  const generatedAt = new Date(manifest.generated_at);
  if (!Number.isFinite(generatedAt.getTime())) fail('FRESHNESS_INVALID', 'generated_at');
  const ageHours = (now.getTime() - generatedAt.getTime()) / 3600000;
  if (ageHours > maxAgeHours) fail('INPUT_STALE', `age_hours=${ageHours.toFixed(2)} > ${maxAgeHours}`);
  if (ageHours < -0.25) fail('FRESHNESS_INVALID', 'generated_at is in the future');
  let items = null;
  for (const source of manifest.sources || []) {
    const file = path.resolve(root, source.path);
    if (file !== root && !file.startsWith(root + path.sep)) fail('SOURCE_PATH_ESCAPE', source.path);
    if (!fs.existsSync(file)) fail('SOURCE_MISSING', source.path);
    if (fs.statSync(file).size !== source.bytes) fail('SOURCE_BYTES_MISMATCH', source.path);
    if (sha256(file) !== source.sha256) fail('SOURCE_HASH_MISMATCH', source.path);
    if (source.id === 'public-feeds') items = readJson(file, 'ITEMS_INVALID').items;
  }
  if (!Array.isArray(items)) fail('ITEMS_MISSING', 'public-feeds source');
  if (items.length !== manifest.item_count) fail('ITEM_COUNT_MISMATCH', `${items.length} != ${manifest.item_count}`);
  return { items, manifest, ready, ageHours, source: 'mac_nfs_ready' };
}

function resolveFeedPackage(feedRoot) {
  const root = path.resolve(feedRoot);
  const latest = readJson(path.join(root, 'latest.json'), 'LATEST_INVALID');
  if (latest.schema !== 'ai-news-latest.v1') fail('LATEST_INVALID', 'unexpected schema');
  const packageDir = path.resolve(root, latest.package);
  if (!packageDir.startsWith(root + path.sep)) fail('SOURCE_PATH_ESCAPE', latest.package);
  return { packageDir, latest };
}

module.exports = { loadFeedPackage, resolveFeedPackage, sha256 };
