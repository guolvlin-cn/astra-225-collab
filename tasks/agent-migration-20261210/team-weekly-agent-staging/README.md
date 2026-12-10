# team-weekly-agent (staging implementation)

Python standard-library collector for the team weekly report migration, plus the
preserved Node.js + MiniMax reference package. **Staging only: no service is
installed or enabled, no member was contacted, no external report/Feishu message
was sent, and no LLM backend is claimed as working.**

## Layout

```
team-weekly-agent/
├── team_weekly/
│   ├── envelope.py   # team-rq.v1 / team-rp.v1, strict dates, body SHA-256
│   ├── members.py    # private members.json loader (NFS archive, not public)
│   ├── collector.py  # request_id correlation, dedup, range check, statuses
│   ├── legacy.py     # legacy_nfs(stale) fallback, history only
│   ├── approval.py   # AWAITING_APPROVAL gate, explicit external approval
│   ├── backend.py    # LLM backend boundary (minimax / astra / null)
│   └── cli.py        # prepare + collect commands, exit codes 0/2/3
├── systemd/          # team-weekly.service + .timer templates (NOT installed)
├── reference/        # unmodified Node.js + MiniMax reference implementation
└── tests/            # deterministic stdlib unittest suite (no LLM/network)
```

## Data contract

Request (`team-rq.v1`): `request_id`, `member_id`, `since`, `until`, `issued_at`.
The range is explicit; nothing infers "last week".

Reply (`team-rp.v1`): `request_id`, `member_id`, `since`, `until`,
`submitted_at`, `sha256`, `body`.

Collector rules:

- replies match by `request_id`; unknown ids or member mismatches are ignored;
- body SHA-256 is recomputed; mismatches are `hash_mismatch` and never stored;
- dedup key `(member_id, week, sha256)` keeps the latest `submitted_at` and
  records the duplicate count (`duplicate` status, non-blocking by itself);
- the declared range must fully cover the requested range, otherwise `late`;
- statuses: `ok | late | missing | duplicate | hash_mismatch`;
- legacy NFS is consulted last, only for non-`ok` members, always labelled
  `legacy_nfs(stale)` and `historical_only`; it never yields `ok`.

## Publication gate

Any `missing` / `late` / `hash_mismatch` member yields `AWAITING_APPROVAL` and
blocks publication. Approval must be an explicit external token naming a
different approver, the pending `request_id`, `scope=partial`, the exact excluded
members and a future expiry. Self-approval by the agent identity is rejected.
External delivery is disabled in the implementation.

## Usage

```bash
cd team-weekly-agent
/usr/bin/python3 -m team_weekly.cli prepare \
  --members <private>/members.json \
  --since 2026-12-07 --until 2026-12-11 \
  --out /tmp/team-weekly/requests.json

/usr/bin/python3 -m team_weekly.cli collect \
  --members <private>/members.json \
  --requests /tmp/team-weekly/requests.json \
  --replies /tmp/team-weekly/replies.jsonl \
  --since 2026-12-07 --until 2026-12-11 \
  --out-dir /tmp/team-weekly/out \
  --legacy-root /home/guolvlin/share-nfs/astra225/agent-migration-20261210/legacy
```

Exit codes: `0` publication allowed, `2` input/contract error, `3`
`AWAITING_APPROVAL`.

## Tests

```bash
cd team-weekly-agent
/usr/bin/python3 -m unittest discover -s tests -t . -v
```

Tests use synthetic members and bodies only; they never read the private
archive, never call an LLM and never touch the network.

## LLM backend

`MinimaxBackend` guards the preserved Node.js + MiniMax reference path and
reports `unverified` even when a key is present; `AstraBackend` is
`not_implemented`. See `../TEAM_MIGRATION_RESULT.md` for the backend status and
remaining blockers.
