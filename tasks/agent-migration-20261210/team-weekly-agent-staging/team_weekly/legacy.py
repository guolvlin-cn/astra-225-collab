"""Legacy NFS fallback: historical context only, always labelled stale.

The legacy tree mirrors the old Mac layout::

    <legacy_root>/reports/<member_id>/<name-with-YYYY-MM-DD>.md

Rules enforced here:

* legacy data is consulted *last*, only for members without a valid live reply;
* every legacy reference is labelled ``legacy_nfs(stale)``;
* legacy data is marked ``historical_only`` and can never make a member ``ok``.
"""

from __future__ import annotations

import pathlib
import re
from dataclasses import dataclass
from datetime import date

LEGACY_SOURCE_LABEL = "legacy_nfs(stale)"
_FILE_DATE_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})")


@dataclass(frozen=True)
class LegacyReport:
    member_id: str
    file_name: str
    report_date: date

    def relative_path(self) -> str:
        return f"reports/{self.member_id}/{self.file_name}"


def _parse_file_date(name: str) -> date | None:
    match = _FILE_DATE_RE.search(name)
    if not match:
        return None
    try:
        return date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
    except ValueError:
        return None


def find_legacy_report(
    legacy_root: str | pathlib.Path | None,
    member_id: str,
    until: date,
) -> LegacyReport | None:
    """Return the newest legacy report at or before ``until``, or ``None``."""
    if legacy_root is None:
        return None
    member_dir = pathlib.Path(legacy_root) / "reports" / member_id
    if not member_dir.is_dir():
        return None

    candidates: list[LegacyReport] = []
    for path in member_dir.glob("*.md"):
        report_date = _parse_file_date(path.name)
        if report_date is None or report_date > until:
            continue
        candidates.append(
            LegacyReport(member_id=member_id, file_name=path.name, report_date=report_date)
        )
    if not candidates:
        return None
    return max(candidates, key=lambda report: (report.report_date, report.file_name))


def legacy_context(
    legacy_root: str | pathlib.Path | None,
    member_id: str,
    until: date,
) -> dict[str, object] | None:
    """Build the stale-labelled fallback descriptor for one member."""
    report = find_legacy_report(legacy_root, member_id, until)
    if report is None:
        return None
    return {
        "source": LEGACY_SOURCE_LABEL,
        "historical_only": True,
        "stale": True,
        "latest_report": report.relative_path(),
        "latest_date": report.report_date.isoformat(),
        "age_days": (until - report.report_date).days,
        "grants_ok_status": False,
    }
