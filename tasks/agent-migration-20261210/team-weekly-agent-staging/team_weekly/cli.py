"""Command line entry point for the staging team weekly collector.

Two explicit steps, no scheduling/inference and no LLM dependency::

    prepare  --members M --since S --until U --out requests.json
    collect  --members M --requests requests.json --replies replies.jsonl \
             --since S --until U --out-dir out [--legacy-root DIR] [--approval A]

Exit codes::

    0  publication allowed (complete set, or explicitly approved partial set)
    2  input/contract error
    3  AWAITING_APPROVAL (publication blocked, approval request written)
"""

from __future__ import annotations

import argparse
import json
import pathlib
import sys

from . import approval, backend, collector
from .envelope import DateRange, EnvelopeError, Reply, Request, parse_date
from .members import load_members

REQUEST_BATCH_SCHEMA = "team-rq-batch.v1"
COLLECTION_SCHEMA = "team-collection.v1"


def _load_json(path: pathlib.Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _load_requests(path: pathlib.Path) -> list[Request]:
    data = _load_json(path)
    raw = data.get("requests") if isinstance(data, dict) else data
    if not isinstance(raw, list) or not raw:
        raise EnvelopeError("requests file must contain a non-empty request list")
    return [Request.from_dict(item) for item in raw]


def _load_replies(path: pathlib.Path | None) -> list[Reply]:
    if path is None:
        return []
    text = path.read_text(encoding="utf-8").strip()
    if not text:
        return []
    if text.startswith("["):
        raw = json.loads(text)
    else:
        raw = [json.loads(line) for line in text.splitlines() if line.strip()]
    return [Reply.from_dict(item) for item in raw]


def _write_json(path: pathlib.Path, payload: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )


def cmd_prepare(args: argparse.Namespace) -> int:
    members = __import__("team_weekly.members", fromlist=["load_members"]).load_members(
        args.members
    )
    date_range = DateRange(
        since=parse_date(args.since, "--since"), until=parse_date(args.until, "--until")
    )
    requests = collector.build_requests(members, date_range)
    payload = {
        "schema": REQUEST_BATCH_SCHEMA,
        "week": collector.week_key(date_range.until),
        "since": date_range.since.isoformat(),
        "until": date_range.until.isoformat(),
        "requests": [request.to_dict() for request in requests],
    }
    _write_json(pathlib.Path(args.out), payload)
    print(
        f"prepared {len(requests)} request(s) for "
        f"{date_range.since}..{date_range.until} -> {args.out}"
    )
    return 0


def cmd_collect(args: argparse.Namespace) -> int:
    from .members import load_members

    members = load_members(args.members)
    requests = _load_requests(pathlib.Path(args.requests))
    replies = _load_replies(pathlib.Path(args.replies) if args.replies else None)

    date_range = DateRange(
        since=parse_date(args.since, "--since"), until=parse_date(args.until, "--until")
    )
    for request in requests:
        if request.range != date_range:
            raise EnvelopeError(
                "requests file range does not match the explicit --since/--until"
            )

    result = collector.collect(
        members, requests, replies, legacy_root=args.legacy_root
    )

    token = None
    if args.approval:
        token = _load_json(pathlib.Path(args.approval))

    decision = approval.publication_decision(
        result, token=token, agent_id=args.agent_id
    )

    out_dir = pathlib.Path(args.out_dir)
    _write_json(out_dir / "collection.json", result.to_dict())
    _write_json(out_dir / "publication_decision.json", decision)
    if decision.get("approval_request"):
        _write_json(out_dir / "approval_request.json", decision["approval_request"])
    if args.store_bodies:
        body_dir = out_dir / "bodies"
        body_dir.mkdir(parents=True, exist_ok=True)
        for digest, body in result.bodies.items():
            (body_dir / f"{digest}.md").write_text(body, encoding="utf-8")

    print(collector.render_status_table(result))
    print(f"week={result.week} state={decision['state']} "
          f"publication_allowed={decision['publication_allowed']}")
    print(f"missing={result.missing_members} duplicates={result.duplicate_counts}")
    if decision.get("approval_errors"):
        print(f"approval_errors={decision['approval_errors']}")
    print("backends=" + json.dumps(backend.backend_contract_report(), ensure_ascii=False))
    return 0 if decision["publication_allowed"] else 3


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="team-weekly")
    sub = parser.add_subparsers(dest="command", required=True)

    prepare = sub.add_parser("prepare", help="write versioned R-matrix requests")
    prepare.add_argument("--members", required=True)
    prepare.add_argument("--since", required=True)
    prepare.add_argument("--until", required=True)
    prepare.add_argument("--out", required=True)
    prepare.set_defaults(func=cmd_prepare)

    run = sub.add_parser("collect", help="correlate replies and evaluate the gate")
    run.add_argument("--members", required=True)
    run.add_argument("--requests", required=True)
    run.add_argument("--replies")
    run.add_argument("--since", required=True)
    run.add_argument("--until", required=True)
    run.add_argument("--out-dir", required=True)
    run.add_argument("--legacy-root")
    run.add_argument("--approval")
    run.add_argument("--agent-id", default=approval.DEFAULT_AGENT_ID)
    run.add_argument("--store-bodies", action="store_true")
    run.set_defaults(func=cmd_collect)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except (EnvelopeError, collector.CollectionError, OSError, json.JSONDecodeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
