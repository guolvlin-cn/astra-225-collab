"""Deterministic R-matrix collector: correlation, integrity, dedup, statuses.

Contract (TEAM_IMPLEMENTATION.md / MIGRATION_PLAN_225.md §8):

* replies are matched by ``request_id``; uncorrelated replies are ignored;
* the body SHA-256 is recomputed and submissions are kept by content hash;
* dedup key is ``(member_id, week, sha256)``; the latest ``submitted_at`` wins
  and the duplicate count is recorded;
* a submission is valid only when its declared range fully covers the
  requested range — a partial range is ``late``, never ``ok``;
* statuses are ``ok | late | missing | duplicate | hash_mismatch``;
* legacy NFS fallback is history only and never upgrades a status.
"""

from __future__ import annotations

import hashlib
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone

from . import legacy
from .envelope import DateRange, EnvelopeError, Reply, Request, sha256_text, week_key
from .members import Member

STATUS_OK = "ok"
STATUS_LATE = "late"
STATUS_MISSING = "missing"
STATUS_DUPLICATE = "duplicate"
STATUS_HASH_MISMATCH = "hash_mismatch"

ALL_STATUSES = (
    STATUS_OK,
    STATUS_LATE,
    STATUS_MISSING,
    STATUS_DUPLICATE,
    STATUS_HASH_MISMATCH,
)

# A duplicate is a *valid* content duplicate (same member/week/hash) and is kept
# with the latest received_at; it is recorded for audit but does not block a
# publication on its own.  Everything below requires explicit approval.
BLOCKING_STATUSES = frozenset({STATUS_MISSING, STATUS_LATE, STATUS_HASH_MISMATCH})


class CollectionError(ValueError):
    """Raised when the collection inputs violate the contract."""


def build_request_id(member_id: str, date_range: DateRange) -> str:
    """Deterministic, replay-safe request id (no random state needed)."""
    seed = "|".join(
        [member_id, date_range.since.isoformat(), date_range.until.isoformat()]
    )
    digest = hashlib.sha256(seed.encode("utf-8")).hexdigest()[:12]
    return f"rq-{week_key(date_range.until)}-{member_id}-{digest}"


def build_requests(
    members: dict[str, Member],
    date_range: DateRange,
    issued_at: datetime | None = None,
) -> list[Request]:
    stamp = issued_at or datetime.now(timezone.utc)
    return [
        Request(
            request_id=build_request_id(member.member_id, date_range),
            member_id=member.member_id,
            range=date_range,
            issued_at=stamp,
        )
        for member in members.values()
    ]


@dataclass(frozen=True)
class Submission:
    """One correlated reply after integrity and range checks."""

    reply: Reply
    week: str
    recomputed_sha256: str
    hash_ok: bool
    range_ok: bool

    @property
    def dedup_key(self) -> tuple[str, str, str]:
        return (self.reply.member_id, self.week, self.recomputed_sha256)

    def to_audit_dict(self) -> dict[str, object]:
        return {
            "request_id": self.reply.request_id,
            "declared_sha256": self.reply.declared_sha256,
            "recomputed_sha256": self.recomputed_sha256,
            "hash_ok": self.hash_ok,
            "range_ok": self.range_ok,
            "since": self.reply.range.since.isoformat(),
            "until": self.reply.range.until.isoformat(),
            "submitted_at": self.reply.submitted_at.isoformat(),
        }


@dataclass
class MemberResult:
    member_id: str
    status: str
    detail: str
    submissions: list[Submission] = field(default_factory=list)
    duplicate_count: int = 0
    kept_sha256: str | None = None
    kept_submitted_at: datetime | None = None
    legacy: dict[str, object] | None = None

    @property
    def blocking(self) -> bool:
        return self.status in BLOCKING_STATUSES

    def to_dict(self) -> dict[str, object]:
        return {
            "member_id": self.member_id,
            "status": self.status,
            "blocking": self.blocking,
            "detail": self.detail,
            "duplicate_count": self.duplicate_count,
            "kept_sha256": self.kept_sha256,
            "kept_submitted_at": (
                self.kept_submitted_at.isoformat() if self.kept_submitted_at else None
            ),
            "legacy": self.legacy,
            "submissions": [item.to_audit_dict() for item in self.submissions],
        }


@dataclass
class CollectionResult:
    range: DateRange
    week: str
    requests: list[Request]
    members: dict[str, MemberResult]
    ignored_replies: int
    bodies: dict[str, str]

    @property
    def status_table(self) -> dict[str, str]:
        return {mid: result.status for mid, result in self.members.items()}

    @property
    def missing_members(self) -> list[str]:
        return [
            mid for mid, result in self.members.items() if result.status == STATUS_MISSING
        ]

    @property
    def blocking_members(self) -> list[str]:
        return [mid for mid, result in self.members.items() if result.blocking]

    @property
    def duplicate_counts(self) -> dict[str, int]:
        return {
            mid: result.duplicate_count
            for mid, result in self.members.items()
            if result.duplicate_count
        }

    @property
    def all_ok(self) -> bool:
        return not self.blocking_members

    def to_dict(self) -> dict[str, object]:
        return {
            "schema": "team-collection.v1",
            "week": self.week,
            "since": self.range.since.isoformat(),
            "until": self.range.until.isoformat(),
            "status_table": self.status_table,
            "missing_members": self.missing_members,
            "blocking_members": self.blocking_members,
            "duplicate_counts": self.duplicate_counts,
            "ignored_replies": self.ignored_replies,
            "all_ok": self.all_ok,
            "members": [result.to_dict() for result in self.members.values()],
        }


def _choose_kept(submissions: list[Submission]) -> Submission | None:
    usable = [item for item in submissions if item.hash_ok]
    if not usable:
        return None
    covering = [item for item in usable if item.range_ok]
    pool = covering or usable
    return max(pool, key=lambda item: item.reply.submitted_at)


def _classify(
    member_id: str,
    submissions: list[Submission],
    counts: Counter,
    kept: Submission | None,
) -> tuple[str, str]:
    if not submissions:
        return STATUS_MISSING, "no correlated reply for this request_id"
    if kept is None:
        return (
            STATUS_HASH_MISMATCH,
            "declared SHA-256 never matched the recomputed body hash",
        )
    if not kept.range_ok:
        return (
            STATUS_LATE,
            "declared range does not cover the requested range (partial range)",
        )
    if counts[kept.dedup_key] > 1:
        return (
            STATUS_DUPLICATE,
            f"{counts[kept.dedup_key]} identical submissions; kept latest received_at",
        )
    return STATUS_OK, "valid submission covering the requested range"


def collect(
    members: dict[str, Member],
    requests: list[Request],
    replies: list[Reply],
    *,
    legacy_root: str | None = None,
) -> CollectionResult:
    """Collect replies for ``requests`` and return per-member statuses."""
    if not requests:
        raise CollectionError("at least one request is required")

    requested = requests[0].range
    for request in requests[1:]:
        if request.range != requested:
            raise CollectionError("all requests must share one explicit date range")

    by_request_id: dict[str, Request] = {}
    for request in requests:
        if request.request_id in by_request_id:
            raise CollectionError(f"duplicate request_id {request.request_id!r}")
        if request.member_id not in members:
            raise CollectionError(f"request for unknown member {request.member_id!r}")
        by_request_id[request.request_id] = request

    correlated: dict[str, list[Reply]] = {mid: [] for mid in members}
    ignored = 0
    for reply in replies:
        request = by_request_id.get(reply.request_id)
        if request is None or request.member_id != reply.member_id:
            # Unknown request_id or member mismatch: never correlated.
            ignored += 1
            continue
        correlated[reply.member_id].append(reply)

    week = week_key(requested.until)
    results: dict[str, MemberResult] = {}
    bodies: dict[str, str] = {}

    for member_id in members:
        submissions: list[Submission] = []
        for reply in correlated[member_id]:
            try:
                recomputed = sha256_text(reply.body)
                hash_ok = recomputed == reply.declared_sha256
                range_ok = reply.range.covers(requested)
            except EnvelopeError:
                continue
            submissions.append(
                Submission(
                    reply=reply,
                    week=week,
                    recomputed_sha256=recomputed,
                    hash_ok=hash_ok,
                    range_ok=range_ok,
                )
            )

        counts: Counter = Counter(
            item.dedup_key for item in submissions if item.hash_ok
        )
        kept = _choose_kept(submissions)
        if kept is not None:
            # Content-addressed storage: the body is keyed by its own hash.
            bodies[kept.recomputed_sha256] = kept.reply.body

        kept_count = counts[kept.dedup_key] if kept is not None else 0
        duplicate_count = kept_count if kept_count > 1 else 0

        status, detail = _classify(member_id, submissions, counts, kept)

        # Legacy fallback is read last, for members without a valid live reply,
        # and is *always* labelled stale history.  It never changes status.
        legacy_info = None
        if status != STATUS_OK:
            legacy_info = legacy.legacy_context(legacy_root, member_id, requested.until)
            if legacy_info is not None:
                detail = f"{detail}; legacy_nfs(stale) history available, not current"

        results[member_id] = MemberResult(
            member_id=member_id,
            status=status,
            detail=detail,
            submissions=submissions,
            duplicate_count=duplicate_count,
            kept_sha256=kept.recomputed_sha256 if kept is not None else None,
            kept_submitted_at=kept.reply.submitted_at if kept is not None else None,
            legacy=legacy_info,
        )

    return CollectionResult(
        range=requested,
        week=week,
        requests=requests,
        members=results,
        ignored_replies=ignored,
        bodies=bodies,
    )


def render_status_table(result: CollectionResult) -> str:
    """Small markdown completeness table for logs/approval requests."""
    lines = [
        "| member_id | status | duplicate_count | legacy |",
        "| --- | --- | --- | --- |",
    ]
    for member_id, member_result in result.members.items():
        legacy_label = member_result.legacy["source"] if member_result.legacy else "-"
        lines.append(
            f"| {member_id} | {member_result.status} | "
            f"{member_result.duplicate_count} | {legacy_label} |"
        )
    return "\n".join(lines)
