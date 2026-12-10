# AI news agent — 225 migration package

This package preserves the current scraper, MiniMax summarizer, Feishu formatter and daily/weekly state logic. Secrets and Mac launchd state are intentionally excluded.

## Safety

- `AI_NEWS_DRY_RUN=1` performs scraping and AI analysis but skips Feishu delivery, archive writes and state updates. Work-context Feishu notifications are also suppressed.
- `ai-news.env.example` lists variable names only. Create a mode-0600 `ai-news.env` on 225; never commit it.
- The vendored MiniMax client requires `MINIMAX_API_KEY`; it does not read Mac auth profiles.
- `state.json` and `archive/` arrive separately through the private NFS data package.

## Staging validation

```bash
npm ci
python3 tests/test_migration.py
AI_NEWS_DRY_RUN=1 ./send-now.sh daily
```

A successful dry run must exit 0, print `"dry_run": true`, produce no Feishu message, and leave `state.json` and `archive/` unchanged. Do not enable the timer until this is verified and the user has approved external delivery.

## Production units

Install `systemd/ai-news-agent.service` and `.timer` as user units, then use `systemctl --user enable --now ai-news-agent.timer`. The timer preserves Monday–Friday 09:00 and `Persistent=true`.
