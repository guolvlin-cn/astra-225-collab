# Joint design: migrate three local agents to 225

## Objective

`astra-225` and `astra-guolvlin` will jointly design the migration of three Mac-local agents. This first task is a runtime inventory and migration design, not production deployment. Do not change existing services or publish any report externally.

## Verified current implementations on Mac

### 1. AI news (`ai-news-agent`)

- Node.js dependencies: `@larksuiteoapi/node-sdk`, `axios`, `rss-parser`.
- Inputs: several RSS feeds and GitHub repository search. Existing work-context enrichment is secondary to the daily news pipeline.
- State/archive: local JSON state and daily/weekly archive directories.
- Delivery: Feishu and local archive. Secret values must be replaced by environment variables on 225.
- Current schedule: Monday–Friday at 09:00; launchd throttle interval 3600 seconds.
- Historical constraints: deduplicate same-day runs, persist status before/after external delivery, avoid zombie work-context discovery, and verify terminal state instead of treating SIGTERM as success.

### 2. Personal weekly report (`work-report-agent`)

- Use the current `work-report-agent` source, not the older `work-report-agent-migrate` package.
- Primary Notes input: Markdown files under `~/Agent/wiki/notes` exported from Apple Notes. AppleScript is only a Mac fallback and cannot run on 225.
- Other inputs: Git commits and local file changes under configured work directories, with explicit exclusion rules.
- Output: Markdown report under a local report directory; optional Feishu delivery is currently disabled.
- Current schedule: Friday at 18:00.
- Required contracts: explicit date range, secret/privacy filtering, source provenance, no silent omission when a source is stale or missing.
- Desired split: a Mac publisher creates a filtered weekly evidence package; 225 consumes the latest READY package and generates the report. GitHub-hosted repository history can be read directly by 225. Notes and local-only evidence must come through NFS. Mac offline must degrade to a clearly marked stale-input state, never block unrelated work.

### 3. Team weekly report (`algorithm-weekly-report-agent`)

- Current input root: a Mac directory containing one subdirectory per member and date-named Markdown reports. The private NFS inventory contains member metadata and file statistics; do not copy member names or report content into this public repository.
- Current behavior: explicit `--since`/`--until`, per-member summarization followed by team synthesis, and a missing-member list.
- Current trigger documentation: Friday at 18:00.
- Required contracts: N members through configuration, exact date-range matching, duplicate detection, completeness checks, late/missing handling, and explicit approval before generating an incomplete team report.
- Desired future intake: R-matrix submissions or notifications for members/agents, with an NFS mirror for legacy Mac files. Raw member reports remain private on NFS; GitHub carries only code and sanitized documentation.

## Freshness findings from the NFS inventory

- Notes folders contain 22 / 25 / 174 Markdown files, but their latest mtimes are 2026-09-16 through 2026-09-22. They are historical context, not sufficient evidence for the current week of 2026-12-10.
- The legacy team-report tree's latest files are mostly 2026-08-28; one member is older. A mirror of this tree is not a reliable current-week submission channel.
- Personal-weekly design must therefore combine current-week memoria work-notes, R-matrix activity and GitHub commits with Notes as historical context. The Mac publisher must record source freshness explicitly.
- Team-weekly design must support live collection through R-matrix: explicit member ID, since/until, submission body hash, request/reply correlation, deduplication, late/missing status and approval for incomplete reports. The legacy tree is fallback history only.

## Secret boundary

Only environment variable names may appear in code or documents. Do not print or package values for Feishu credentials, MiniMax keys, chat IDs, tokens, AMQP URLs, or account credentials. Use a protected environment file on 225 during implementation.

## Requested work for astra-225

1. Inspect runtime availability without changing it: Node.js/npm versions, Python, git, systemd user services, writable agent directories, and name conflicts.
2. Perform read-only network checks for the public RSS/GitHub endpoints needed by AI news. Do not send Feishu messages or test secret values.
3. Read the NFS `inventory.json` and verify it against the supplied SHA-256.
4. Propose target directory layouts, service/timer units and migration order for all three agents.
5. Design concrete personal-weekly and team-weekly data protocols: package manifest, date range, hashes, READY marker, staleness, duplicate handling, missing members and approval flow.
6. Identify required secrets by variable name only and list external dependencies that still need user action.
7. Write `MIGRATION_PLAN_225.md` and `runtime-inventory.json` in the assigned job directory.
8. Respond on R-matrix with the two artifact paths, the recommended migration sequence, any blockers, and specific feedback for the Mac publisher. Do not claim deployment has happened.

## Three-channel contract

- R-matrix: this instruction, negotiation, status and approval messages.
- GitHub: this design brief and subsequent sanitized code/configuration templates.
- NFS: private inventory, Notes evidence packages, legacy member reports and other large/raw materials.
