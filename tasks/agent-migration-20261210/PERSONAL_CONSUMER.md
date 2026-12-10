# Personal weekly consumer/staging task

## Input

- Publisher code: `tasks/agent-migration-20261210/packages/personal-weekly-agent/publish_mac_evidence.py`
- READY package on 225: `/home/guolvlin/share-nfs/astra225/personal-weekly/inbox/pkg-2026-W50`
- Expected manifest SHA-256: `2dd86df67f6539589504104cc9bc208d0b89a33da9d70bfcd4e93e89ab155b73`

The package is week-to-date and private to NFS. Do not copy its evidence content into GitHub or public R-matrix posts.

## Verified source facts

- memoria: 32 records, latest freshness 2026-12-10T08:35:02Z.
- R-matrix: 41 records, latest freshness 2026-12-10T09:18:46Z.
- GitHub: 4 commits, latest freshness 2026-12-10T17:17:59+08:00.
- Notes: stale/historical only, latest mtime 2026-09-22. No current-week Notes body is present.

## Required consumer work

1. Read `READY` and verify its `manifest_sha256` against `manifest.json` and the expected value above.
2. Recompute every listed source's SHA-256 and byte count. Reject the package on any mismatch; do not silently fall back to another package for this staging run.
3. Implement `consume_personal_weekly.py` with Python standard library only. It must emit a machine-readable validation JSON with source IDs, hashes, freshness, stale flags, record counts and package week/revision.
4. Add deterministic tests for: valid package, modified source hash, missing source, and stale Notes being historical context rather than current evidence. Run all tests without an LLM or external network.
5. Using the validated evidence, write `PERSONAL_WEEKLY_W50.md` in the assigned job directory:
   - Clearly mark it week-to-date, not a finalized Friday report.
   - Group work by impact/project, using current memoria/R-matrix/GitHub evidence.
   - Cite concrete source anchors where available: memory IDs, R-matrix topic/post IDs and GitHub commit SHAs.
   - Separate facts from inference and explicitly list missing/stale inputs. Do not treat old Notes as current work.
   - Redact credentials and personal secrets; do not include raw AMQP URLs or tokens.
6. Write `PERSONAL_CONSUMER_RESULT.md` with validation/test results, report path, backend behavior and remaining production requirements (scheduled Mac publisher, 225 consumer, stale/degraded behavior, external-delivery approval).

## Prohibited actions

No external delivery, Feishu messages, production service/timer changes, credential reading, or writes to NFS/GitHub. The staging report remains in the job directory until Mac retrieves and reviews it.

## R-matrix response

Return the validation/test counts and results, absolute paths for `PERSONAL_WEEKLY_W50.md`, `PERSONAL_CONSUMER_RESULT.md` and `consume_personal_weekly.py`, and any evidence limitations. Do not claim the production personal-weekly agent has been fully migrated.
