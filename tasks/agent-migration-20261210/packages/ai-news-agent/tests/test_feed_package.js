const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { loadFeedPackage, resolveFeedPackage, sha256 } = require('../src/feed-package');

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
}

function makePackage(root, ageHours = 0) {
  const packageName = 'pkg-2026-12-10-r1';
  const pkg = path.join(root, packageName);
  const generatedAt = new Date(Date.now() - ageHours * 3600000).toISOString();
  const itemsPath = path.join(pkg, 'sources', 'items.json');
  const items = [
    { title: 'A', url: 'https://example.com/a', publishedAt: generatedAt },
    { title: 'B', url: 'https://example.com/b', publishedAt: generatedAt },
  ];
  writeJson(itemsPath, { schema: 'ai-news-items.v1', items });
  const manifest = {
    schema: 'ai-news-feed.v1', date: '2026-12-10', revision: 1, generated_at: generatedAt, item_count: 2,
    sources: [{ id: 'public-feeds', type: 'rss+github', freshness: generatedAt, sha256: sha256(itemsPath), bytes: fs.statSync(itemsPath).size, path: 'sources/items.json' }],
  };
  const manifestPath = path.join(pkg, 'manifest.json');
  writeJson(manifestPath, manifest);
  const ready = { schema: 'ai-news-ready.v1', date: manifest.date, revision: 1, manifest_sha256: sha256(manifestPath), generated_at: generatedAt };
  writeJson(path.join(pkg, 'READY'), ready);
  writeJson(path.join(root, 'latest.json'), { schema: 'ai-news-latest.v1', package: packageName, date: manifest.date, revision: 1, manifest_sha256: ready.manifest_sha256, generated_at: generatedAt });
  return { pkg, itemsPath, manifestPath, manifest, ready };
}

function expectCode(fn, code) {
  assert.throws(fn, error => error.code === code, `expected ${code}`);
}

const validRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-valid-'));
const valid = makePackage(validRoot);
assert.strictEqual(loadFeedPackage(valid.pkg, { maxAgeHours: 4 }).items.length, 2);
assert.strictEqual(resolveFeedPackage(validRoot).packageDir, valid.pkg);

const tamperRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-tamper-'));
const tampered = makePackage(tamperRoot);
fs.appendFileSync(tampered.itemsPath, 'tampered');
expectCode(() => loadFeedPackage(tampered.pkg), 'SOURCE_BYTES_MISMATCH');

const missingRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-missing-'));
const missing = makePackage(missingRoot);
fs.rmSync(path.join(missing.pkg, 'READY'));
expectCode(() => loadFeedPackage(missing.pkg), 'READY_MISSING');

const staleRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-stale-'));
const stale = makePackage(staleRoot, 5);
expectCode(() => loadFeedPackage(stale.pkg, { maxAgeHours: 4 }), 'INPUT_STALE');

const escapeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-escape-'));
const escaped = makePackage(escapeRoot);
escaped.manifest.sources[0].path = '../outside.json';
writeJson(escaped.manifestPath, escaped.manifest);
writeJson(path.join(escaped.pkg, 'READY'), { ...escaped.ready, manifest_sha256: sha256(escaped.manifestPath) });
expectCode(() => loadFeedPackage(escaped.pkg), 'SOURCE_PATH_ESCAPE');

console.log('FEED_PACKAGE_TEST_OK cases=5');
