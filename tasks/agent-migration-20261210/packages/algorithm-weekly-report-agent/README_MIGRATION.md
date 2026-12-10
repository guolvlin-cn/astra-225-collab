# Team weekly agent — migration reference package

The current implementation is Node.js + MiniMax, not Python/no-secret. This package carries the current per-member summarization and team synthesis logic with environment-based paths and a vendored MiniMax client. Member metadata and report bodies are supplied separately through private NFS.

The target implementation on 225 must add a standard-library Python collector for R-matrix live submissions, integrity/dedup/date-range checks, NFS legacy fallback, and a partial-summary approval gate. It may use the existing MiniMax backend when `MINIMAX_API_KEY` is provisioned, or a separately tested 225 Astra backend. Do not claim report generation works without a verified LLM backend.

No production messages, external report delivery or timer enablement is allowed during the implementation task. Required synthetic acceptance: five configured members with one missing, one late, one duplicate and one hash mismatch; correct status table and an approval gate that blocks partial publication.
