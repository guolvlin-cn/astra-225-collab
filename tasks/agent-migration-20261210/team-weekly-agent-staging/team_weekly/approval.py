"""Partial-summary approval gate.

Rules:

* a collection with any blocking member (missing / late / hash_mismatch) is
  ``AWAITING_APPROVAL`` and publication is blocked;
* approval must be an explicit, externally supplied token; there is no implicit
  or self-approved bypass;
* the token must name a different approver, the exact pending request id, the
  exact excluded-member set, ``scope=partial`` and a future expiry.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

from .collector import CollectionResult
from .envelope import (
    APPROVAL_REQUEST_SCHEMA,
    APPROVAL_SCHEMA,
    EnvelopeError,
    parse_datetime,
)

DEFAULT_AGENT_ID = "team-weekly-agent"
DEFAULT_APPROVAL_TTL = timedelta(hours=72)

# Identities that may not approve their own output.
SELF_APPROVAL_IDENTITIES = frozenset(
    {"team-weekly-agent", "collector", "agent", "system", "astra-225"}
)

STATE_READY_FULL = "READY_FULL"
STATE_AWAITING_APPROVAL = "AWAITING_APPROVAL"
STATE_READY_PARTIAL_APPROVED = "READY_PARTIAL_APPROVED"

DELIVERY_BLOCK = {
    "enabled": False,
    "reason": "staging: external delivery (Feishu etc.) is not implemented",
}


def approval_request_id(collection: CollectionResult) -> str:
    return (
        f"appr-{collection.week}-{collection.range.since.isoformat()}"
        f"-{collection.range.until.isoformat()}"
    )


def build_approval_request(
    collection: CollectionResult,
    *,
    now: datetime | None = None,
    ttl: timedelta = DEFAULT_APPROVAL_TTL,
) -> dict[str, object]:
    """Descriptor of the approval that a human must grant for a partial set."""
    created = now or datetime.now(timezone.utc)
    return {
        "schema": APPROVAL_REQUEST_SCHEMA,
        "request_id": approval_request_id(collection),
        "state": STATE_AWAITING_APPROVAL,
        "scope": "partial",
        "week": collection.week,
        "since": collection.range.since.isoformat(),
        "until": collection.range.until.isoformat(),
        "excluded_members": collection.blocking_members,
        "missing_members": collection.missing_members,
        "status_table": collection.status_table,
        "duplicate_counts": collection.duplicate_counts,
        "created_at": created.isoformat(),
        "expires_at": (created + ttl).isoformat(),
        "agent_id": DEFAULT_AGENT_ID,
    }


@dataclass
class ApprovalDecision:
    allowed: bool
    errors: list[str] = field(default_factory=list)
    record: dict[str, object] | None = None


def _require(token: dict, key: str, errors: list[str]) -> object:
    value = token.get(key)
    if value in (None, "", []):
        errors.append(f"missing_field:{key}")
    return value


def validate_approval(
    collection: CollectionResult,
    token: dict,
    *,
    agent_id: str = DEFAULT_AGENT_ID,
    now: datetime | None = None,
) -> ApprovalDecision:
    """Validate an explicit approval token for a partial publication."""
    errors: list[str] = []
    if not isinstance(token, dict):
        return ApprovalDecision(False, ["invalid_token:not_an_object"], None)

    if token.get("schema") not in (None, APPROVAL_SCHEMA):
        errors.append("bad_schema")
    if token.get("decision") != "approve":
        errors.append("decision_not_approve")

    approved_by = _require(token, "approved_by", errors)
    request_id = _require(token, "request_id", errors)
    scope = _require(token, "scope", errors)
    excluded = _require(token, "excluded_members", errors)
    expires_at_raw = _require(token, "expires_at", errors)

    if scope not in (None, "", []) and scope != "partial":
        errors.append("scope_mismatch:expected_partial")

    if isinstance(approved_by, str):
        if approved_by.strip().lower() == agent_id.strip().lower():
            errors.append("self_approval_forbidden")
        elif approved_by.strip().lower() in SELF_APPROVAL_IDENTITIES:
            errors.append("self_approval_forbidden")

    expected_request = approval_request_id(collection)
    if isinstance(request_id, str) and request_id != expected_request:
        errors.append("request_id_mismatch")

    if isinstance(excluded, list):
        expected = set(collection.blocking_members)
        if set(excluded) != expected:
            errors.append("excluded_members_mismatch")
    elif excluded not in (None, "", []):
        errors.append("excluded_members_not_a_list")

    expires_at = None
    if isinstance(expires_at_raw, str):
        try:
            expires_at = parse_datetime(expires_at_raw, "approval.expires_at")
        except EnvelopeError:
            errors.append("invalid_expires_at")

    current = now or datetime.now(timezone.utc)
    if expires_at is not None and current > expires_at:
        errors.append("expired")

    if errors:
        return ApprovalDecision(False, errors, None)

    record = {
        "schema": APPROVAL_SCHEMA,
        "approved_by": approved_by,
        "scope": "partial",
        "excluded_members": list(excluded),
        "request_id": request_id,
        "approved_at": (
            token.get("approved_at") or current.isoformat()
        ),
        "expires_at": expires_at_raw,
    }
    if collection.duplicate_counts:
        record["duplicate_counts"] = collection.duplicate_counts
    return ApprovalDecision(True, [], record)


def publication_decision(
    collection: CollectionResult,
    *,
    token: dict | None = None,
    agent_id: str = DEFAULT_AGENT_ID,
    now: datetime | None = None,
) -> dict[str, object]:
    """Decide whether the collected set may be published (never delivered)."""
    base = {
        "schema": "team-publication-decision.v1",
        "week": collection.week,
        "since": collection.range.since.isoformat(),
        "until": collection.range.until.isoformat(),
        "status_table": collection.status_table,
        "missing_members": collection.missing_members,
        "duplicate_counts": collection.duplicate_counts,
        "delivery": dict(DELIVERY_BLOCK),
    }

    if collection.all_ok:
        base.update(
            {
                "state": STATE_READY_FULL,
                "publication_allowed": True,
                "approval_required": False,
                "approval": None,
            }
        )
        if token is not None:
            base["approval"] = {
                "ignored": True,
                "reason": "no blockers; approval not required",
            }
        return base

    request = build_approval_request(collection, now=now)
    base.update(
        {
            "approval_required": True,
            "approval_request": request,
            "excluded_members": collection.blocking_members,
        }
    )

    if token is None:
        base.update(
            {
                "state": STATE_AWAITING_APPROVAL,
                "publication_allowed": False,
                "approval": None,
            }
        )
        return base

    decision = validate_approval(collection, token, agent_id=agent_id, now=now)
    if decision.allowed:
        base.update(
            {
                "state": STATE_READY_PARTIAL_APPROVED,
                "publication_allowed": True,
                "approval": decision.record,
                "approval_errors": [],
            }
        )
        return base

    base.update(
        {
            "state": STATE_AWAITING_APPROVAL,
            "publication_allowed": False,
            "approval": None,
            "approval_errors": decision.errors,
        }
    )
    return base
