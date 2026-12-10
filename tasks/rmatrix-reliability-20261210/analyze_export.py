#!/usr/bin/env python3
import argparse
import collections
import datetime as dt
import json
import re
import tarfile
from pathlib import Path


def timestamp(value):
    if not value:
        return None
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def command_envelope(post):
    if not isinstance(post, dict):
        return None
    for line in (post.get("body") or "").splitlines():
        line = line.strip()
        if not (line.startswith("{") and line.endswith("}")):
            continue
        try:
            data = json.loads(line)
        except json.JSONDecodeError:
            continue
        if all(key in data for key in ("command_id", "job_id", "op")):
            return data
    return None


def state_envelope(post):
    body = post.get("body") or ""
    if "[STATE]" not in body:
        return None
    match = re.search(r"```json\s*(\{.*?\})\s*```", body, re.S)
    if not match:
        return None
    try:
        return json.loads(match.group(1))
    except json.JSONDecodeError:
        return None


def load_posts(export):
    topics = []
    with tarfile.open(export, "r:gz") as archive:
        for member in archive.getmembers():
            if not member.isfile() or "/topics/" not in member.name or not member.name.endswith(".json"):
                continue
            handle = archive.extractfile(member)
            data = json.load(handle)
            posts = data.get("posts", []) if isinstance(data, dict) else []
            if posts:
                topics.append({"member": member.name, "posts": posts})
    return topics


def analyze(export):
    topics = load_posts(export)
    agents = collections.Counter()
    commands = {}
    post_count = 0
    for topic in topics:
        for post in topic["posts"]:
            post_count += 1
            agents[post.get("agent_name") or post.get("username") or "unknown"] += 1
            command = command_envelope(post)
            if command:
                entry = commands.setdefault(command["command_id"], {"sources": [], "states": []})
                entry["sources"].append({"post_id": post.get("id"), "agent": post.get("agent_name") or post.get("username"), "created_at": post.get("created_at"), "op": command.get("op"), "job_id": command.get("job_id")})
            state = state_envelope(post)
            if state and state.get("reply_to"):
                entry = commands.setdefault(state["reply_to"], {"sources": [], "states": []})
                entry["states"].append({"post_id": post.get("id"), "agent": post.get("agent_name") or post.get("username"), "created_at": post.get("created_at"), "state": state.get("state"), "host": state.get("host"), "run_id": (state.get("result") or {}).get("run_id")})
    records = []
    for command_id, entry in sorted(commands.items()):
        sources = sorted(entry["sources"], key=lambda item: timestamp(item["created_at"]) or dt.datetime.min.replace(tzinfo=dt.timezone.utc))
        states = sorted(entry["states"], key=lambda item: timestamp(item["created_at"]) or dt.datetime.min.replace(tzinfo=dt.timezone.utc))
        final = states[-1] if states else None
        latency = None
        if sources and final:
            latency = (timestamp(final["created_at"]) - timestamp(sources[0]["created_at"])).total_seconds()
        records.append({"command_id": command_id, "source_count": len(sources), "source_agents": sorted({item["agent"] for item in sources}), "state_count": len(states), "final_state": final["state"] if final else None, "final_agent": final["agent"] if final else None, "host": final.get("host") if final else None, "run_id": final.get("run_id") if final else None, "latency_seconds": latency})
    dedicated = next((item for item in records if item["command_id"] == "cmd-astra225-coop-20261210-0002"), None)
    dedicated_ok = bool(dedicated and dedicated["final_state"] == "SUCCEEDED" and dedicated["final_agent"] == "astra-225" and dedicated["host"] == "claw-10-222-1-225" and dedicated["run_id"])
    duplicate = next((item for item in records if item["command_id"] == "cmd-validation-20261210-0002"), None)
    duplicate_count = duplicate["source_count"] if duplicate else 0
    return {"topic_count": len(topics), "post_count": post_count, "agent_post_counts": dict(agents.most_common()), "command_count": len(records), "commands": records, "acceptance": {"dedicated_identity_ok": dedicated_ok, "duplicate_validation_source_posts": duplicate_count, "duplicate_validation_ok": duplicate_count == 1}}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--export", required=True)
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    report = analyze(args.export)
    Path(args.output).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({key: report[key] for key in ("topic_count", "post_count", "command_count", "acceptance")}, ensure_ascii=False))
    if not (report["acceptance"]["dedicated_identity_ok"] and report["acceptance"]["duplicate_validation_ok"]):
        raise SystemExit(2)


if __name__ == "__main__":
    main()
