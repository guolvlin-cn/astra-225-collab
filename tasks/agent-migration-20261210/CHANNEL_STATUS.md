# Astra backend and report-channel status — 2026-12-10

## Astra LLM backend

- 225 runs Astra CLI 0.2.17 and supports `chat --no-resume -y --permission-mode deny --json --no-color --stdin`.
- Direct smoke run `7120ec34-8439-4dcc-95a0-8c21d15e6cac` returned `success=true`, `final_state=completed`, `tool_calls_count=0`, and `text={"...backend":"astra"}`.
- The backend wrappers intentionally omit `--model`, so they use the current Astra configuration instead of pinning a historical model name. They reject non-completed responses, empty text and any tool use.
- Offline contract tests cover default-no-model-override, deny mode and tool-safety rejection. Real-generation acceptance is tracked separately in `ASTRA_BACKEND_VALIDATION.md` after it is produced.

## Confirmed channel: personal WeChat via iLink

225 already has:

- `motiris-gateway.service`: active/running, listening on `127.0.0.1:8899`; `/health` requires authentication.
- `motiris-weixin-bridge.service`: active/running since 2026-11-26, using the personal-WeChat iLink long-poll bridge.
- Outbound code path `ilink_send_message(...)` → `ilink/bot/sendmessage`, including message splitting and per-user context tokens. This is evidence of send capability, not merely an inbound listener.

### Remaining binding step

The environment has no dedicated `WEIXIN_REPORT_TARGET`. Existing sender/context identifiers cannot safely be assumed to belong to the owner, so no smoke message has been sent and no recipient ID has been copied into public files.

To finish binding without guessing, the owner should send **`绑定周报`** to the existing WeChat bot used by `motiris-weixin-bridge`. The latest direct sender can then be recorded in a protected `WEIXIN_REPORT_TARGET` setting and verified with one explicit smoke message. Until that happens, report delivery remains unconfigured.

## WeCom / Feishu

No verified outbound WeCom or Feishu channel has been established on 225 in this check. Existing Mac-side Feishu credentials are not treated as portable or already configured. Personal WeChat/iLink is the currently confirmed shortest path; Feishu or WeCom would need a separate authenticated bot/app and recipient binding.

## Delivery policy

Personal weekly and AI news have **no human-review gate** per the owner's decision. Automatic delivery is allowed only after technical generation/privacy checks and direct-recipient binding succeed. Incomplete team summaries still require explicit approval.
