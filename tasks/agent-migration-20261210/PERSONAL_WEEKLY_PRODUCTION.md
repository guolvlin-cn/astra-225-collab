# Personal weekly — Astra production design

## Pipeline

`Mac publisher → NFS revisioned READY package → 225 validator → Astra current model → private Markdown report → configured message channel`

The 225 Astra CLI is the LLM backend. It uses the current configured model without `--model`, runs with `--permission-mode deny`, and requires a completed JSON result with zero tool calls. MiniMax is not required.

`generate_personal_weekly.py` first runs the existing fail-closed package validator, filters both `title` and `body` for `[tester]` / `smoke do-not-keep` markers, submits only current evidence to Astra, and checks the generated report for sensitive tokens/AMQP URLs before writing it privately.

## Required publisher fixes

1. **Notes freshness**: the current `notes.js` prefers any existing Markdown export directory. Old files therefore shadow the live AppleScript fallback. At publish time on Mac, either force live AppleScript through an explicit `NOTES_FORCE_OSASCRIPT=1` switch or refresh the export before reading it. Record export status, current-range count and freshness; never treat a non-empty old directory as fresh evidence.
2. **R-matrix noise**: exclude `[tester]` / `smoke do-not-keep` and other explicitly marked test residue. Keep substantive work posts and their topic/post anchors.
3. **Immutable revisions**: replace fixed `pkg-<week>` / `revision=1` publication with `pkg-<week>-rN` plus an atomically updated `latest.json`. A failed refresh must leave the previous valid package intact.
4. **Evidence limits**: GitHub commit metadata alone cannot establish change size or correctness. Add diffstat where available, otherwise label the limitation instead of inferring it.
5. **Offline behavior**: invalid hashes reject the package. If Mac/NFS is offline, use the latest valid package within its freshness threshold; otherwise emit `INPUT_STALE` and continue only with available sources, with explicit gaps.

## Scheduling and delivery

- Mac publisher: during NFS-available work hours; final full-week package Friday afternoon.
- 225 consumer/generator: Friday 18:00 for the full week; week-to-date runs are explicitly labeled.
- Personal weekly has **no human-review gate** per the owner's 2026-12-10 decision. Technical validation still applies: package integrity, no secret leakage, source freshness/degraded labels and completed Astra generation.
- Delivery is automatic after the report passes those technical checks and a direct recipient channel is bound. A degraded report must state its limitations; it must not silently claim complete evidence.

## Validation

- Existing package/consumer tests cover missing, stale, tampered and privacy cases.
- `astra_backend.py` and `generate_personal_weekly.py` add current-model/no-tool and smoke-filter contracts.
- Real 225 acceptance must produce a report whose metadata records `backend=astra-current-model`, source counts, excluded smoke count, package hash and report SHA-256. Raw report content remains private.
