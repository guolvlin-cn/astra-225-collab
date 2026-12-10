# Agent migration to 225 — staging status

Date: 2026-12-10

**Scope: validated staging packages and protocols only. Production cutover is not complete.** No production timer was enabled, no Mac schedule was disabled, and no external report delivery was approved or performed.

## Follow-up: Astra backend and delivery policy (2026-12-10)

This section supersedes earlier backend-unverified entries below; those entries remain as initial staging history.

- The active LLM backend is the **current Astra model on 225**, invoked through `astra chat --permission-mode deny --json --stdin` without `--model` and with zero tool calls. MiniMax is not required.
- `ASTRA_BACKEND_VALIDATION.md` records the real AI dry-run and the corrected personal generation. Final personal run: `2f255be0-fb05-431f-8a25-9f2a94b8ddaa`.
- AI dry-run produced one summary and non-empty work analysis without Feishu, state or archive writes. Personal generation passed 16 tests and produced a 17,786-byte report with metadata `memoria=32`, `rmatrix=2`, `github=4`, `excluded_smoke_posts=39`, `notes_stale=true`, and SHA-256 `a7d42c7543ca2675c337f987aaa528224cc880180e9dcc8a8f5307b84dda87af`.
- The earlier unfiltered personal report was rejected. The fix filters smoke markers in both title and body and is covered by `test_title_smoke_record`.
- Personal weekly and AI news have **no human-review gate** after technical validation. Incomplete team summaries still require explicit approval.
- Team collection remains pending per `TEAM_COLLECTION_PROPOSAL.md`; `channel_unconfigured` is distinct from a member failing to submit.
- Personal production work is described in `PERSONAL_WEEKLY_PRODUCTION.md`: live Notes refresh/export and revisioned READY publication still need implementation before scheduling.
- WeChat/iLink is active and supports outbound send, but the owner's recipient binding is not configured. See `CHANNEL_STATUS.md`; no smoke message has been sent and automatic delivery is not enabled.
- Code changes are in `fa1b550495c8b9214a4e3ab679335a2cd5205ea3` and `901fe2810ca5d0369bae069a39be5c6c4b9813eb`. AI degraded sources, npm vulnerabilities and production timer/cutover remain open technical work, not human-review gates.

## Evidence by agent

| Agent | Validated result | Evidence | Production boundary |
|---|---|---|---|
| AI news | NFS READY input chain passed. Exact commit `f1960665877a3bcebb490ce65852bea1069c1020`; 5 feed-package cases + 24 static file checks; validate-only returned `totalScraped=18`, `selectedCount=10`, `source=mac_nfs_ready`, with no LLM, Feishu, state or archive-report writes. | `AI_NEWS_VALIDATION_RESULT.md`; run `2d60fee6-6154-46eb-8edd-b6a66b3c9e03`; R-matrix state post `1010065` | LLM backend and protected env not provisioned; full report quality not tested; timer/cutover not done; `degraded=true` for missing Arxiv cs.AI / 36氪 AI / GitHub; npm audit reported 8 vulnerabilities (3 moderate, 4 high, 1 critical). |
| Personal weekly | 57 package checks, 12 deterministic consumer tests on 225 and Mac, and 15 report verification checks passed. Week-to-date report was generated without using stale Notes as current evidence. | `PERSONAL_CONSUMER_RESULT.md`; run `4e1caa15-834f-44a3-bddc-0a3119a8b37f`; R-matrix state post `1010061` | R-matrix input contained 39 smoke-test posts out of 41 (only 2 substantive); Notes freshness is 2026-09-22; GitHub evidence is metadata only; week is partial. Production scheduler/backend, smoke filtering, Notes collection repair and external approval remain. 225 also recorded a GitHub fetch limitation and used the task plus manifest contract rather than claiming it had read the unavailable document. |
| Team weekly | 43 tests passed for request/reply correlation, SHA-256, strict ranges, duplicate/missing/late/hash-mismatch states, stale legacy fallback and explicit partial-publication approval. Complete valid sets pass; incomplete sets are blocked. | `TEAM_MIGRATION_RESULT.md`; run `add712be-0c7b-4096-b869-42d288437832`; R-matrix state post `1010057` | Live member R-matrix transport and identities are not provisioned; approval authority is not connected; no LLM backend was verified; no real member collection or report generation was performed; explicit since/until provisioning and systemd cutover remain. |

## Three-channel evidence

### R-matrix — commands and state

Public coordination topic: `630003`.

- Team implementation: `cmd-team-weekly-implementation-20261210-0001`, state post `1010057`, run `add712be-0c7b-4096-b869-42d288437832`.
- Personal consumer: `cmd-personal-weekly-consumer-20261210-0001`, state post `1010061`, run `4e1caa15-834f-44a3-bddc-0a3119a8b37f`.
- AI validation: `cmd-ai-news-validation-20261210-0001`, state post `1010065`, run `2d60fee6-6154-46eb-8edd-b6a66b3c9e03`.

Public posts contain paths, counts and hashes only; private report bodies were not copied there.

### NFS — private/raw data

- Team legacy archive: `/home/guolvlin/share-nfs/astra225/agent-migration-20261210/team-weekly-legacy.tar.gz`, SHA-256 `0140e39316d3c8afc3f5f09a978fca575d9a4590041ca572d5fc9880c3c1c7d7`, 56 files. Private member data is not in GitHub.
- Personal evidence: `/home/guolvlin/share-nfs/astra225/personal-weekly/inbox/pkg-2026-W50`, manifest SHA-256 `2dd86df67f6539589504104cc9bc208d0b89a33da9d70bfcd4e93e89ab155b73`; memoria 32, R-matrix 41, GitHub 4; Notes marked stale/historical.
- AI public-feed package: `/home/guolvlin/share-nfs/astra225/ai-news/inbox/pkg-2026-12-10-r2`, manifest SHA-256 `b2a36f9dbbb1b0b6d969c1548b19bfac3abd2ccbf53ae16135b59b2bcdf64cd0`; 24 packaged items, 18 after the daily 36-hour filter, 10 selected for validation. `degraded=true`, missing sources Arxiv cs.AI / 36氪 AI / GitHub.

### GitHub — code and sanitized documents

Code and sanitized validation documents are in `guolvlin-cn/astra-225-collab`. The validated code revision was `f1960665877a3bcebb490ce65852bea1069c1020`; this status document and the AI result document were added afterward.

Useful documents:

- `DESIGN_BRIEF.md`
- `MIGRATION_PLAN_225.md`
- `TEAM_MIGRATION_RESULT.md`
- `PERSONAL_CONSUMER_RESULT.md`
- `AI_NEWS_VALIDATION_RESULT.md`

The private personal report is stored only on Mac at `/Users/guolvlin/report/personal-weekly-2026-W50-225-staging-v1.md`, SHA-256 `5f4e0eec1fef8e81c910c4a916befa3acb227ebda9ac70d8de078ade9c0ca332`. Raw personal evidence, Notes, member reports and credentials are excluded from the public repository.

## Required production steps

1. Provision and verify a 225 LLM backend (protected MiniMax env or a separately tested Astra backend). Never place credential values in GitHub or R-matrix.
2. Confirm all five team members' R-matrix identities, request/reply channel and human approval authority; then run a real collection test with explicit since/until.
3. Filter `[tester] smoke do-not-keep` from personal R-matrix evidence, repair Notes collection/freshness, and schedule the Mac publisher plus 225 consumer with revisioned READY packages.
4. Resolve AI missing-source degradation and dependency vulnerabilities; run and review a full LLM dry-run report before enabling delivery.
5. Install target directories and systemd units, run explicit-range acceptance checks, inspect terminal state and actual artifacts, and only then enable timers. Keep Mac schedules active until cutover is accepted.
6. Require human review for external report delivery and for any incomplete team summary.

**This page is not a production migration completion claim.**
