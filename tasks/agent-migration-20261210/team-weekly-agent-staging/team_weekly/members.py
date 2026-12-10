"""Private member metadata loading.

Member metadata lives in the private NFS archive ``members.json`` and is never
copied into the implementation or a public repository.  Only the member *id*
is used to build requests and to locate the legacy fallback tree; the display
name/role are passed through untouched to the summary backend boundary.

Accepted shapes::

    {"m01": {"name": "...", "role": "..."}, ...}
    [{"id": "m01", "name": "...", "role": "..."}, ...]
"""

from __future__ import annotations

import json
import pathlib
from dataclasses import dataclass


class MemberConfigError(ValueError):
    """Raised when the private member file is missing or malformed."""


@dataclass(frozen=True)
class Member:
    member_id: str
    name: str = ""
    role: str = ""

    def to_public_dict(self) -> dict[str, str]:
        """Metadata for request/log output (id only; never body content)."""
        return {"member_id": self.member_id}


def _member(member_id: object, payload: object) -> Member:
    if not isinstance(member_id, str) or not member_id.strip():
        raise MemberConfigError(f"invalid member id: {member_id!r}")
    if "/" in member_id or member_id in {".", ".."}:
        raise MemberConfigError(f"member id must be a single path segment: {member_id!r}")
    if payload is None:
        payload = {}
    if not isinstance(payload, dict):
        raise MemberConfigError(f"member {member_id!r} metadata must be an object")
    name = payload.get("name") or ""
    role = payload.get("role") or ""
    if not isinstance(name, str) or not isinstance(role, str):
        raise MemberConfigError(f"member {member_id!r} name/role must be strings")
    return Member(member_id=member_id, name=name, role=role)


def load_members(path: str | pathlib.Path) -> dict[str, Member]:
    """Load the private ``members.json``.  Ids are ordered as configured."""
    file_path = pathlib.Path(path)
    try:
        data = json.loads(file_path.read_text(encoding="utf-8"))
    except FileNotFoundError as exc:
        raise MemberConfigError(f"member file not found: {file_path}") from exc
    except json.JSONDecodeError as exc:
        raise MemberConfigError(f"member file is not valid JSON: {file_path}") from exc

    members: dict[str, Member] = {}
    if isinstance(data, dict):
        for member_id, payload in data.items():
            member = _member(member_id, payload)
            members[member.member_id] = member
    elif isinstance(data, list):
        for entry in data:
            if not isinstance(entry, dict):
                raise MemberConfigError("member list entries must be objects")
            member = _member(entry.get("id"), entry)
            members[member.member_id] = member
    else:
        raise MemberConfigError("members.json must be an object or a list")

    if not members:
        raise MemberConfigError("members.json configures no members")
    return members
