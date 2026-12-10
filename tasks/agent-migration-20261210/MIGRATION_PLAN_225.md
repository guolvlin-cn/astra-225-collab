# MIGRATION_PLAN_225 — Three Agents: Design & Runtime Inventory

Status: **design + inventory only. No deployment performed.** No existing service changed, no external message sent, no credential value read.
Author: astra-225 (task worker). Inputs: repo commit `f1f704f8657e1326712b22f07a598e132822366f` (HEAD verified), NFS `inventory.json` (SHA-256 verified).

---

## 1. Verified runtime facts on 225

| Item | State | Evidence |
|---|---|---|
| Node.js | v26.7.0 at `/home/guolvlin/.hermes/node/bin/node` | runs; **not on default PATH** |
| npm | 11.19.0 | works only with node bin dir prepended to PATH |
| npx | 11.19.0 | same PATH caveat |
| Python (system) | 3.14.4 `/usr/bin/python3` | **no pip module** |
| Python venv | 3.11 at `~/.hermes/hermes-agent/venv` | Hermes-owned; do not repurpose |
| git | 2.53.0 `/usr/bin/git` | GitHub reachable |
| systemd --user | `running`, `Linger=yes` | timers survive logout |
| User unit dir | `~/.config/systemd/user` writable | existing: astra-task-worker, hermes-gateway, motiris-gateway, motiris-weixin-bridge |
| Writable roots | `/home/guolvlin`, `~/.hermes`, `~/Agent` | confirmed writable |
| Name conflicts | none | `ai-news-agent`, `work-report-agent`, `algorithm-weekly-report-agent`, `/opt/agents`, `/srv/agents` all free |

**Runtime gap:** Node exists only via Hermes bundle and is not on PATH; npm shebang resolves `node` from PATH and fails without it. Any Node service must use `Environment=PATH=/home/guolvlin/.hermes/node/bin:/usr/local/bin:/usr/bin:/bin` or an absolute `ExecStart`. Python has no pip on the system interpreter — pin dependencies via a dedicated venv (do not touch the Hermes venv).

## 2. Network reachability (read-only probes)

| Endpoint | DNS | HTTP | Reachable |
|---|---|---|---|
| api.github.com | ok | 200 | yes |
| raw.githubusercontent.com | ok | 301 | yes |
| github.com | ok | 0 (TCP timeout) | **no** |
| rsshub.app | **fail** | 0 | no |
| hnrss.org | **fail** | 0 | no |
| feeds.arstechnica.com | **fail** | 0 | no |
| ruanyifeng.com, simonwillison.net | **fail** | 0 | no |

**Conclusion:** only GitHub API/raw works. Public RSS ingestion for AI news is **blocked** at DNS/egress. No Feishu messages were sent; no secret values read.

## 3. Name-conflict & directory decision

All target paths are free. Proposed layout (no creation performed yet):

```
/home/guolvlin/Agent/agents/
├── ai-news/{app,state,archive/daily,archive/weekly,logs}
├── personal-weekly/{app,inbox,reports,state,logs}
└── team-weekly/{app,inbox,reports,state,logs}
```

NFS paths (read-only consumption): `/home/guolvlin/share-nfs/astra225/...` (evidence packages, legacy member tree mirror).

## 4. Services / timers (proposed unit names)

| Agent | Unit | Timer | Schedule |
|---|---|---|---|
| AI news | `ai-news.service` | `ai-news.timer` | Mon–Fri 09:00 |
| Personal weekly | `personal-weekly.service` | `personal-weekly.timer` | Fri 18:00 |
| Team weekly | `team-weekly.service` | `team-weekly.timer` | Fri 18:00 |

Common unit contract: `Type=oneshot`, `WorkingDirectory=`, `EnvironmentFile=` (protected env file, `chmod 600`), `ExecStart` with absolute node/python, `Restart=on-failure`, `TimeoutStartSec`, `Nice`, journal logging. Timers `Persistent=true`, `AccuracySec=1min`.

## 5. Environment variable names (names only — never read/emit values)

`MINIMAX_API_KEY`, `FEISHU_APP_ID`, `FEISHU_APP_SECRET`, `FEISHU_CHAT_ID`.

Additional names the design will need (create later, values from user): `GITHUB_TOKEN` (read-only repo access if private), `AGENT_ENV_FILE` (path to protected env), `NFS_EVIDENCE_ROOT`, `RMATRIX_ENDPOINT`. No values are stored or printed here.

## 6. Migration order (recommended)

1. **Team weekly** — lowest risk: Python, no secrets, read-only NFS + R-matrix. Proves the unit/timer pattern.
2. **Personal weekly** — depends on the Mac publisher package protocol (§7); read-only consumption, degrades to stale state.
3. **AI news** — Node, needs the PATH fix **and** the RSS egress blocker resolved (§2). Schedule last; keep Mac schedule until egress is cleared.

Rationale: front-load the agent with the fewest external blockers, isolate the network blocker to the last phase, and validate the systemd pattern once before replicating.

## 7. Personal weekly — Mac publisher evidence protocol

The Mac publisher emits a **content-addressed weekly READY package**; 225 never reads Mac-local Notes directly (AppleScript cannot run on 225).

```
personal-weekly/inbox/
  pkg-2026-W49/
    manifest.json
    sources/
      memoria.jsonl        # work-notes for the week
      rmatrix.jsonl        # R-matrix activity slice
      github.json          # repo commit digest
      notes/               # filtered Apple-Notes markdown export
    READY                  # written LAST, after all files
```

`manifest.json` shape:
```json
{
  "schema": "pw-evidence.v1",
  "week": "2026-W49",
  "since": "2026-12-01T00:00:00+08:00",
  "until": "2026-12-07T23:59:59+08:00",
  "generated_at": "...",
  "publisher_host": "mac",
  "sources": [
    {"id":"memoria","type":"memoria","freshness":"2026-12-05T..","sha256":"...","bytes":123,"path":"sources/memoria.jsonl"},
    {"id":"rmatrix","type":"rmatrix","freshness":"...","sha256":"...","bytes":0,"path":"sources/rmatrix.jsonl"},
    {"id":"github","type":"github","freshness":"...","sha256":"...","path":"sources/github.json"},
    {"id":"notes","type":"notes","freshness":"2026-09-22T..","sha256":"...","path":"sources/notes/"}
  ],
  "privacy": {"redacted":true,"rules":["secret-filter","pii-filter"]}
}
```

Rules:
- **READY marker** written atomically last; 225 only consumes a complete READY package.
- **Freshness**: each source carries `freshness` (latest mtime observed on Mac). 225 compares to `until`; a source older than a threshold (Notes > 7 days, memoria/R-matrix/GitHub > 48h before `until`) is **marked stale, not silently dropped**. Notes are historical context only when stale (inventory shows Notes newest 2026-09-22 — stale for W49).
- **Integrity**: 225 recomputes SHA-256 of every listed file; mismatch → reject package, fall back to last valid READY, emit `degraded: hash_mismatch`.
- **Dedup**: `pkg-<week>` idempotent; re-generated packages bump a `revision` and 225 picks highest `revision` with valid hashes.
- **Degradation**: Mac offline → 225 uses latest READY if within `max_staleness`, else produces a report header `INPUT_STALE` and proceeds with GitHub-only + explicit gaps. Never blocks unrelated work.
- **Provenance**: each report section cites source ids and freshness so omissions are visible.

## 8. Team weekly — R-matrix live collection + NFS fallback

Members (from inventory, N=5): configured explicitly, never hard-coded from names in public docs.

Collection protocol:
- **Request**: per member, send R-matrix collection request with `member_id`, `since`, `until` (explicit ISO range; never "last week" inference), `request_id`.
- **Reply correlation**: match by `request_id`; ignore uncorrelated replies.
- **Integrity**: reply body carries `sha256`; 225 recomputes and stores by hash.
- **Dedup**: key = `(member_id, week, sha256)`; duplicate submissions keep latest by `received_at`, record count.
- **Date-range matching**: strict — a submission is valid only if its declared range covers `[since,until]`; partial range = `late/incomplete`.
- **Late/missing**: statuses `ok | late | missing | duplicate | hash_mismatch`; missing-member list is explicit.
- **NFS fallback**: for any member with no valid live reply, read legacy tree last, but **only as historical context** (inventory latest 2026-08-19..08-31 → stale for a 2026-12 week). Label `source=legacy_nfs(stale)`.
- **Partial-summary approval**: if any member is `missing`/`late`/`hash_mismatch`, 225 builds a **partial draft** and halts at an approval gate: it emits `AWAITING_APPROVAL` with the completeness table and does **not** publish/deliver until an explicit approval token/message is received. Approval records `approved_by`, `scope=partial`, `excluded_members`.

## 9. Acceptance plan (per agent)

- Unit: `systemctl --user start <unit>` → exit 0; journal shows terminal `SUCCESS` (never treat SIGTERM as success).
- AI news: pre/post state persisted; same-day dedup; no zombie work-context discovery; network failure surfaced (not swallowed).
- Personal weekly: consume a synthetic READY package; verify SHA-256 gate, stale-Notes labeling, degraded path when Mac offline; idempotent week rerun.
- Team weekly: N-member test set with one missing, one late, one duplicate, one hash mismatch → correct statuses, explicit missing list, and approval gate blocks partial publish.
- No secrets in logs or reports; env file mode 600.

## 10. Blockers requiring user action

1. **RSS egress/DNS**: rsshub/hnrss/arstechnica/etc. do not resolve on 225 → AI news cannot run full pipeline. Needs allowlist/proxy or an alternate feed source reachable from 225.
2. **Node on PATH**: decide PATH injection via unit `Environment=` vs absolute `ExecStart` before writing units.
3. **Python deps**: no system pip; confirm a dedicated venv (not Hermes venv) for Python agents.
4. **Protected env file**: user must provision `MINIMAX_API_KEY`, `FEISHU_APP_ID`, `FEISHU_APP_SECRET`, `FEISHU_CHAT_ID` (+ `GITHUB_TOKEN` if needed).
5. **Mac publisher**: must implement the READY package + manifest (§7) and record freshness; without it personal weekly runs degraded-only.
6. **Team R-matrix**: member IDs, request/reply channel, and approval authority must be confirmed.
