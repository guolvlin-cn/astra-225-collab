# Team weekly collection proposal — pending member-channel mapping

Status: **proposal only**. No live member request or production collection has been performed.

## Transport-neutral submission contract

Every member submits the same versioned envelope regardless of channel:

```json
{
  "schema": "team-weekly.v1",
  "member_id": "<private member id>",
  "since": "YYYY-MM-DD",
  "until": "YYYY-MM-DD",
  "week": "YYYY-Www",
  "revision": 1,
  "submitted_at": "ISO-8601",
  "body_sha256": "sha256(markdown body)",
  "body": "private markdown",
  "transport": "rmatrix | weixin | feishu | nfs_file",
  "sender_verified": true
}
```

The private member/transport mapping stays on NFS or in a protected 225 config, not in public GitHub. The collector continues to verify request_id, range, body hash, duplicates and revision.

## How to handle incomplete R-matrix accounts

1. **Self**: the personal-weekly pipeline produces the owner's submission automatically from memoria, substantive R-matrix activity, GitHub and live Notes evidence.
2. **Members with R-matrix accounts**: 225 sends an explicit request with member_id, since/until and request_id; the member or their agent replies with the same envelope.
3. **Members without R-matrix accounts**: use the confirmed WeChat or Feishu direct-message channel with the identical envelope. A bot request is not a substitute for sender verification; the sender-to-member mapping must be configured explicitly.
4. **Manual fallback**: a member can place a Markdown file plus envelope metadata in a private NFS intake directory. Legacy files remain historical context and cannot silently count as current submissions.

Add `channel_unconfigured` as a distinct state from `missing`, `late`, `duplicate` and `hash_mismatch`. An unconfigured account is an infrastructure gap, not evidence that the member failed to report.

## Collection rhythm

- Thursday 17:00: issue per-member requests with explicit since/until.
- Friday 12:00: remind only missing/late/channel_unconfigured members through their configured transport.
- Friday 17:00: freeze the first collection set; later submissions create a new revision.
- Friday 18:00: generate the team report with a completeness/provenance table.

Deduplicate by `(member_id, week, body_sha256)`, keep the latest revision, and never treat stale legacy data as current. A complete set can proceed automatically. A partial team report still requires explicit owner approval; the no-human-review decision applies only to personal weekly and AI news.

## Pending user decisions

1. Private member-to-transport mapping and which non-R-matrix channel to use for each member.
2. Human approver for incomplete team summaries.
3. Whether manual NFS intake is acceptable as a fallback for members without agent accounts.

Team implementation remains pending until those choices are confirmed.
