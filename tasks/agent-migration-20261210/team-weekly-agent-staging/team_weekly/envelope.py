"""Versioned R-matrix request/reply envelopes for the team weekly collector.

Python standard library only.  The envelope contract is intentionally small:
a request names one member and one *explicit* date range; a reply is correlated
by ``request_id`` and carries the body plus its declared SHA-256.

Schemas
-------
team-rq.v1   request  : request_id, member_id, since, until, issued_at
team-rp.v1   reply    : request_id, member_id, since, until, submitted_at,
                        sha256, body
"""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from datetime import date, datetime, timezone

REQUEST_SCHEMA = "team-rq.v1"
REPLY_SCHEMA = "team-rp.v1"
APPROVAL_SCHEMA = "team-approval.v1"
APPROVAL_REQUEST_SCHEMA = "team-approval-request.v1"

_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")


class EnvelopeError(ValueError):
    """Malformed envelope or contract violation."""


def parse_date(value: object, field: str) -> date:
    if not isinstance(value, str) or not _DATE_RE.match(value):
        raise EnvelopeError(f"{field}: expected YYYY-MM-DD, got {value!r}")
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise EnvelopeError(f"{field}: invalid calendar date {value!r}") from exc


def parse_datetime(value: object, field: str) -> datetime:
    if not isinstance(value, str) or not value:
        raise EnvelopeError(f"{field}: expected an ISO-8601 timestamp")
    text = value[:-1] + "+00:00" if value.endswith("Z") else value
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError as exc:
        raise EnvelopeError(f"{field}: invalid ISO-8601 timestamp {value!r}") from exc
    if parsed.tzinfo is None:
        raise EnvelopeError(f"{field}: timestamp must carry an explicit UTC offset")
    return parsed.astimezone(timezone.utc)


def sha256_text(body: str) -> str:
    """SHA-256 over the UTF-8 bytes of the submission body."""
    return hashlib.sha256(body.encode("utf-8")).hexdigest()


def validate_sha256(value: object, field: str) -> str:
    if not isinstance(value, str) or not _SHA256_RE.match(value):
        raise EnvelopeError(f"{field}: expected 64 lowercase hex characters")
    return value


@dataclass(frozen=True)
class DateRange:
    """Closed date interval; both ends are explicit, never inferred."""

    since: date
    until: date

    def __post_init__(self) -> None:
        if self.since > self.until:
            raise EnvelopeError(
                f"date range is inverted: since={self.since} until={self.until}"
            )

    def covers(self, requested: "DateRange") -> bool:
        """True when this range fully covers ``requested`` (strict matching)."""
        return self.since <= requested.since and self.until >= requested.until

    def to_dict(self) -> dict[str, str]:
        return {"since": self.since.isoformat(), "until": self.until.isoformat()}


def week_key(until: date) -> str:
    """ISO week key (e.g. ``2026-W50``) derived from the range end."""
    iso = until.isocalendar()
    return f"{iso.year}-W{iso.week:02d}"


@dataclass(frozen=True)
class Request:
    request_id: str
    member_id: str
    range: DateRange
    issued_at: datetime

    def __post_init__(self) -> None:
        if not self.request_id:
            raise EnvelopeError("request_id must not be empty")
        if not self.member_id:
            raise EnvelopeError("member_id must not be empty")

    def to_dict(self) -> dict[str, object]:
        return {
            "schema": REQUEST_SCHEMA,
            "request_id": self.request_id,
            "member_id": self.member_id,
            **self.range.to_dict(),
            "issued_at": self.issued_at.isoformat(),
        }

    @classmethod
    def from_dict(cls, data: dict) -> "Request":
        if not isinstance(data, dict):
            raise EnvelopeError("request must be a JSON object")
        if data.get("schema") != REQUEST_SCHEMA:
            raise EnvelopeError(f"request schema must be {REQUEST_SCHEMA}")
        return cls(
            request_id=str(data.get("request_id") or ""),
            member_id=str(data.get("member_id") or ""),
            range=DateRange(
                since=parse_date(data.get("since"), "request.since"),
                until=parse_date(data.get("until"), "request.until"),
            ),
            issued_at=parse_datetime(data.get("issued_at"), "request.issued_at"),
        )


@dataclass(frozen=True)
class Reply:
    request_id: str
    member_id: str
    range: DateRange
    submitted_at: datetime
    declared_sha256: str
    body: str

    def __post_init__(self) -> None:
        if not self.request_id:
            raise EnvelopeError("reply.request_id must not be empty")
        if not self.member_id:
            raise EnvelopeError("reply.member_id must not be empty")
        validate_sha256(self.declared_sha256, "reply.sha256")

    @property
    def computed_sha256(self) -> str:
        return sha256_text(self.body)

    @property
    def hash_matches(self) -> bool:
        return self.computed_sha256 == self.declared_sha256

    def to_dict(self) -> dict[str, object]:
        return {
            "schema": REPLY_SCHEMA,
            "request_id": self.request_id,
            "member_id": self.member_id,
            **self.range.to_dict(),
            "submitted_at": self.submitted_at.isoformat(),
            "sha256": self.declared_sha256,
            "body": self.body,
        }

    @classmethod
    def from_dict(cls, data: dict) -> "Reply":
        if not isinstance(data, dict):
            raise EnvelopeError("reply must be a JSON object")
        if data.get("schema") != REPLY_SCHEMA:
            raise EnvelopeError(f"reply schema must be {REPLY_SCHEMA}")
        body = data.get("body")
        if not isinstance(body, str) or not body.strip():
            raise EnvelopeError("reply.body must be a non-empty string")
        return cls(
            request_id=str(data.get("request_id") or ""),
            member_id=str(data.get("member_id") or ""),
            range=DateRange(
                since=parse_date(data.get("since"), "reply.since"),
                until=parse_date(data.get("until"), "reply.until"),
            ),
            submitted_at=parse_datetime(data.get("submitted_at"), "reply.submitted_at"),
            declared_sha256=validate_sha256(data.get("sha256"), "reply.sha256"),
            body=body,
        )
