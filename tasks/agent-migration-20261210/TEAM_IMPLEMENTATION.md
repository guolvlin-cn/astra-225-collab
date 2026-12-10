# Team weekly implementation task for astra-225

## Objective

Implement and test the 225 team-weekly collector and migration package using the sanitized reference source and the private legacy NFS archive. This is an implementation/staging task, not production rollout.

## Inputs

- Reference package: `tasks/agent-migration-20261210/packages/algorithm-weekly-report-agent`
- Joint design: `tasks/agent-migration-20261210/MIGRATION_PLAN_225.md`, especially §8 and §9
- Private NFS archive: `/home/guolvlin/share-nfs/astra225/agent-migration-20261210/team-weekly-legacy.tar.gz`
- Expected archive SHA-256: `0140e39316d3c8afc3f5f09a978fca575d9a4590041ca572d5fc9880c3c1c7d7`

## Required implementation

Create the target implementation inside the assigned job directory, under `team-weekly-agent/`:

1. **Collector (Python standard library only)**
   - Load member metadata from the private `members.json` extracted from the NFS archive; never put member names or report bodies in the public repository.
   - Accept explicit `since` and `until`; no inferred "last week" range.
   - Define a versioned R-matrix request/reply envelope containing `member_id`, `since`, `until`, `request_id`, body SHA-256 and submission timestamp.
   - Match replies by `request_id`; ignore uncorrelated replies.
   - Recompute body SHA-256 and store submissions by content hash.
   - Deduplicate by `(member_id, week, sha256)`; keep latest `received_at` and record duplicate count.
   - Require declared ranges to cover the requested range; partial range is not `ok`.
   - Produce per-member statuses: `ok | late | missing | duplicate | hash_mismatch`, with explicit missing-member list.
   - Use legacy NFS only as fallback history and label it `legacy_nfs(stale)`; stale legacy data must not make a current submission `ok`.

2. **Approval gate**
   - Build a completeness table and a partial draft where appropriate.
   - If any member is missing, late, incomplete or hash-mismatched, return `AWAITING_APPROVAL` and block publication/delivery.
   - Record approval schema with `approved_by`, `scope=partial`, `excluded_members`, `request_id` and expiry. Do not implement an implicit or self-approved bypass.

3. **LLM backend boundary**
   - The current reference is Node.js + MiniMax, not Python/no-secret.
   - Preserve the per-member summarization/team synthesis path and its environment-based config.
   - Define a backend interface. MiniMax may be used only when `MINIMAX_API_KEY` is provisioned in a protected env file. A 225 Astra backend must be tested separately; do not claim it works or invoke nested Astra through a blocked approval path.
   - Collector and approval tests must not require an LLM or external network.

4. **Service templates, disabled by default**
   - Add `team-weekly.service` and `team-weekly.timer` templates matching the joint design: Friday 18:00, `Type=oneshot`, `Persistent=true`, absolute interpreter paths and protected env file.
   - Do not install or enable them during this task.

5. **Tests and result document**
   - Add deterministic tests for five configured members containing: one valid, one missing, one late/partial-range, one duplicate and one hash mismatch.
   - Assert the complete status table, duplicate count, missing list, stale legacy labeling and `AWAITING_APPROVAL` publication block.
   - Add a valid complete-set test showing publication is allowed only after all required inputs are valid (or explicit approval exists for a partial set).
   - Run the reference static test and all new collector tests.
   - Write `TEAM_MIGRATION_RESULT.md` with implementation layout, exact test commands/results, backend choice/status, remaining blockers and deployment/acceptance steps.

## Prohibited actions

- No live member requests, external report delivery, Feishu messages, production service changes or timer enablement.
- No reading or printing credentials, no personal/team report content in public GitHub files, and no writes to NFS or the source GitHub repository.

## R-matrix response

Return absolute paths for `team-weekly-agent/` and `TEAM_MIGRATION_RESULT.md`, test counts/results, LLM backend status and exact remaining blockers. Do not claim production migration is complete.
