#!/usr/bin/env python3
import argparse
import hashlib
import json
import pathlib
import re
import subprocess
import sys

from astra_backend import chat

ROOT = pathlib.Path(__file__).resolve().parent


def is_smoke_post(body):
    text = str(body or '').lower()
    return '[tester]' in text or 'smoke do-not-keep' in text


def is_smoke_record(record):
    return is_smoke_post(f"{record.get('title', '')}\n{record.get('body', '')}")


def read_jsonl(path):
    return [json.loads(line) for line in path.read_text().splitlines() if line.strip()]


def build_prompt(manifest, memoria, rmatrix, github, notes, excluded_smoke):
    contract = {
        'week': manifest.get('week'),
        'since': manifest.get('since'),
        'until': manifest.get('until'),
        'partial_week': manifest.get('partial_week'),
        'notes_policy': 'Notes with stale=true or historical_only=true are historical context only, never current-week evidence.',
        'excluded_smoke_posts': excluded_smoke,
        'memoria': memoria,
        'rmatrix': rmatrix,
        'github': github,
        'notes': notes,
    }
    return (
        '请根据以下已验证证据生成中文个人工作周报。要求：\n'
        '1. 若 partial_week=true，标题和开头必须明确 week-to-date/周内至今，不得写成完整周。\n'
        '2. 按影响力和项目组织，不按来源堆砌；每项区分【事实】与【推断】。\n'
        '3. 事实尽量附来源锚点：memoria memory_id、R-matrix topic_id/post_id、GitHub repository+commit SHA。\n'
        '4. 不得把 stale Notes 当成本周事实；不得收录烟雾测试帖；不得编造 diff 规模、工作效果或缺失数据。\n'
        '5. 明确列出证据限制、缺失/过期输入和后续工作。不得输出任何 token、AMQP URL、账号凭据或敏感认证信息。\n'
        '6. 输出 Markdown 正文，不要输出分析过程或 JSON。\n\n'
        '证据如下（JSON）：\n' + json.dumps(contract, ensure_ascii=False, separators=(',', ':'))
    )


def main():
    parser = argparse.ArgumentParser(description='Validate evidence and generate a private personal weekly report with the current Astra model.')
    parser.add_argument('--package', required=True)
    parser.add_argument('--expected-manifest-sha256', required=True)
    parser.add_argument('--out', required=True)
    parser.add_argument('--validation-out')
    parser.add_argument('--timeout', type=int, default=300)
    args = parser.parse_args()
    package = pathlib.Path(args.package).resolve()
    output = pathlib.Path(args.out).resolve()
    validation = pathlib.Path(args.validation_out).resolve() if args.validation_out else output.with_suffix('.validation.json')
    validation.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([
        sys.executable, str(ROOT / 'consume_personal_weekly.py'),
        '--package', str(package),
        '--expected-manifest-sha256', args.expected_manifest_sha256,
        '--out', str(validation), '--quiet',
    ], check=True)
    manifest = json.loads((package / 'manifest.json').read_text())
    sources = {item['id']: package / item['path'] for item in manifest['sources']}
    memoria = read_jsonl(sources['memoria'])
    all_rmatrix = read_jsonl(sources['rmatrix'])
    rmatrix = [item for item in all_rmatrix if not is_smoke_record(item)]
    github = json.loads(sources['github'].read_text())
    notes = json.loads(sources['notes'].read_text())
    excluded = len(all_rmatrix) - len(rmatrix)
    prompt = build_prompt(manifest, memoria, rmatrix, github, notes, excluded)
    report = chat([{'role': 'user', 'content': prompt}], timeout=args.timeout)
    if len(report.strip()) < 500:
        raise RuntimeError('Astra report is unexpectedly short')
    if str(manifest.get('week', '')) not in report and '周' not in report:
        raise RuntimeError('Astra report does not identify the week')
    if re.search(r'amqps?://|sk-[A-Za-z0-9_-]{16,}', report, re.I):
        raise RuntimeError('Sensitive token or AMQP URL detected in generated report')
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(report.rstrip() + '\n')
    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    metadata = {
        'backend': 'astra-current-model',
        'model_override': False,
        'package': str(package),
        'manifest_sha256': args.expected_manifest_sha256,
        'validation_out': str(validation),
        'counts': {'memoria': len(memoria), 'rmatrix': len(rmatrix), 'github': len(github)},
        'excluded_smoke_posts': excluded,
        'notes_stale': any(item.get('id') == 'notes' and item.get('stale') for item in manifest['sources']),
        'report_sha256': digest,
    }
    output.with_suffix(output.suffix + '.meta.json').write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps({'ok': True, 'out': str(output), 'report_sha256': digest, **metadata}, ensure_ascii=False))


if __name__ == '__main__':
    main()
