"""Collector contract tests: correlation, hash, range, dedup, statuses, legacy."""

from __future__ import annotations

import pathlib
import sys
import tempfile
import unittest
from datetime import date, datetime, timezone

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))

import fixtures  # noqa: E402
from team_weekly import approval, collector  # noqa: E402
from team_weekly.envelope import DateRange, EnvelopeError, Reply, sha256_text, week_key  # noqa: E402
from team_weekly.members import Member  # noqa: E402


class CollectorMixedSetTest(unittest.TestCase):
    """Five synthetic members: ok, missing, late, duplicate, hash mismatch."""

    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.legacy_root = fixtures.write_legacy_tree(pathlib.Path(self._tmp.name))
        self.members = dict(fixtures.SYNTHETIC_MEMBERS)
        self.requests = fixtures.requests_for(self.members)
        self.result = collector.collect(
            self.members,
            self.requests,
            fixtures.mixed_replies(),
            legacy_root=str(self.legacy_root),
        )

    def test_status_table_is_exact(self) -> None:
        self.assertEqual(
            self.result.status_table,
            {
                "synthetic-a": "ok",
                "synthetic-b": "missing",
                "synthetic-c": "late",
                "synthetic-d": "duplicate",
                "synthetic-e": "hash_mismatch",
            },
        )
        self.assertEqual(self.result.week, "2026-W50")

    def test_uncorrelated_reply_is_ignored(self) -> None:
        self.assertEqual(self.result.ignored_replies, 1)
        self.assertEqual(len(self.result.members["synthetic-a"].submissions), 1)

    def test_duplicate_count_and_latest_received_at(self) -> None:
        duplicate = self.result.members["synthetic-d"]
        self.assertEqual(duplicate.duplicate_count, 2)
        self.assertEqual(self.result.duplicate_counts, {"synthetic-d": 2})
        self.assertEqual(
            duplicate.kept_submitted_at,
            datetime.fromisoformat("2026-12-11T12:00:00+08:00"),
        )
        self.assertEqual(len(self.result.bodies), 3)  # a, c, d (never e)

    def test_missing_list_and_stale_legacy_label(self) -> None:
        self.assertEqual(self.result.missing_members, ["synthetic-b"])
        missing = self.result.members["synthetic-b"]
        self.assertIsNotNone(missing.legacy)
        self.assertEqual(missing.legacy["source"], "legacy_nfs(stale)")
        self.assertEqual(missing.legacy["latest_date"], "2026-08-28")
        self.assertTrue(missing.legacy["stale"])
        self.assertTrue(missing.legacy["historical_only"])
        self.assertFalse(missing.legacy["grants_ok_status"])
        # An ok member never gets a legacy attachment.
        self.assertIsNone(self.result.members["synthetic-a"].legacy)

    def test_hash_mismatch_body_is_never_stored(self) -> None:
        mismatch = self.result.members["synthetic-e"]
        self.assertIsNone(mismatch.kept_sha256)
        self.assertFalse(mismatch.submissions[0].hash_ok)
        computed = sha256_text(fixtures.body("synthetic-e", "hash mismatch"))
        declared = sha256_text("a different body")
        self.assertNotIn(computed, self.result.bodies)
        self.assertNotIn(declared, self.result.bodies)
        self.assertEqual(self.result.members["synthetic-c"].kept_sha256 is not None, True)

    def test_blocking_members_exclude_duplicate(self) -> None:
        self.assertEqual(self.result.blocking_members, ["synthetic-b", "synthetic-c", "synthetic-e"])
        self.assertTrue(self.result.members["synthetic-d"].blocking is False)
        self.assertFalse(self.result.all_ok)

    def test_status_table_rendering(self) -> None:
        table = collector.render_status_table(self.result)
        lines = table.splitlines()
        self.assertEqual(len(lines), 7)
        for member_id in self.members:
            self.assertIn(member_id, table)
        self.assertIn("legacy_nfs(stale)", table)


class LegacyFallbackTest(unittest.TestCase):
    def test_in_range_legacy_never_promotes_to_ok(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = fixtures.write_legacy_tree(pathlib.Path(tmp), include_in_range=True)
            result = collector.collect(
                dict(fixtures.SYNTHETIC_MEMBERS),
                fixtures.requests_for(),
                fixtures.mixed_replies(),
                legacy_root=str(root),
            )
        member = result.members["synthetic-b"]
        self.assertEqual(member.status, "missing")
        self.assertEqual(member.legacy["latest_date"], "2026-12-10")
        self.assertEqual(member.legacy["source"], "legacy_nfs(stale)")
        self.assertTrue(member.legacy["stale"])
        self.assertFalse(result.all_ok)

    def test_no_legacy_root_means_no_context(self) -> None:
        result = collector.collect(
            dict(fixtures.SYNTHETIC_MEMBERS),
            fixtures.requests_for(),
            [],
        )
        self.assertIsNone(result.members["synthetic-a"].legacy)
        self.assertEqual(result.missing_members, list(fixtures.SYNTHETIC_MEMBERS))


class StrictRangeTest(unittest.TestCase):
    def test_date_range_cover_is_strict(self) -> None:
        requested = DateRange(date(2026, 12, 7), date(2026, 12, 11))
        self.assertTrue(requested.covers(requested))
        self.assertTrue(DateRange(date(2026, 12, 6), date(2026, 12, 12)).covers(requested))
        self.assertFalse(DateRange(date(2026, 12, 8), date(2026, 12, 11)).covers(requested))
        self.assertFalse(DateRange(date(2026, 12, 7), date(2026, 12, 10)).covers(requested))

    def test_one_day_short_reply_is_late(self) -> None:
        members = {"synthetic-a": fixtures.SYNTHETIC_MEMBERS["synthetic-a"]}
        requests = fixtures.requests_for(members)
        short = fixtures.reply(
            "synthetic-a",
            fixtures.body("synthetic-a"),
            since=date(2026, 12, 8),
        )
        result = collector.collect(members, requests, [short])
        self.assertEqual(result.status_table, {"synthetic-a": "late"})

    def test_superset_range_is_ok(self) -> None:
        members = {"synthetic-a": fixtures.SYNTHETIC_MEMBERS["synthetic-a"]}
        requests = fixtures.requests_for(members)
        wide = fixtures.reply(
            "synthetic-a",
            fixtures.body("synthetic-a"),
            since=date(2026, 12, 6),
            until=date(2026, 12, 12),
        )
        result = collector.collect(members, requests, [wide])
        self.assertEqual(result.status_table, {"synthetic-a": "ok"})

    def test_inverted_range_rejected(self) -> None:
        with self.assertRaises(EnvelopeError):
            DateRange(date(2026, 12, 11), date(2026, 12, 7))

    def test_week_key_is_iso_week(self) -> None:
        self.assertEqual(week_key(date(2026, 12, 11)), "2026-W50")


class CorrelationAndRequestTest(unittest.TestCase):
    def test_member_mismatch_reply_is_ignored(self) -> None:
        members = dict(fixtures.SYNTHETIC_MEMBERS)
        requests = fixtures.requests_for(members)
        wrong_member = Reply(
            request_id=fixtures.build_request_id("synthetic-a", fixtures.RANGE),
            member_id="synthetic-b",
            range=fixtures.RANGE,
            submitted_at=datetime(2026, 12, 11, 10, 0, tzinfo=timezone.utc),
            declared_sha256=sha256_text(fixtures.body("synthetic-b")),
            body=fixtures.body("synthetic-b"),
        )
        result = collector.collect(
            members, requests, [fixtures.reply("synthetic-a", fixtures.body("synthetic-a")), wrong_member]
        )
        self.assertEqual(result.ignored_replies, 1)
        self.assertEqual(result.members["synthetic-a"].status, "ok")
        self.assertEqual(result.members["synthetic-b"].status, "missing")

    def test_duplicate_request_id_rejected(self) -> None:
        requests = fixtures.requests_for()
        with self.assertRaises(collector.CollectionError):
            collector.collect(dict(fixtures.SYNTHETIC_MEMBERS), requests + [requests[0]], [])

    def test_requests_with_different_ranges_rejected(self) -> None:
        members = dict(fixtures.SYNTHETIC_MEMBERS)
        requests = fixtures.requests_for(members)
        other = collector.build_requests(
            {"synthetic-a": members["synthetic-a"]},
            DateRange(date(2026, 12, 1), date(2026, 12, 5)),
            issued_at=datetime(2026, 12, 5, 8, 0, tzinfo=timezone.utc),
        )
        with self.assertRaises(collector.CollectionError):
            collector.collect(members, requests + other, [])

    def test_empty_request_list_rejected(self) -> None:
        with self.assertRaises(collector.CollectionError):
            collector.collect(dict(fixtures.SYNTHETIC_MEMBERS), [], [])


class CompleteSetTest(unittest.TestCase):
    def test_complete_valid_set_allows_publication(self) -> None:
        result = collector.collect(
            dict(fixtures.SYNTHETIC_MEMBERS),
            fixtures.requests_for(),
            fixtures.complete_replies(),
        )
        self.assertEqual(
            set(result.status_table.values()), {"ok"}
        )
        self.assertTrue(result.all_ok)
        self.assertEqual(result.blocking_members, [])
        self.assertEqual(len(result.bodies), 5)

        decision = approval.publication_decision(result)
        self.assertEqual(decision["state"], approval.STATE_READY_FULL)
        self.assertTrue(decision["publication_allowed"])
        self.assertFalse(decision["approval_required"])
        self.assertFalse(decision["delivery"]["enabled"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
