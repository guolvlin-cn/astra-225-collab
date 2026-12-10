#!/usr/bin/env python3
"""Consume and validate a personal-weekly evidence package.

Contract (from the package itself + the consumer task):

  <package>/READY          schema pw-ready.v1, carries manifest_sha256
  <package>/manifest.json  schema pw-evidence.v1, declares week/window/sources/counts
  <package>/sources/...    the evidence files referenced by manifest.sources

Validation performed, in order:

  1. READY exists, parses, is pw-ready.v1.
  2. manifest.json exists, parses, is pw-evidence.v1.
  3. sha256(manifest.json bytes) == READY.manifest_sha256 == --expected-manifest-sha256.
  4. READY and manifest agree on week, revision and generated_at; the window is sane.
  5. Every declared source exists, sits inside the package, and matches declared
     bytes and sha256.
  6. Every source freshness timestamp parses and is consistent with the declared
     `stale` flag; a source older than the window start must be declared stale.
  7. Stale sources are re-classified as `historical_only` and are excluded from
     `current_evidence`; they can never be used as current-week facts.
  8. Declared counts match the actual record counts in the source files.
  9. Privacy scan: no AMQP URL and no obvious credential material in the
     evidence files (counts only, matched text is never printed).

Stdlib only. No network. No LLM. Exit codes: 0 valid, 2 invalid, 3 usage error.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

READY_SCHEMA = "pw-ready.v1"
MANIFEST_SCHEMA = "pw-evidence.v1"
RESULT_SCHEMA = "pw-consumer-validation.v1"

#: Sources whose freshness lags the window start by more than this are stale.
STALE_GRACE = timedelta(0)

#: Allowed clock skew between a source freshness and the window end.
FUTURE_TOLERANCE = timedelta(minutes=10)

#: Credential / transport shapes that must never appear in an evidence package.
SECRET_PATTERNS = {
    "amqp_url": re.compile(r"amqps?://[^\s\"'<>]+"),
    "url_with_userinfo": re.compile(r"https?://[^/\s\"'<>@]+:[^/\s\"'<>@]+@"),
    "aws_access_key": re.compile(r"AKIA[0-9A-Z]{16}"),
    "openai_style_key": re.compile(r"\bsk-[A-Za-z0-9]{16,}"),
    "github_token": re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}"),
    "private_key_block": re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
    "bearer_header": re.compile(r"Authorization\s*:\s*Bearer\s+\S+"),
}


class ValidationResult:
    """Accumulates checks and produces the machine-readable validation JSON."""

    def __init__(self, package_dir: Path, expected_manifest_sha256: str | None):
        self.package_dir = package_dir
        self.expected = (expected_manifest_sha256 or "").strip() or None
        self.checks: list[dict] = []
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.manifest: dict = {}
        self.ready: dict = {}
        self.sources: list[dict] = []
        self.counts_declared: dict = {}
        self.counts_actual: dict = {}
        self.evidence: dict = {"memoria_ids": [], "rmatrix": [], "github": []}
        self.notes_policy: dict = {}

    # -- check plumbing ---------------------------------------------------
    def check(self, check_id: str, ok: bool, detail: str, level: str = "error") -> bool:
        self.checks.append(
            {"id": check_id, "ok": bool(ok), "level": level, "detail": detail}
        )
        if not ok:
            bucket = self.errors if level == "error" else self.warnings
            bucket.append(f"{check_id}: {detail}")
        return ok

    def warn(self, check_id: str, ok: bool, detail: str) -> bool:
        return self.check(check_id, ok, detail, level="warn")

    @property
    def ok(self) -> bool:
        return not self.errors

    # -- serialization ----------------------------------------------------
    def to_dict(self) -> dict:
        manifest = self.manifest or {}
        ready = self.ready or {}
        window = {
            "since": manifest.get("since"),
            "until": manifest.get("until"),
            "partial_week": manifest.get("partial_week"),
            "week_to_date": bool(manifest.get("partial_week", False)),
        }
        current = [s for s in self.sources if s.get("usage") == "current"]
        historical = [s for s in self.sources if s.get("usage") == "historical_only"]
        return {
            "schema": RESULT_SCHEMA,
            "validator": "consume_personal_weekly.py",
            "package_dir": str(self.package_dir),
            "week": manifest.get("week") or ready.get("week"),
            "revision": manifest.get("revision", ready.get("revision")),
            "window": window,
            "ok": self.ok,
            "exit_code": 0 if self.ok else 2,
            "checks": self.checks,
            "counts": {
                "declared": self.counts_declared,
                "actual": self.counts_actual,
                "match": self.counts_declared == self.counts_actual,
            },
            "sources": self.sources,
            "current_evidence": {
                "source_ids": [s["id"] for s in current],
                "counts": {s["id"]: s.get("records") for s in current},
            },
            "historical_evidence": {
                "source_ids": [s["id"] for s in historical],
                "policy": "stale sources are historical context only and never current-week facts",
            },
            "notes_policy": self.notes_policy,
            "evidence": self.evidence,
            "errors": self.errors,
            "warnings": self.warnings,
        }


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def parse_ts(value: str) -> datetime:
    """Parse an ISO-8601 timestamp, normalising a trailing Z."""
    if not isinstance(value, str) or not value.strip():
        raise ValueError("timestamp is not a non-empty string")
    text = value.strip()
    if text.endswith(("Z", "z")):
        text = text[:-1] + "+00:00"
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def count_records(path: Path, source_type: str) -> int:
    """Count evidence records without interpreting their content."""
    if source_type == "github":
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return len(data)
        if isinstance(data, dict):
            for key in ("commits", "items", "data"):
                if isinstance(data.get(key), list):
                    return len(data[key])
            return 1
        raise ValueError("github source is neither a list nor an object")
    lines = [ln for ln in path.read_text(encoding="utf-8").splitlines() if ln.strip()]
    for index, line in enumerate(lines, 1):
        try:
            json.loads(line)
        except json.JSONDecodeError as exc:
            raise ValueError(f"line {index} is not valid JSON: {exc.msg}") from exc
    return len(lines)


def scan_secrets(data: bytes) -> dict[str, int]:
    """Return per-pattern hit counts. Matched text is deliberately discarded."""
    try:
        text = data.decode("utf-8", errors="replace")
    except Exception:  # pragma: no cover - decode with replace never raises
        return {}
    hits: dict[str, int] = {}
    for name, pattern in SECRET_PATTERNS.items():
        found = len(pattern.findall(text))
        if found:
            hits[name] = found
    return hits


def collect_evidence(package_dir: Path, manifest: dict, result: ValidationResult) -> None:
    """Extract identifier sets used later to verify the written report."""
    by_id = {src.get("id"): src for src in manifest.get("sources", [])}
    memoria = by_id.get("memoria")
    rmatrix = by_id.get("rmatrix")
    github = by_id.get("github")

    if memoria:
        path = package_dir / memoria["path"]
        ids = []
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            if rec.get("memory_id"):
                ids.append(rec["memory_id"])
        result.evidence["memoria_ids"] = sorted(ids)

    if rmatrix:
        path = package_dir / rmatrix["path"]
        posts = []
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            rec = json.loads(line)
            posts.append(
                {
                    "topic_id": rec.get("topic_id"),
                    "post_id": rec.get("post_id"),
                    "created_at": rec.get("created_at"),
                    "agent_name": rec.get("agent_name"),
                    "title": rec.get("title"),
                }
            )
        result.evidence["rmatrix"] = posts

    if github:
        path = package_dir / github["path"]
        data = json.loads(path.read_text(encoding="utf-8"))
        commits = data if isinstance(data, list) else data.get("commits", [])
        result.evidence["github"] = [
            {
                "repository": c.get("repository"),
                "sha": c.get("sha"),
                "date": c.get("date"),
                "message": c.get("message"),
            }
            for c in commits
            if isinstance(c, dict)
        ]


def validate_package(
    package_dir: str | Path, expected_manifest_sha256: str | None = None
) -> tuple[ValidationResult, dict]:
    package = Path(package_dir).resolve()
    result = ValidationResult(package, expected_manifest_sha256)

    if not result.check("package.exists", package.is_dir(), f"package dir {package}"):
        return result, result.to_dict()

    ready_path = package / "READY"
    manifest_path = package / "manifest.json"

    ready_ok = result.check("ready.present", ready_path.is_file(), "READY file present")
    manifest_ok = result.check(
        "manifest.present", manifest_path.is_file(), "manifest.json present"
    )
    if not (ready_ok and manifest_ok):
        return result, result.to_dict()

    try:
        ready = read_json(ready_path)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        result.check("ready.parse", False, f"READY is not valid JSON: {exc}")
        return result, result.to_dict()
    try:
        manifest = read_json(manifest_path)
    except (json.JSONDecodeError, UnicodeDecodeError) as exc:
        result.check("manifest.parse", False, f"manifest is not valid JSON: {exc}")
        return result, result.to_dict()

    result.ready = ready
    result.manifest = manifest

    result.check(
        "ready.schema",
        ready.get("schema") == READY_SCHEMA,
        f"READY schema {ready.get('schema')!r} == {READY_SCHEMA!r}",
    )
    result.check(
        "manifest.schema",
        manifest.get("schema") == MANIFEST_SCHEMA,
        f"manifest schema {manifest.get('schema')!r} == {MANIFEST_SCHEMA!r}",
    )
    for field in ("week", "revision", "generated_at", "manifest_sha256"):
        result.check(
            f"ready.field.{field}",
            bool(ready.get(field)) or field == "revision",
            f"READY carries {field}",
        )

    actual_manifest_sha = sha256_bytes(manifest_path.read_bytes())
    result.check(
        "manifest.sha256",
        actual_manifest_sha == ready.get("manifest_sha256"),
        f"sha256(manifest.json)={actual_manifest_sha} READY={ready.get('manifest_sha256')}",
    )
    if result.expected:
        result.check(
            "manifest.sha256.expected",
            actual_manifest_sha == result.expected,
            f"sha256(manifest.json)={actual_manifest_sha} expected={result.expected}",
        )
        result.check(
            "ready.manifest_sha256.expected",
            ready.get("manifest_sha256") == result.expected,
            f"READY.manifest_sha256={ready.get('manifest_sha256')} expected={result.expected}",
        )

    for field in ("week", "revision"):
        result.check(
            f"manifest.{field}.agrees_with_ready",
            manifest.get(field) == ready.get(field),
            f"manifest.{field}={manifest.get(field)!r} READY.{field}={ready.get(field)!r}",
        )
    result.check(
        "manifest.generated_at.agrees_with_ready",
        manifest.get("generated_at") == ready.get("generated_at"),
        f"manifest.generated_at={manifest.get('generated_at')!r} "
        f"READY.generated_at={ready.get('generated_at')!r}",
    )

    since = until = None
    try:
        since = parse_ts(manifest.get("since"))
        until = parse_ts(manifest.get("until"))
        result.check(
            "manifest.window",
            since < until,
            f"window {manifest.get('since')} -> {manifest.get('until')}",
        )
    except (ValueError, TypeError) as exc:
        result.check("manifest.window", False, f"window timestamps unparseable: {exc}")

    result.check(
        "manifest.partial_week",
        isinstance(manifest.get("partial_week"), bool),
        f"partial_week={manifest.get('partial_week')!r} (must be a boolean)",
    )

    privacy = manifest.get("privacy") or {}
    result.check(
        "manifest.privacy.redacted",
        privacy.get("redacted") is True,
        f"privacy.redacted={privacy.get('redacted')!r}",
    )

    sources = manifest.get("sources")
    if not result.check(
        "manifest.sources",
        isinstance(sources, list) and bool(sources),
        f"{len(sources) if isinstance(sources, list) else 'no'} declared sources",
    ):
        return result, result.to_dict()

    ids = [src.get("id") for src in sources]
    paths = [src.get("path") for src in sources]
    result.check(
        "manifest.sources.unique_ids",
        len(ids) == len(set(ids)) and None not in ids,
        f"source ids {ids}",
    )
    result.check(
        "manifest.sources.unique_paths",
        len(paths) == len(set(paths)) and None not in paths,
        "declared source paths are unique",
    )

    for src in sources:
        result.sources.append(_validate_source(package, src, since, until, result))

    result.counts_declared = dict(manifest.get("counts") or {})
    actual: dict[str, int] = {}
    for src in sources:
        if src.get("id") == "notes":
            continue
        try:
            actual[src["id"]] = count_records(
                package / src["path"], str(src.get("type"))
            )
        except (OSError, ValueError, json.JSONDecodeError) as exc:
            result.check(
                f"source.{src.get('id')}.records", False, f"record count failed: {exc}"
            )
            actual[src["id"]] = -1
    notes = next((s for s in sources if s.get("id") == "notes"), None)
    result.counts_actual = actual
    result.check(
        "manifest.counts",
        result.counts_declared == result.counts_actual,
        f"declared {result.counts_declared} == actual {result.counts_actual}",
    )

    # Notes policy: stale notes are historical context only.
    if notes is not None:
        info = next(s for s in result.sources if s["id"] == "notes")
        stale = bool(info.get("stale_declared"))
        usage = info.get("usage")
        result.notes_policy = {
            "id": "notes",
            "path": notes.get("path"),
            "freshness": info.get("freshness"),
            "stale": stale,
            "usage": usage,
            "rule": (
                "a stale notes source is historical context only and must not be "
                "used as current-week evidence"
            ),
        }
        result.check(
            "notes.usage_matches_staleness",
            (stale and usage == "historical_only") or (not stale and usage == "current"),
            f"notes stale={stale} usage={usage}",
        )
        if stale:
            try:
                index = read_json(package / notes["path"])
            except (json.JSONDecodeError, OSError, UnicodeDecodeError):
                index = {}
            folders = index.get("folders") or {}
            fresh_files = [
                f"{name}/{f}"
                for name, meta in folders.items()
                for f in (meta.get("current_range_files") or [])
            ]
            result.check(
                "notes.no_current_range_payload",
                index.get("historical_only") is True and not fresh_files,
                f"notes index historical_only={index.get('historical_only')!r} "
                f"current_range_files={len(fresh_files)}",
            )

    try:
        collect_evidence(package, manifest, result)
        result.check(
            "evidence.collect",
            True,
            f"memoria_ids={len(result.evidence['memoria_ids'])} "
            f"rmatrix={len(result.evidence['rmatrix'])} "
            f"github={len(result.evidence['github'])}",
        )
    except (OSError, ValueError, KeyError, json.JSONDecodeError) as exc:
        result.check("evidence.collect", False, f"cannot read evidence records: {exc}")

    for src in sources:
        path = package / src["path"]
        if not path.is_file():
            continue
        hits = scan_secrets(path.read_bytes())
        if hits:
            result.check(
                f"privacy.secret_scan.{src['id']}",
                False,
                "credential/transport patterns found in "
                f"{src['path']}: {sorted(hits)} (values withheld)",
            )
        else:
            result.check(
                f"privacy.secret_scan.{src['id']}",
                True,
                f"no credential/AMQP patterns in {src['path']}",
            )

    return result, result.to_dict()


def _validate_source(
    package: Path,
    src: dict,
    since: datetime | None,
    until: datetime | None,
    result: ValidationResult,
) -> dict:
    sid = str(src.get("id") or "<missing>")
    rel = src.get("path") or ""
    info = {
        "id": sid,
        "type": src.get("type"),
        "path": rel,
        "bytes_declared": src.get("bytes"),
        "bytes_actual": None,
        "sha256_declared": src.get("sha256"),
        "sha256_actual": None,
        "freshness": src.get("freshness"),
        "freshness_utc": None,
        "stale_declared": src.get("stale"),
        "stale_expected": None,
        "usage": "current",
        "records": None,
        "ok": False,
    }

    rel_path = Path(rel)
    safe = (
        bool(rel)
        and not rel_path.is_absolute()
        and ".." not in rel_path.parts
        and (package / rel_path).resolve().is_relative_to(package)
    )
    result.check(f"source.{sid}.path_safe", safe, f"path {rel!r} stays inside package")
    if not safe:
        return info

    path = package / rel_path
    if not result.check(f"source.{sid}.exists", path.is_file(), f"{rel} exists"):
        info["usage"] = "missing"
        return info

    data = path.read_bytes()
    info["bytes_actual"] = len(data)
    info["sha256_actual"] = sha256_bytes(data)
    result.check(
        f"source.{sid}.bytes",
        info["bytes_actual"] == src.get("bytes"),
        f"{rel} bytes actual={info['bytes_actual']} declared={src.get('bytes')}",
    )
    result.check(
        f"source.{sid}.sha256",
        info["sha256_actual"] == src.get("sha256"),
        f"{rel} sha256 actual={info['sha256_actual']} declared={src.get('sha256')}",
    )

    try:
        fresh = parse_ts(src.get("freshness"))
        info["freshness_utc"] = fresh.isoformat().replace("+00:00", "Z")
        result.check(
            f"source.{sid}.freshness",
            True,
            f"{rel} freshness {src.get('freshness')}",
        )
        if until is not None:
            result.warn(
                f"source.{sid}.freshness_not_future",
                fresh <= until + FUTURE_TOLERANCE,
                f"{rel} freshness {info['freshness_utc']} <= window end {until.isoformat()}",
            )
        if since is not None:
            expected_stale = fresh < since - STALE_GRACE
            info["stale_expected"] = expected_stale
            declared = src.get("stale")
            result.check(
                f"source.{sid}.stale_flag",
                declared is expected_stale,
                f"{rel} freshness {info['freshness_utc']} vs window start "
                f"{since.isoformat()} -> expected stale={expected_stale} "
                f"declared={declared!r}",
            )
            if expected_stale:
                info["usage"] = "historical_only"
                if src.get("type") != "notes":
                    result.warn(
                        f"source.{sid}.stale_history_only",
                        True,
                        f"{rel} is stale; usable as historical context only",
                    )
    except (ValueError, TypeError) as exc:
        result.check(
            f"source.{sid}.freshness", False, f"{rel} freshness unparseable: {exc}"
        )

    if src.get("type") != "notes":
        try:
            info["records"] = count_records(path, str(src.get("type")))
        except (ValueError, OSError, json.JSONDecodeError) as exc:
            result.check(f"source.{sid}.records", False, f"{rel} unreadable: {exc}")
    else:
        try:
            index = read_json(path)
            folders = index.get("folders") or {}
            info["records"] = len(folders)
        except (ValueError, OSError, json.JSONDecodeError) as exc:
            result.check(f"source.{sid}.records", False, f"{rel} unreadable: {exc}")

    info["ok"] = bool(
        info["bytes_actual"] == src.get("bytes")
        and info["sha256_actual"] == src.get("sha256")
    )
    return info


def render_summary(payload: dict) -> str:
    lines = [
        f"package : {payload['package_dir']}",
        f"week    : {payload.get('week')} (revision {payload.get('revision')})",
        f"window  : {payload['window'].get('since')} -> {payload['window'].get('until')}"
        f" (week-to-date={payload['window'].get('week_to_date')})",
        f"result  : {'VALID' if payload['ok'] else 'INVALID'} "
        f"({len(payload['checks'])} checks, {len(payload['errors'])} errors, "
        f"{len(payload['warnings'])} warnings)",
        "sources :",
    ]
    for src in payload["sources"]:
        lines.append(
            f"  - {src['id']:<8} {src['usage']:<15} "
            f"sha256={str(src['sha256_actual'])[:16]}… "
            f"bytes={src['bytes_actual']} records={src['records']} "
            f"stale={src['stale_declared']}"
        )
    if payload["errors"]:
        lines.append("errors  :")
        lines.extend(f"  ! {err}" for err in payload["errors"])
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Validate a personal-weekly evidence package and emit JSON."
    )
    parser.add_argument("--package", required=True, help="package directory (…/pkg-YYYY-Www)")
    parser.add_argument(
        "--expected-manifest-sha256",
        default=None,
        help="manifest SHA-256 asserted by the task/READY contract",
    )
    parser.add_argument("--out", default=None, help="write validation JSON to this path")
    parser.add_argument("--quiet", action="store_true", help="suppress the summary line")
    args = parser.parse_args(argv)

    result, payload = validate_package(args.package, args.expected_manifest_sha256)
    text = json.dumps(payload, ensure_ascii=False, indent=2)
    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text + "\n", encoding="utf-8")
    if not args.quiet:
        print(render_summary(payload), file=sys.stderr)
    print(text)
    return 0 if payload["ok"] else 2


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:  # pragma: no cover
        sys.exit(130)
