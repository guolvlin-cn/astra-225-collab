"""LLM backend boundary tests: no network, no unverified availability claims."""

from __future__ import annotations

import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from team_weekly import backend  # noqa: E402


class MinimaxBoundaryTest(unittest.TestCase):
    def test_unavailable_without_provisioning(self) -> None:
        client = backend.MinimaxBackend(env={})
        self.assertFalse(client.available())
        status = client.status()
        self.assertEqual(status.state, "unavailable")
        self.assertIn("MINIMAX_API_KEY", status.detail)
        with self.assertRaises(backend.BackendUnavailable):
            client.summarize_member()

    def test_key_present_is_still_unverified(self) -> None:
        # Placeholder value only; never a real credential and never used.
        client = backend.MinimaxBackend(env={"MINIMAX_API_KEY": "placeholder-not-a-key"})
        self.assertTrue(client.available())
        status = client.status()
        self.assertEqual(status.state, "unverified")
        with self.assertRaises(backend.BackendNotVerified):
            client.summarize_member()
        with self.assertRaises(backend.BackendNotVerified):
            client.synthesize_team()


class OtherBackendsTest(unittest.TestCase):
    def test_astra_backend_is_not_implemented(self) -> None:
        client = backend.AstraBackend()
        self.assertEqual(client.status().state, "not_implemented")
        with self.assertRaises(backend.BackendUnavailable):
            client.synthesize_team()

    def test_null_backend_never_calls_a_model(self) -> None:
        client = backend.NullBackend()
        self.assertEqual(client.status().state, "unavailable")
        with self.assertRaises(backend.BackendUnavailable):
            client.summarize_member()

    def test_select_backend_is_explicit(self) -> None:
        self.assertIsInstance(backend.select_backend(env={}), backend.NullBackend)
        self.assertIsInstance(
            backend.select_backend(env={"TEAM_WEEKLY_LLM_BACKEND": "minimax"}),
            backend.MinimaxBackend,
        )
        with self.assertRaises(backend.BackendUnavailable):
            backend.select_backend(env={"TEAM_WEEKLY_LLM_BACKEND": "unknown"})

    def test_contract_report_claims_no_working_backend(self) -> None:
        report = backend.backend_contract_report(env={})
        states = {item["name"]: item["state"] for item in report}
        self.assertEqual(
            states,
            {
                "minimax-m3": "unavailable",
                "astra-225": "not_implemented",
                "null": "unavailable",
            },
        )
        self.assertNotIn("ready", set(states.values()))


if __name__ == "__main__":
    unittest.main(verbosity=2)
