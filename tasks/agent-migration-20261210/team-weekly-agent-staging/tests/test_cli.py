"""End-to-end CLI tests: prepare -> collect -> gate, no LLM, no network."""

from __future__ import annotations

import json
import pathlib
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import fixtures  # noqa: E402
from team_weekly import approval, collector, cli  # noqa: E402


class CliPipelineTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.root = pathlib.Path(self._tmp.name)
        self.members = fixtures.write_members_json(self.root / "members.json")
        self.requests = self.root / "requests.json"
        self.legacy_root = fixtures.write_legacy_tree(self.root / "legacy")

    def _prepare(self) -> int:
        return cli.main(
            [
                "prepare",
                "--members",
                str(self.members),
                "--since",
                "2026-12-07",
                "--until",
                "2026-12-11",
                "--out",
                str(self.requests),
            ]
        )

    def _write_replies(self, replies) -> pathlib.Path:
        path = self.root / "replies.jsonl"
        path.write_text(
            "\n".join(json.dumps(reply.to_dict(), ensure_ascii=False) for reply in replies),
            encoding="utf-8",
        )
        return path

    def _collect(self, replies_path: pathlib.Path, out: pathlib.Path, *extra: str) -> int:
        return cli.main(
            [
                "collect",
                "--members",
                str(self.members),
                "--requests",
                str(self.requests),
                "--replies",
                str(replies_path),
                "--since",
                "2026-12-07",
                "--until",
                "2026-12-11",
                "--out-dir",
                str(out),
                "--legacy-root",
                str(self.legacy_root),
                *extra,
            ]
        )

    def test_prepare_writes_versioned_requests(self) -> None:
        self.assertEqual(self._prepare(), 0)
        payload = json.loads(self.requests.read_text(encoding="utf-8"))
        self.assertEqual(payload["schema"], "team-rq-batch.v1")
        self.assertEqual(payload["week"], "2026-W50")
        self.assertEqual(len(payload["requests"]), 5)
        for request in payload["requests"]:
            self.assertEqual(request["schema"], "team-rq.v1")
            self.assertEqual(request["since"], "2026-12-07")
            self.assertEqual(request["until"], "2026-12-11")
            self.assertTrue(request["request_id"])
            self.assertTrue(request["member_id"])

    def test_collect_partial_exits_3_and_writes_approval_request(self) -> None:
        self.assertEqual(self._prepare(), 0)
        replies = self._write_replies(fixtures.mixed_replies())
        out = self.root / "out-blocked"
        self.assertEqual(self._collect(replies, out), 3)
        decision = json.loads(
            (out / "publication_decision.json").read_text(encoding="utf-8")
        )
        self.assertEqual(decision["state"], "AWAITING_APPROVAL")
        self.assertFalse(decision["publication_allowed"])
        self.assertTrue((out / "collection.json").is_file())
        self.assertTrue((out / "approval_request.json").is_file())
        self.assertFalse((out / "bodies").exists())
        self.assertEqual(
            decision["approval_request"]["excluded_members"],
            ["synthetic-b", "synthetic-c", "synthetic-e"],
        )

    def test_collect_complete_exits_0(self) -> None:
        self.assertEqual(self._prepare(), 0)
        replies = self._write_replies(fixtures.complete_replies())
        out = self.root / "out-complete"
        self.assertEqual(self._collect(replies, out), 0)
        decision = json.loads(
            (out / "publication_decision.json").read_text(encoding="utf-8")
        )
        self.assertEqual(decision["state"], "READY_FULL")
        self.assertTrue(decision["publication_allowed"])

    def test_collect_with_explicit_approval_exits_0(self) -> None:
        self.assertEqual(self._prepare(), 0)
        replies = self._write_replies(fixtures.mixed_replies())

        collection = collector.collect(
            dict(fixtures.SYNTHETIC_MEMBERS),
            fixtures.requests_for(),
            fixtures.mixed_replies(),
        )
        token = {
            "schema": "team-approval.v1",
            "decision": "approve",
            "approved_by": "human-approver",
            "scope": "partial",
            "excluded_members": collection.blocking_members,
            "request_id": approval.approval_request_id(collection),
            "approved_at": datetime.now(timezone.utc).isoformat(),
            "expires_at": (datetime.now(timezone.utc) + timedelta(hours=24)).isoformat(),
        }
        token_path = self.root / "approval.json"
        token_path.write_text(json.dumps(token), encoding="utf-8")

        out = self.root / "out-approved"
        self.assertEqual(
            self._collect(replies, out, "--approval", str(token_path)), 0
        )
        decision = json.loads(
            (out / "publication_decision.json").read_text(encoding="utf-8")
        )
        self.assertEqual(decision["state"], "READY_PARTIAL_APPROVED")
        self.assertEqual(decision["approval"]["approved_by"], "human-approver")
        self.assertEqual(decision["approval"]["scope"], "partial")

    def test_range_mismatch_returns_2(self) -> None:
        self.assertEqual(self._prepare(), 0)
        replies = self._write_replies([])
        out = self.root / "out-mismatch"
        code = cli.main(
            [
                "collect",
                "--members",
                str(self.members),
                "--requests",
                str(self.requests),
                "--replies",
                str(replies),
                "--since",
                "2026-12-01",
                "--until",
                "2026-12-05",
                "--out-dir",
                str(out),
            ]
        )
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main(verbosity=2)
