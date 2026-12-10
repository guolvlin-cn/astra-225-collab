"""LLM backend boundary for per-member summarisation and team synthesis.

Status of the backends in this staging implementation
-----------------------------------------------------
``MinimaxBackend``
    The reference implementation (Node.js + MiniMax) is preserved verbatim under
    ``reference/algorithm-weekly-report-agent``.  This Python adapter only
    *guards* the boundary: it reports availability from the environment and
    raises ``BackendNotVerified`` instead of pretending a report was generated.
    No call was made in this task, so the backend is **not verified**.

``AstraBackend``
    Placeholder.  Not implemented and not tested; invoking it raises.

``NullBackend``
    Used by collector/approval tests.  It never calls a model and never needs
    a network, so the deterministic pipeline is testable without an LLM.

No backend may be reported as working until it has been exercised end-to-end
against a provisioned, protected environment file and its output inspected.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from typing import Mapping, Protocol

from .envelope import DateRange


class BackendUnavailable(RuntimeError):
    """Backend cannot run (missing provisioning or not implemented)."""


class BackendNotVerified(RuntimeError):
    """Backend exists but was never exercised, so it must not be claimed."""


@dataclass(frozen=True)
class BackendStatus:
    name: str
    state: str  # unavailable | unverified | not_implemented
    detail: str

    def to_dict(self) -> dict[str, str]:
        return {"name": self.name, "state": self.state, "detail": self.detail}


class TeamSummaryBackend(Protocol):
    """Interface kept by the reference Node implementation's prompt path."""

    name: str

    def status(self) -> BackendStatus: ...

    def summarize_member(
        self,
        *,
        member_id: str,
        name: str,
        role: str,
        body: str,
        date_range: DateRange,
    ) -> dict: ...

    def synthesize_team(
        self,
        *,
        member_summaries: list[dict],
        date_range: DateRange,
    ) -> str: ...


class NullBackend:
    """Deterministic no-op backend: collector tests never touch an LLM."""

    name = "null"

    def status(self) -> BackendStatus:
        return BackendStatus(
            name=self.name,
            state="unavailable",
            detail="no LLM configured; collector-only mode",
        )

    def summarize_member(self, **_: object) -> dict:
        raise BackendUnavailable("no LLM backend configured")

    def synthesize_team(self, **_: object) -> str:
        raise BackendUnavailable("no LLM backend configured")


class MinimaxBackend:
    """Boundary adapter for the preserved Node.js + MiniMax reference path."""

    name = "minimax-m3"

    def __init__(self, env: Mapping[str, str] | None = None) -> None:
        self._env = os.environ if env is None else env

    def available(self) -> bool:
        return bool(self._env.get("MINIMAX_API_KEY"))

    def status(self) -> BackendStatus:
        if not self.available():
            return BackendStatus(
                name=self.name,
                state="unavailable",
                detail="MINIMAX_API_KEY not provisioned in the protected env file",
            )
        return BackendStatus(
            name=self.name,
            state="unverified",
            detail=(
                "key present but the backend has not been exercised end-to-end; "
                "use the preserved Node reference implementation for the call path"
            ),
        )

    def summarize_member(self, **_: object) -> dict:
        if not self.available():
            raise BackendUnavailable("MINIMAX_API_KEY not provisioned")
        raise BackendNotVerified(
            "MiniMax backend is not verified in this staging task; "
            "no verified report generation is claimed"
        )

    def synthesize_team(self, **_: object) -> str:
        if not self.available():
            raise BackendUnavailable("MINIMAX_API_KEY not provisioned")
        raise BackendNotVerified(
            "MiniMax backend is not verified in this staging task; "
            "no verified report generation is claimed"
        )


class AstraBackend:
    """Placeholder for a future 225 Astra backend (separately tested)."""

    name = "astra-225"

    def status(self) -> BackendStatus:
        return BackendStatus(
            name=self.name,
            state="not_implemented",
            detail="no 225 Astra summarisation backend implemented or tested",
        )

    def summarize_member(self, **_: object) -> dict:
        raise BackendUnavailable("Astra backend is not implemented")

    def synthesize_team(self, **_: object) -> str:
        raise BackendUnavailable("Astra backend is not implemented")


def backend_contract_report(env: Mapping[str, str] | None = None) -> list[dict]:
    """Machine-readable backend status for the weekly result document."""
    return [
        MinimaxBackend(env).status().to_dict(),
        AstraBackend().status().to_dict(),
        NullBackend().status().to_dict(),
    ]


def select_backend(env: Mapping[str, str] | None = None) -> TeamSummaryBackend:
    """Explicit selection only; never silently falls back to a network call."""
    source = os.environ if env is None else env
    requested = (source.get("TEAM_WEEKLY_LLM_BACKEND") or "").strip().lower()
    if requested in ("", "none", "null"):
        return NullBackend()
    if requested == "minimax":
        return MinimaxBackend(source)
    if requested == "astra":
        return AstraBackend()
    raise BackendUnavailable(f"unknown TEAM_WEEKLY_LLM_BACKEND={requested!r}")
