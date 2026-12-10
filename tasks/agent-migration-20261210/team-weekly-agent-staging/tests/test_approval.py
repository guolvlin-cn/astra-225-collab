"""Approval-gate tests: partial publication blocked, explicit approval only."""

from __future__ import annotations

import pathlib
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import fixtures  # noqa: E402
from team_weekly import approval, collector  # noqa: E402

NOW = datetime(2026, 12, 11, 12, 0, tzinfo=timezone.utc)


def mixed_collection():
    return collector.collect(
        dict(fixtures.SYNTHETIC_MEMBERS),
        fixtures.requests_for(),
        fixtures.mixed_replies(),
    )


def complete_collection():
    return collector.collect(
        dict(fixtures.SYNTHETIC_MEMBERS),
        fixtures.requests_for(),
        fixtures.complete_replies(),
    )


def approval_token(**overrides) -> dict:
    result = mixed_collection()
    base = {
        "schema": "team-approval.v1",
        "decision": "approve",
        "approved_by": "human-approver",
        "scope": "partial",
        "excluded_members": ["synthetic-b", "synthetic-c", "synthetic-e"],
        "request_id": approval.approval_request_id(result),
        "approved_at": NOW.isoformat(),
        "expires_at": (NOW + timedelta(hours=24)).isoformat(),
    }
    base.update(overrides)
    return base


class GateBlockTest(unittest.TestCase):
    def test_partial_set_is_blocked_and_approval_requested(self) -> None:
        result = mixed_collection()
        decision = approval.publication_decision(result, now=NOW)
        self.assertEqual(decision["state"], approval.STATE_AWAITING_APPROVAL)
        self.assertFalse(decision["publication_allowed"])
        self.assertTrue(decision["approval_required"])
        self.assertEqual(
            decision["excluded_members"], ["synthetic-b", "synthetic-c", "synthetic-e"]
        )
        self.assertEqual(decision["status_table"], result.status_table)

        request = decision["approval_request"]
        self.assertEqual(request["scope"], "partial")
        self.assertEqual(request["request_id"], approval.approval_request_id(result))
        self.assertEqual(
            request["excluded_members"], ["synthetic-b", "synthetic-c", "synthetic-e"]
        )
        self.assertEqual(request["duplicate_counts"], {"synthetic-d": 2})
        self.assertEqual(request["created_at"], NOW.isoformat())
        self.assertEqual(
            request["expires_at"], (NOW + approval.DEFAULT_APPROVAL_TTL).isoformat()
        )
        self.assertFalse(decision["delivery"]["enabled"])

    def test_empty_token_cannot_bypass(self) -> None:
        decision = approval.publication_decision(mixed_collection(), token={}, now=NOW)
        self.assertEqual(decision["state"], approval.STATE_AWAITING_APPROVAL)
        self.assertFalse(decision["publication_allowed"])
        self.assertIn("decision_not_approve", decision["approval_errors"])
        self.assertIn("missing_field:approved_by", decision["approval_errors"])


class ApprovalValidationTest(unittest.TestCase):
    def test_valid_external_approval_allows_partial_publication(self) -> None:
        result = mixed_collection()
        token = approval_token()
        decision = approval.publication_decision(result, token=token, now=NOW)
        self.assertEqual(decision["state"], approval.STATE_READY_PARTIAL_APPROVED)
        self.assertTrue(decision["publication_allowed"])
        record = decision["approval"]
        self.assertEqual(record["approved_by"], "human-approver")
        self.assertEqual(record["scope"], "partial")
        self.assertEqual(
            record["excluded_members"], ["synthetic-b", "synthetic-c", "synthetic-e"]
        )
        self.assertEqual(record["request_id"], approval.approval_request_id(result))
        self.assertEqual(record["duplicate_counts"], {"synthetic-d": 2})
        self.assertFalse(decision["delivery"]["enabled"])

    def test_self_approval_by_agent_is_rejected(self) -> None:
        token = approval_token(approved_by="team-weekly-agent")
        decision = approval.publication_decision(
            mixed_collection(), token=token, now=NOW
        )
        self.assertEqual(decision["state"], approval.STATE_AWAITING_APPROVAL)
        self.assertFalse(decision["publication_allowed"])
        self.assertIn("self_approval_forbidden", decision["approval_errors"])

    def test_self_approval_by_known_agent_identity_is_rejected(self) -> None:
        token = approval_token(approved_by="astra-225")
        decision = approval.publication_decision(
            mixed_collection(), token=token, now=NOW
        )
        self.assertIn("self_approval_forbidden", decision["approval_errors"])
        self.assertFalse(decision["publication_allowed"])

    def test_expired_approval_is_rejected(self) -> None:
        token = approval_token(
            expires_at=(NOW - timedelta(minutes=1)).isoformat()
        )
        decision = approval.publication_decision(
            mixed_collection(), token=token, now=NOW
        )
        self.assertIn("expired", decision["approval_errors"])
        self.assertFalse(decision["publication_allowed"])

    def test_wrong_request_id_is_rejected(self) -> None:
        token = approval_token(request_id="appr-2026-W49-2026-11-30-2026-12-04")
        decision = approval.publication_decision(
            mixed_collection(), token=token, now=NOW
        )
        self.assertIn("request_id_mismatch", decision["approval_errors"])
        self.assertFalse(decision["publication_allowed"])

    def test_excluded_members_must_match_blockers(self) -> None:
        token = approval_token(excluded_members=["synthetic-b", "synthetic-c"])
        decision = approval.publication_decision(
            mixed_collection(), token=token, now=NOW
        )
        self.assertIn("excluded_members_mismatch", decision["approval_errors"])
        self.assertFalse(decision["publication_allowed"])

    def test_scope_must_be_partial(self) -> None:
        token = approval_token(scope="full")
        decision = approval.publication_decision(
            mixed_collection(), token=token, now=NOW
        )
        self.assertIn("scope_mismatch:expected_partial", decision["approval_errors"])
        self.assertFalse(decision["publication_allowed"])

    def test_decision_must_be_explicit_approve(self) -> None:
        token = approval_token(decision="auto")
        decision = approval.publication_decision(
            mixed_collection(), token=token, now=NOW
        )
        self.assertIn("decision_not_approve", decision["approval_errors"])
        self.assertFalse(decision["publication_allowed"])

    def test_non_object_token_is_rejected(self) -> None:
        decision = approval.publication_decision(
            mixed_collection(), token="approved", now=NOW
        )
        self.assertEqual(decision["state"], approval.STATE_AWAITING_APPROVAL)
        self.assertFalse(decision["publication_allowed"])


class CompleteSetGateTest(unittest.TestCase):
    def test_complete_set_needs_no_approval(self) -> None:
        decision = approval.publication_decision(complete_collection(), now=NOW)
        self.assertEqual(decision["state"], approval.STATE_READY_FULL)
        self.assertTrue(decision["publication_allowed"])
        self.assertFalse(decision["approval_required"])
        self.assertIsNone(decision["approval"])

    def test_token_on_complete_set_is_ignored(self) -> None:
        decision = approval.publication_decision(
            complete_collection(), token=approval_token(), now=NOW
        )
        self.assertEqual(decision["state"], approval.STATE_READY_FULL)
        self.assertTrue(decision["approval"]["ignored"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
