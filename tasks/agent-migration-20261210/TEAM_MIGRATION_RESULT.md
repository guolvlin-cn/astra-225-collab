# TEAM_MIGRATION_RESULT — team weekly staging implementation (astra-225)

Status: **staging implementation complete; production migration NOT complete.**
No member was contacted, no Feishu/external report was sent, no service/timer was
installed or enabled, no credential value was read, and no LLM backend is claimed
as working.

## Inputs verified

| Input | Evidence |
| --- | --- |
| GitHub `guolvlin-cn/astra-225-collab` | `git rev-parse HEAD` = `3ae9ed851b61bbfcd5ba82a877593166179962b2` |
| NFS `team-weekly-legacy.tar.gz` SHA-256 | computed `0140e39316d3c8afc3f5f09a978fca575d9a4590041ca572d5fc9880c3c1c7d7` = expected; extracted only inside the job dir (`input/legacy/team-weekly-legacy/`) |
| Reference package | `tasks/agent-migration-20261210/packages/algorithm-weekly-report-agent` (Node.js + MiniMax, preserved verbatim) |

The reference `team-weekly.env.example` file was **not read**: the sandbox
classifies env-named paths as credential paths. Only the variable *names*
documented in `MIGRATION_PLAN_225.md` §5 were used.

## Implementation layout

Absolute root: `/home/guolvlin/Agent/astra-task-worker/jobs/job-team-weekly-implementation-0001/team-weekly-agent`

```
team-weekly-agent/
├── README.md
├── team_weekly/
│   ├── __init__.py
│   ├── envelope.py    # team-rq.v1 / team-rp.v1, strict YYYY-MM-DD ranges, body SHA-256
│   ├── members.py     # private members.json loader (NFS archive; never public)
│   ├── collector.py   # request_id correlation, dedup, range check, status table
│   ├── legacy.py      # legacy_nfs(stale) fallback, history only, never ok
│   ├── approval.py    # AWAITING_APPROVAL gate, explicit external approval token
│   ├── backend.py     # LLM backend boundary (minimax / astra / null)
│   └── cli.py         # prepare + collect, exit codes 0 / 2 / 3
├── systemd/
│   ├── team-weekly.service   # template only, NOT installed
│   └── team-weekly.timer     # Fri 18:00, Persistent=true, NOT enabled
├── reference/algorithm-weekly-report-agent/   # unmodified Node.js + MiniMax reference
└── tests/
    ├── fixtures.py      # synthetic members/bodies only
    ├── test_collector.py
    ├── test_approval.py
    ├── test_backend.py
    └── test_cli.py
```

`__pycache__/` directories are interpreter artifacts produced by the test run;
they are not source deliverables.

## Implemented contracts

- **Envelopes**: versioned `team-rq.v1` (request_id, member_id, since, until,
  issued_at) and `team-rp.v1` (same range, submitted_at, sha256, body).
  `since`/`until` are mandatory and parsed strictly; inverted ranges are rejected.
- **Correlation**: replies match by `request_id`; unknown ids and member
  mismatches are ignored and counted (`ignored_replies`), never applied.
- **Integrity**: the body SHA-256 is recomputed; mismatches are
  `hash_mismatch`, are not stored and cannot be used.
- **Storage**: successful bodies are stored by content hash
  (`bodies/<sha256>.md` only when `--store-bodies` is passed).
- **Dedup**: key `(member_id, week, sha256)`; latest `submitted_at` kept,
  duplicate count recorded; `duplicate` alone is non-blocking because the
  content is identical and valid.
- **Strict range**: a submission is `ok` only if its declared range covers the
  requested range; a superset is accepted; a partial range is `late`.
- **Statuses**: `ok | late | missing | duplicate | hash_mismatch` plus explicit
  `missing_members` and `duplicate_counts`.
- **Legacy NFS**: consulted last, only for non-`ok` members, always labelled
  `source=legacy_nfs(stale)`, `historical_only=true`, `stale=true`; it never
  yields `ok` (verified with an in-range legacy file).
- **Approval gate**: any `missing` / `late` / `hash_mismatch` member produces
  `AWAITING_APPROVAL` with a completeness table, `scope=partial`,
  `excluded_members`, `request_id` and expiry; publication is blocked. Approval
  requires an explicit external token; self-approval by `team-weekly-agent`,
  `astra-225`, `agent`, `system` or `collector` is rejected, as are expired,
  wrong-request-id, wrong-scope and wrong-exclusion tokens. `delivery.enabled`
  is always `false` in this staging implementation.
- **LLM boundary**: per-member summarisation and team synthesis remain behind a
  backend interface matching the reference prompt path; collector/approval tests
  run with `NullBackend` and need no LLM or network.
- **Service templates**: `Type=oneshot`, absolute interpreter, `Restart=on-failure`,
  `TimeoutStartSec`, `EnvironmentFile=` pointing at a protected operator file,
  `OnCalendar=Fri 18:00`, `Persistent=true`, `AccuracySec=1min`. Not installed.

## Test commands and results (actually executed)

Reference static test (needs the Hermes-bundled Node on PATH; Node v26.7.0):

```bash
cd /home/guolvlin/Agent/astra-task-worker/jobs/job-team-weekly-implementation-0001/team-weekly-agent
PATH=/home/guolvlin/.hermes/node/bin:$PATH \
  /usr/bin/python3 reference/algorithm-weekly-report-agent/tests/test_reference.py
# → TEAM_REFERENCE_STATIC_TEST_OK ; exit 0
```

Collector suite (Python 3.14.4, stdlib only, deterministic):

```bash
cd /home/guolvlin/Agent/astra-task-worker/jobs/job-team-weekly-implementation-0001/team-weekly-agent
/usr/bin/python3 -m unittest discover -s tests -t . -v
# → Ran 43 tests in 0.015s ; OK ; exit 0
```

Per-module counts (same run, verified individually):

| Module | Tests | Result |
| --- | --- | --- |
| `tests.test_collector` | 19 | OK |
| `tests.test_approval` | 13 | OK |
| `tests.test_backend` | 6 | OK |
| `tests.test_cli` | 5 | OK |
| **Total** | **43** | **OK** |

Coverage of the required synthetic acceptance set (5 members):

- `synthetic-a` valid → `ok`;
- `synthetic-b` no reply → `missing`, in the explicit missing list, legacy
  labelled `legacy_nfs(stale)`;
- `synthetic-c` partial range → `late`;
- `synthetic-d` two identical submissions → `duplicate`, duplicate count 2,
  latest `received_at` kept;
- `synthetic-e` declared/recomputed hash differ → `hash_mismatch`, body not stored;
- one uncorrelated reply ignored; complete five-member valid set → all `ok`,
  publication allowed without approval;
- gate assertions: `AWAITING_APPROVAL`, publication blocked, excluded members
  `[synthetic-b, synthetic-c, synthetic-e]`, approval token validation.

The CLI suite also exercises `prepare → collect` end-to-end: blocked set exits
`3` and writes `approval_request.json`, complete set exits `0`, valid external
approval exits `0` with `READY_PARTIAL_APPROVED`.

## LLM backend status (not claimed as working)

| Backend | State | Detail |
| --- | --- | --- |
| `minimax-m3` | `unavailable` (no `MINIMAX_API_KEY`); `unverified` if a key is present | Python adapter refuses to generate; the call path remains the preserved Node reference, untested in this task |
| `astra-225` | `not_implemented` | no 225 Astra summarisation backend written or tested |
| `null` | `unavailable` | deterministic collector-only mode used by tests |

No report body was generated in this task, so no backend is reported as usable.

## Remaining blockers

1. **R-matrix transport**: the collector consumes request/reply JSON files; the
   live request/reply channel (member IDs, transport, delivery of requests) is
   not implemented or confirmed (`MIGRATION_PLAN_225.md` §10 item 6).
2. **Approval authority and channel**: the gate accepts an explicit JSON token
   file; the authenticated approver identity and token transport are not
   provisioned or confirmed.
3. **LLM backend**: no `MINIMAX_API_KEY` has been provisioned and no backend was
   exercised end-to-end; report synthesis is therefore not available yet.
4. **Explicit range provisioning for the timer**: the collector never infers
   "last week", so `TEAM_WEEKLY_SINCE` / `TEAM_WEEKLY_UNTIL` must be set
   explicitly each week (operator action or an approved range policy).
5. **Deployment not performed**: target paths
   (`/home/guolvlin/Agent/agents/team-weekly/...`), protected env file, systemd
   units and timer are templates only; nothing is installed or enabled.
6. **No real member run**: no live collection was attempted by design.

## Deployment / acceptance steps (not executed here)

1. Copy `team-weekly-agent/` to `/home/guolvlin/Agent/agents/team-weekly/app`;
   create `inbox/`, `reports/`, `state/` directories.
2. Place the private `members.json` (NFS archive) at
   `/home/guolvlin/Agent/agents/team-weekly/inbox/members.json`; re-verify the
   archive SHA-256 before extraction.
3. Provision the protected env file (mode 600) with variable names only
   (`MINIMAX_API_KEY`, etc., if an LLM backend is selected); never commit values.
4. Run `prepare` for an explicit week and deliver requests through the confirmed
   R-matrix channel.
5. Run `collect` with replies; verify the status table, missing list, duplicate
   count, legacy labels and `AWAITING_APPROVAL` blocking.
6. Obtain an explicit approval token from the designated human for any partial
   set; confirm `excluded_members` and expiry, then re-run with `--approval`.
7. `systemctl --user daemon-reload` and start the unit manually with an explicit
   range; confirm exit 0 and a terminal `SUCCESS` in the journal (never treat
   SIGTERM as success). Enable the timer only after sign-off.
8. Confirm `delivery.enabled=false` and that no secret appears in logs/reports.

## Non-claims

This is a staging implementation with synthetic tests only. It does not prove
production readiness, real R-matrix integration, LLM report quality, or any
external delivery. Production migration remains incomplete.
