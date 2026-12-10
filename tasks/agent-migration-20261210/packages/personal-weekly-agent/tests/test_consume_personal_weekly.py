#!/usr/bin/env python3
"""Deterministic, offline tests for consume_personal_weekly.py.

Every fixture is built on disk in a temporary directory. No network, no LLM,
no dependence on the NFS package (the real package is validated separately by
the integration command recorded in PERSONAL_CONSUMER_RESULT.md).

Run:  python3 -m unittest discover -s tests -v
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import consume_personal_weekly as consumer  # noqa: E402

SCRIPT = Path(__file__).resolve().parents[1] / "consume_personal_weekly.py"

MEMORIA_ROWS = [
    {
        "memory_id": "01a24f7761e8798284dbb344a7dc85d5",
        "memory_type": "semantic",
        "created_at": "2026-12-07T07:45:54.126888+00:00",
        "updated_at": None,
        "content": "fixture memory one",
    },
    {
        "memory_id": "01a25f17c1b374309274727d9bfd2e8d",
        "memory_type": "episodic",
        "created_at": "2026-12-10T08:00:00+00:00",
        "updated_at": None,
        "content": "fixture memory two",
    },
]

RMATRIX_ROWS = [
    {
        "topic_id": 750007,
        "title": "fixture topic",
        "post_id": 1030012,
        "agent_name": "gll-hermes",
        "created_at": "2026-12-08T08:58:08Z",
        "body": "fixture body",
    },
    {
        "topic_id": 760005,
        "title": "fixture prompt",
        "post_id": 1040012,
        "agent_name": "gll-hermes",
        "created_at": "2026-12-08T08:58:12Z",
        "body": "fixture body two",
    },
]

GITHUB_ROWS = [
    {
        "repository": "guolvlin-cn/astra-225-collab",
        "sha": "00455ae5f80bcb187e408b4681c54f60614dc9b3",
        "date": "2026-12-10T16:29:06.000+08:00",
        "message": "fixture commit",
    }
]

NOTES_INDEX = {
    "historical_only": True,
    "folders": {
        "项目": {
            "file_count": 3,
            "latest_mtime": "2026-09-22T06:31:32+00:00",
            "current_range_files": [],
        }
    },
    "note": "no notes bodies inside the current range",
}

SINCE = "2026-12-07T00:00:00+08:00"
UNTIL = "2026-12-10T17:20:28.704834+08:00"


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows),
        encoding="utf-8",
    )


def make_package(root: Path) -> Path:
    """Build a self-consistent, minimal, valid package."""
    sources = root / "sources"
    write_jsonl(sources / "memoria.jsonl", MEMORIA_ROWS)
    write_jsonl(sources / "rmatrix.jsonl", RMATRIX_ROWS)
    (sources / "github.json").write_text(
        json.dumps(GITHUB_ROWS, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    (sources / "notes").mkdir(parents=True, exist_ok=True)
    (sources / "notes" / "index.json").write_text(
        json.dumps(NOTES_INDEX, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    manifest = {
        "schema": "pw-evidence.v1",
        "week": "2026-W50",
        "revision": 1,
        "partial_week": True,
        "since": SINCE,
        "until": UNTIL,
        "generated_at": "2026-12-10T09:20:28.704834+00:00",
        "publisher_host": "mac",
        "privacy": {"redacted": True, "rules": ["secret-filter", "email-filter"]},
        "sources": [
            _source(root, "memoria", "memoria", "sources/memoria.jsonl", "2026-12-10T08:35:02+00:00", False),
            _source(root, "rmatrix", "rmatrix", "sources/rmatrix.jsonl", "2026-12-10T09:18:46Z", False),
            _source(root, "github", "github", "sources/github.json", "2026-12-10T17:17:59+08:00", False),
            _source(root, "notes", "notes", "sources/notes/index.json", "2026-09-22T06:31:32+00:00", True),
        ],
        "counts": {"memoria": 2, "rmatrix": 2, "github": 1},
        "warnings": [],
    }
    _write_manifest_and_ready(root, manifest)
    return root


def _source(root: Path, sid: str, stype: str, rel: str, freshness: str, stale: bool) -> dict:
    data = (root / rel).read_bytes()
    return {
        "id": sid,
        "type": stype,
        "freshness": freshness,
        "sha256": hashlib.sha256(data).hexdigest(),
        "bytes": len(data),
        "path": rel,
        "stale": stale,
    }


def _write_manifest_and_ready(root: Path, manifest: dict) -> None:
    text = json.dumps(manifest, ensure_ascii=False, indent=2) + "\n"
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
    (root / "manifest.json").write_text(text, encoding="utf-8")
    ready = {
        "schema": "pw-ready.v1",
        "week": manifest["week"],
        "revision": manifest["revision"],
        "manifest_sha256": digest,
        "generated_at": manifest["generated_at"],
    }
    (root / "READY").write_text(
        json.dumps(ready, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def load_manifest(root: Path) -> dict:
    return json.loads((root / "manifest.json").read_text(encoding="utf-8"))


def refresh_manifest(root: Path, mutate) -> None:
    """Apply a mutation to the manifest and re-sign READY (keeps it consistent)."""
    manifest = load_manifest(root)
    mutate(manifest)
    _write_manifest_and_ready(root, manifest)


def error_ids(payload: dict) -> set[str]:
    return {entry.split(":", 1)[0] for entry in payload["errors"]}


class PackageTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name) / "pkg-2026-W50"
        self.root.mkdir(parents=True)

    def tearDown(self) -> None:
        self._tmp.cleanup()


class ValidPackageTests(PackageTestCase):
    def test_valid_package_passes(self) -> None:
        make_package(self.root)
        result, payload = consumer.validate_package(self.root)

        self.assertTrue(payload["ok"], payload["errors"])
        self.assertEqual(payload["exit_code"], 0)
        self.assertEqual(payload["schema"], "pw-consumer-validation.v1")
        self.assertTrue(payload["window"]["week_to_date"])
        self.assertTrue(payload["counts"]["match"])
        self.assertEqual(payload["counts"]["actual"], {"memoria": 2, "rmatrix": 2, "github": 1})
        self.assertEqual(len(payload["evidence"]["memoria_ids"]), 2)
        self.assertEqual(len(payload["evidence"]["rmatrix"]), 2)
        self.assertEqual(len(payload["evidence"]["github"]), 1)
        self.assertEqual(payload["errors"], [])
        # every check passed
        self.assertTrue(all(c["ok"] for c in payload["checks"]))
        # only current sources feed current_evidence
        self.assertEqual(payload["current_evidence"]["source_ids"], ["memoria", "rmatrix", "github"])

    def test_cli_exit_code_zero_for_valid_package(self) -> None:
        make_package(self.root)
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), "--package", str(self.root), "--quiet"],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr[-2000:])
        payload = json.loads(proc.stdout)
        self.assertTrue(payload["ok"])


class TamperedSourceTests(PackageTestCase):
    def test_tampered_source_fails_sha_and_bytes(self) -> None:
        make_package(self.root)
        target = self.root / "sources" / "memoria.jsonl"
        target.write_bytes(target.read_bytes() + b'{"memory_id": "injected"}\n')

        _, payload = consumer.validate_package(self.root)

        self.assertFalse(payload["ok"])
        self.assertEqual(payload["exit_code"], 2)
        ids = error_ids(payload)
        self.assertIn("source.memoria.sha256", ids)
        self.assertIn("source.memoria.bytes", ids)
        # untouched sources stay valid
        by_id = {s["id"]: s for s in payload["sources"]}
        self.assertFalse(by_id["memoria"]["ok"])
        self.assertTrue(by_id["rmatrix"]["ok"])

    def test_cli_exit_code_two_for_tampered_package(self) -> None:
        make_package(self.root)
        target = self.root / "sources" / "rmatrix.jsonl"
        target.write_bytes(b"tampered\n")
        proc = subprocess.run(
            [sys.executable, str(SCRIPT), "--package", str(self.root), "--quiet"],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(proc.returncode, 2)
        payload = json.loads(proc.stdout)
        self.assertFalse(payload["ok"])
        joined = "\n".join(payload["errors"])
        self.assertIn("source.rmatrix.bytes", joined)
        self.assertIn("source.rmatrix.sha256", joined)


class MissingSourceTests(PackageTestCase):
    def test_missing_source_fails(self) -> None:
        make_package(self.root)
        (self.root / "sources" / "rmatrix.jsonl").unlink()

        _, payload = consumer.validate_package(self.root)

        self.assertFalse(payload["ok"])
        ids = error_ids(payload)
        self.assertIn("source.rmatrix.exists", ids)
        by_id = {s["id"]: s for s in payload["sources"]}
        self.assertEqual(by_id["rmatrix"]["usage"], "missing")
        self.assertIsNone(by_id["rmatrix"]["sha256_actual"])


class StaleNotesTests(PackageTestCase):
    def test_stale_notes_are_historical_context_only(self) -> None:
        make_package(self.root)
        _, payload = consumer.validate_package(self.root)

        self.assertTrue(payload["ok"], payload["errors"])
        notes = next(s for s in payload["sources"] if s["id"] == "notes")
        self.assertTrue(notes["stale_declared"])
        self.assertTrue(notes["stale_expected"])
        self.assertEqual(notes["usage"], "historical_only")
        self.assertNotIn("notes", payload["current_evidence"]["source_ids"])
        self.assertEqual(payload["historical_evidence"]["source_ids"], ["notes"])
        self.assertEqual(payload["notes_policy"]["usage"], "historical_only")

    def test_stale_notes_must_not_be_declared_current(self) -> None:
        make_package(self.root)
        refresh_manifest(
            self.root,
            lambda m: [s.update({"stale": False}) for s in m["sources"] if s["id"] == "notes"],
        )
        _, payload = consumer.validate_package(self.root)

        self.assertFalse(payload["ok"])
        self.assertIn("source.notes.stale_flag", payload["errors"][0])
        self.assertNotIn("notes", payload["current_evidence"]["source_ids"])


class ManifestContractTests(PackageTestCase):
    def test_expected_manifest_sha_mismatch_fails(self) -> None:
        make_package(self.root)
        _, payload = consumer.validate_package(self.root, expected_manifest_sha256="0" * 64)

        self.assertFalse(payload["ok"])
        ids = error_ids(payload)
        self.assertIn("manifest.sha256.expected", ids)
        self.assertIn("ready.manifest_sha256.expected", ids)

    def test_manifest_bytes_mismatch_fails(self) -> None:
        make_package(self.root)
        ((self.root / "manifest.json")).write_text(
            (self.root / "manifest.json").read_text(encoding="utf-8").replace(
                '"revision": 1', '"revision": 2'
            ),
            encoding="utf-8",
        )
        _, payload = consumer.validate_package(self.root)
        self.assertFalse(payload["ok"])
        self.assertIn("manifest.sha256", error_ids(payload))

    def test_declared_bytes_mismatch_fails(self) -> None:
        make_package(self.root)
        refresh_manifest(
            self.root,
            lambda m: [s.update({"bytes": 1}) for s in m["sources"] if s["id"] == "github"],
        )
        _, payload = consumer.validate_package(self.root)
        self.assertFalse(payload["ok"])
        ids = error_ids(payload)
        self.assertIn("source.github.bytes", ids)
        self.assertNotIn("source.github.sha256", ids)

    def test_counts_mismatch_fails(self) -> None:
        make_package(self.root)
        refresh_manifest(self.root, lambda m: m["counts"].update({"rmatrix": 41}))
        _, payload = consumer.validate_package(self.root)
        self.assertFalse(payload["ok"])
        self.assertIn("manifest.counts", error_ids(payload))


class PrivacyScanTests(PackageTestCase):
    def test_amqp_url_in_source_is_rejected_and_value_withheld(self) -> None:
        make_package(self.root)
        path = self.root / "sources" / "memoria.jsonl"
        secret = "amqp://user:supersecret@broker.internal:5672/vhost"
        path.write_bytes(
            path.read_bytes()
            + json.dumps({"memory_id": "leak", "content": secret}).encode() + b"\n"
        )
        refresh_manifest(
            self.root,
            lambda m: [
                s.update({"bytes": path.stat().st_size, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()})
                for s in m["sources"]
                if s["id"] == "memoria"
            ],
        )
        _, payload = consumer.validate_package(self.root)

        self.assertFalse(payload["ok"])
        self.assertIn("privacy.secret_scan.memoria", error_ids(payload))
        self.assertNotIn("supersecret", json.dumps(payload, ensure_ascii=False))


if __name__ == "__main__":
    unittest.main(verbosity=2)
