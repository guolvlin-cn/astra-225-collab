#!/usr/bin/env python3
"""Publish a privacy-filtered, content-addressed personal-weekly evidence package on Mac.
No credentials or personal evidence are written to GitHub. Only metadata is printed.
"""
import datetime as dt
import hashlib
import json
import os
import pathlib
import re
import subprocess
import urllib.request

UTC = dt.timezone.utc
LOCAL = dt.timezone(dt.timedelta(hours=8))
NOW = dt.datetime.now(UTC)
SINCE = (NOW.astimezone(LOCAL) - dt.timedelta(days=NOW.astimezone(LOCAL).weekday())).replace(hour=0, minute=0, second=0, microsecond=0)
UNTIL = NOW.astimezone(LOCAL)
WEEK = f"{NOW.isocalendar().year}-W{NOW.isocalendar().week:02d}"
ROOT = pathlib.Path(os.environ.get('NFS_EVIDENCE_ROOT', '/Users/guolvlin/share-nfs/astra225/personal-weekly/inbox'))
PKG = ROOT / f'pkg-{WEEK}'
SOURCES = PKG / 'sources'
RMATRIX = 'https://r-matrix.moi.shanghai.idc.matrixorigin.cn:30443'


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def redact(text):
    text = str(text or '')
    text = re.sub(r'amqps?://[^\s\"\'<>]+', '<redacted-amqp-url>', text)
    text = re.sub(r'sk-[A-Za-z0-9_-]{8,}', '<redacted-token>', text)
    text = re.sub(r'Bearer\s+[A-Za-z0-9._-]+', 'Bearer <redacted>', text, flags=re.I)
    text = re.sub(r'(?i)(api[_-]?key|token|secret|password|appsecret)\s*[:=]\s*[\"\']?[^\s,\"\'}]+', r'\1=<redacted>', text)
    text = re.sub(r'[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '<redacted-email>', text)
    return text


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def iso(value):
    if not value:
        return None
    try:
        parsed = dt.datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return parsed.astimezone(UTC) if parsed.tzinfo else parsed.replace(tzinfo=UTC)
    except Exception:
        return None


def in_range(value):
    parsed = iso(value)
    return parsed and SINCE.astimezone(UTC) <= parsed <= UNTIL.astimezone(UTC)


def fetch(url, token=None):
    headers = {'User-Agent': 'personal-weekly-publisher/1.0'}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as response:
        return json.load(response)


def memoria_source():
    token = os.environ.get('MEMORIA_TOKEN')
    if not token:
        return {'records': [], 'freshness': None, 'warning': 'MEMORIA_TOKEN not set'}
    records = []
    cursor = None
    for _ in range(5):
        url = 'https://api.thememoria.ai/v1/memories?limit=100' + (f'&cursor={cursor}' if cursor else '')
        data = fetch(url, token)
        for item in data.get('items', []):
            stamp = item.get('updated_at') or item.get('created_at')
            if not in_range(stamp):
                continue
            if item.get('memory_type') not in {'episodic', 'semantic', 'procedural'}:
                continue
            records.append({'memory_id': item.get('memory_id'), 'memory_type': item.get('memory_type'), 'created_at': item.get('created_at'), 'updated_at': item.get('updated_at'), 'content': redact(item.get('content'))})
        cursor = data.get('next_cursor')
        if not cursor or not data.get('items'):
            break
        if min((iso(x.get('created_at')) or NOW for x in data['items'])) < SINCE.astimezone(UTC):
            break
    records.sort(key=lambda x: x.get('updated_at') or x.get('created_at') or '')
    path = SOURCES / 'memoria.jsonl'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(''.join(json.dumps(item, ensure_ascii=False) + '\n' for item in records))
    freshness = max((x.get('updated_at') or x.get('created_at') for x in records), default=None)
    return {'records': records, 'freshness': freshness, 'path': path}


def rmatrix_source():
    records = []
    allowed = {'astra-guolvlin', 'gll-hermes', 'astra-225'}
    latest = fetch(RMATRIX + '/api/latest?per=50')
    for topic in latest:
        try:
            detail = fetch(RMATRIX + f"/api/t/{topic['id']}")
        except Exception:
            continue
        for post in detail.get('posts', []):
            if not in_range(post.get('created_at')):
                continue
            if post.get('agent_name') not in allowed and post.get('username') != 'guolvlin':
                continue
            records.append({'topic_id': topic['id'], 'title': detail.get('title') or topic.get('title'), 'post_id': post.get('id'), 'agent_name': post.get('agent_name'), 'created_at': post.get('created_at'), 'body': redact(post.get('body'))})
    records.sort(key=lambda x: x['created_at'])
    path = SOURCES / 'rmatrix.jsonl'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(''.join(json.dumps(item, ensure_ascii=False) + '\n' for item in records))
    return {'records': records, 'freshness': max((x['created_at'] for x in records), default=None), 'path': path}


def github_source():
    records = {}
    for author in ['guolvlin-cn', 'guolvlin']:
        query = f'author:{author} committer-date:{SINCE.date()}..{UNTIL.date()}'
        result = subprocess.run(['gh', 'api', '-X', 'GET', 'search/commits', '-f', f'q={query}', '-f', 'per_page=100'], capture_output=True, text=True)
        if result.returncode != 0:
            continue
        for item in json.loads(result.stdout).get('items', []):
            commit = item.get('commit', {})
            stamp = commit.get('committer', {}).get('date') or commit.get('author', {}).get('date')
            if not in_range(stamp):
                continue
            key = item.get('repository', {}).get('full_name', '') + '/' + item.get('sha', '')
            records[key] = {'repository': item.get('repository', {}).get('full_name'), 'sha': item.get('sha'), 'url': item.get('html_url'), 'date': stamp, 'message': redact(commit.get('message', '').splitlines()[0] if commit.get('message') else '')}
    values = sorted(records.values(), key=lambda x: x['date'] or '')
    path = SOURCES / 'github.json'
    write_json(path, values)
    return {'records': values, 'freshness': max((x['date'] for x in values), default=None), 'path': path}


def notes_source():
    stats = {}
    latest = None
    for folder in ['周重点工作', 'product review', '项目']:
        root = pathlib.Path('/Users/guolvlin/Agent/wiki/notes') / folder
        files = list(root.rglob('*.md')) if root.is_dir() else []
        folder_latest = max((dt.datetime.fromtimestamp(p.stat().st_mtime, UTC).isoformat() for p in files), default=None)
        latest = max(x for x in [latest, folder_latest] if x) if [latest, folder_latest] and any([latest, folder_latest]) else latest or folder_latest
        current = [str(p.relative_to(root)) for p in files if in_range(dt.datetime.fromtimestamp(p.stat().st_mtime, UTC).isoformat())]
        stats[folder] = {'file_count': len(files), 'latest_mtime': folder_latest, 'current_range_files': current, 'historical_only': not current}
    path = SOURCES / 'notes' / 'index.json'
    write_json(path, {'historical_only': True, 'folders': stats, 'note': 'No Notes bodies are copied when no file falls inside the current range.'})
    return {'freshness': latest, 'path': path, 'stale': True}


def source_entry(source, kind, path, stale=False):
    path = pathlib.Path(path)
    return {'id': kind, 'type': kind, 'freshness': source.get('freshness') if isinstance(source, dict) else None, 'sha256': sha(path), 'bytes': path.stat().st_size, 'path': str(path.relative_to(PKG)), 'stale': stale}


def main():
    SOURCES.mkdir(parents=True, exist_ok=True)
    mem = memoria_source()
    rm = rmatrix_source()
    gh = github_source()
    notes = notes_source()
    manifest = {
        'schema': 'pw-evidence.v1',
        'week': WEEK,
        'revision': 1,
        'partial_week': True,
        'since': SINCE.isoformat(),
        'until': UNTIL.isoformat(),
        'generated_at': NOW.isoformat(),
        'publisher_host': 'mac',
        'privacy': {'redacted': True, 'rules': ['secret-filter', 'email-filter'], 'notes_bodies_current_range_only': True},
        'sources': [
            source_entry(mem, 'memoria', mem['path']),
            source_entry(rm, 'rmatrix', rm['path']),
            source_entry(gh, 'github', gh['path']),
            source_entry(notes, 'notes', notes['path'], stale=True),
        ],
        'counts': {'memoria': len(mem['records']), 'rmatrix': len(rm['records']), 'github': len(gh['records'])},
        'warnings': [mem['warning']] if mem.get('warning') else [],
    }
    manifest_path = PKG / 'manifest.json'
    write_json(manifest_path, manifest)
    ready = {'schema': 'pw-ready.v1', 'week': WEEK, 'revision': 1, 'manifest_sha256': sha(manifest_path), 'generated_at': manifest['generated_at']}
    write_json(PKG / 'READY', ready)
    print('PACKAGE', PKG)
    print('MANIFEST_SHA256', ready['manifest_sha256'])
    print('COUNTS', manifest['counts'])
    print('FRESHNESS', {x['id']: x['freshness'] for x in manifest['sources']})


if __name__ == '__main__':
    main()
