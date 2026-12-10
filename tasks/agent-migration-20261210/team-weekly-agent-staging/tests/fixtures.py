"""Deterministic synthetic fixtures for the collector and gate tests.

All member identities and report bodies here are synthetic.  No private member
names, no real report content and no archive files are referenced.
"""

from __future__ import annotations

import json
import pathlib
from datetime import date, datetime, timezone

from team_weekly.collector import build_request_id
from team_weekly.envelope import DateRange, Reply, Request, sha256_text
from team_weekly.members import Member, load_members

# Friday-to-Friday style week used by every scenario (explicit, never inferred).
SINCE = date(2026, 12, 7)
UNTIL = date(2026, 12, 11)
RANGE = DateRange(since=SINCE, until=UNTIL)
WEEK = "2026-W50"

SYNTHETIC_MEMBERS: dict[str, Member] = {
    "synthetic-a": Member("synthetic-a", "Synthetic Alpha", "role-alpha"),
    "synthetic-b": Member("synthetic-b", "Synthetic Beta", "role-beta"),
    "synthetic-c": Member("synthetic-c", "Synthetic Gamma", "role-gamma"),
    "synthetic-d": Member("synthetic-d", "Synthetic Delta", "role-delta"),
    "synthetic-e": Member("synthetic-e", "Synthetic Epsilon", "role-epsilon"),
}


def write_members_json(path: pathlib.Path) -> pathlib.Path:
    path.write_text(
        json.dumps(
            {
                mid: {"name": member.name, "role": member.role}
                for mid, member in SYNTHETIC_MEMBERS.items()
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    return path


def requests_for(members: dict[str, Member] = SYNTHETIC_MEMBERS) -> list[Request]:
    issued = datetime(2026, 12, 11, 8, 0, tzinfo=timezone.utc)
    return [
        Request(
            request_id=build_request_id(member.member_id, RANGE),
            member_id=member.member_id,
            range=RANGE,
            issued_at=issued,
        )
        for member in members.values()
    ]


def body(member_id: str, note: str = "synthetic work item") -> str:
    return f"# {member_id} weekly (synthetic)\n\n- {note}\n- no production data\n"


def reply(
    member_id: str,
    content: str,
    *,
    request_id: str | None = None,
    since: date = SINCE,
    until: date = UNTIL,
    submitted_at: str = "2026-12-11T10:00:00+08:00",
    declared_sha: str | None = None,
) -> Reply:
    return Reply(
        request_id=request_id or build_request_id(member_id, RANGE),
        member_id=member_id,
        range=DateRange(since=since, until=until),
        submitted_at=datetime.fromisoformat(submitted_at),
        declared_sha256=declared_sha if declared_sha is not None else sha256_text(content),
        body=content,
    )


def mixed_replies() -> list[Reply]:
    """Five members: ok, missing, late/partial, duplicate, hash mismatch."""
    a = reply("synthetic-a", body("synthetic-a", "valid submission"))
    c = reply(
        "synthetic-c",
        body("synthetic-c", "partial range"),
        since=date(2026, 12, 9),
    )
    d_body = body("synthetic-d", "duplicate submission")
    d_early = reply("synthetic-d", d_body, submitted_at="2026-12-11T10:00:00+08:00")
    d_late = reply("synthetic-d", d_body, submitted_at="2026-12-11T12:00:00+08:00")
    e_body = body("synthetic-e", "hash mismatch")
    e = reply(
        "synthetic-e",
        e_body,
        declared_sha=sha256_text("a different body"),
        submitted_at="2026-12-11T09:30:00+08:00",
    )
    uncorrelated = reply(
        "synthetic-a",
        body("synthetic-a", "uncorrelated"),
        request_id="rq-2026-W50-unknown-000000000000",
        submitted_at="2026-12-11T11:00:00+08:00",
    )
    return [a, c, d_early, d_late, e, uncorrelated]


def complete_replies() -> list[Reply]:
    return [
        reply(mid, body(mid, "complete valid submission"), submitted_at="2026-12-11T10:00:00+08:00")
        for mid in SYNTHETIC_MEMBERS
    ]


def write_legacy_tree(root: pathlib.Path, *, include_in_range: bool = False) -> pathlib.Path:
    """Create a synthetic legacy mirror under ``root``.

    ``include_in_range`` adds a legacy file dated inside the requested week to
    prove that even in-range legacy data cannot promote a member to ``ok``.
    """
    for member_id in SYNTHETIC_MEMBERS:
        member_dir = root / "reports" / member_id
        member_dir.mkdir(parents=True, exist_ok=True)
        (member_dir / f"{member_id}-2026-08-28.md").write_text(
            "synthetic legacy history\n", encoding="utf-8"
        )
    if include_in_range:
        target = root / "reports" / "synthetic-b" / "synthetic-b-2026-12-10.md"
        target.write_text("synthetic in-range legacy file\n", encoding="utf-8")
    return root


def load_fixture_members(path: pathlib.Path) -> dict[str, Member]:
    return load_members(path)
