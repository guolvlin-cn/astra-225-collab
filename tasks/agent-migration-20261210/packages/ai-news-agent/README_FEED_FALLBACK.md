# AI news NFS READY fallback

## Why

225 cannot currently resolve several public RSS endpoints. The fallback keeps summarization, state, scheduling and future delivery on 225, while Mac only mirrors public RSS/GitHub items during hours when NFS is available. It does not copy credentials, Notes or private work data.

## Protocol

Mac runs `publish_mac_feeds.js`. Every run creates an immutable `pkg-YYYY-MM-DD-rN/` containing:

- `sources/items.json`: public feed items only.
- `manifest.json`: schema `ai-news-feed.v1`, item count, per-source SHA-256/bytes/freshness, `source_counts`, `missing_sources`, `degraded` and warnings.
- `READY`: schema `ai-news-ready.v1`, written after the manifest.
- Parent `latest.json`: updated atomically last and points to the exact revision and manifest hash.

A failed or empty scrape does not replace the previous valid package. A later rerun creates a new revision rather than modifying the old one.

## Mac publish

```bash
npm ci --ignore-scripts
AI_NEWS_FEED_ROOT=/shared/ai-news/inbox AI_NEWS_TIME_WINDOW_HOURS=96 node publish_mac_feeds.js
```

Use the Mac-local NFS path for `AI_NEWS_FEED_ROOT`. No MiniMax or Feishu credential is needed for this publish step.

## 225 validation

Set the 225-side NFS root, or provide an exact package path:

```bash
AI_NEWS_FEED_ROOT=/home/guolvlin/share-nfs/astra225/ai-news/inbox \
AI_NEWS_VALIDATE_ONLY=1 \
node src/daily.js daily
```

For a pinned staging run:

```bash
AI_NEWS_FEED_PACKAGE=/home/guolvlin/share-nfs/astra225/ai-news/inbox/pkg-YYYY-MM-DD-rN \
AI_NEWS_VALIDATE_ONLY=1 \
node src/daily.js daily
```

Validation checks latest/READY/manifest linkage, every source SHA-256 and byte count, item count, path containment and freshness (default maximum age 4 hours). It prints `validate_only: true`, `degraded` and `missing_sources`.

`AI_NEWS_VALIDATE_ONLY=1` and `AI_NEWS_DRY_RUN=1` skip work-context discovery. Validate-only exits before LLM calls, Feishu delivery, archive writes and state updates. Missing, stale, empty or hash-mismatched input fails nonzero instead of producing a report.

## Tests

```bash
python3 tests/test_migration.py
```

This runs JS syntax/config/static secret checks plus five feed-package cases: valid, tampered, missing READY, stale and path escape.

## Production boundary

This fallback solves the RSS egress problem only. Full report generation still requires a verified MiniMax or 225 Astra backend and protected credentials. Review `missing_sources`, `degraded`, `npm audit` results and end-to-end report quality before enabling the 225 timer or disabling the Mac schedule. External delivery requires explicit approval.
