#!/usr/bin/env python3
import json
import os
import pathlib
import re
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[1]

def excluded(path):
    return any(part in {'node_modules', '.git', '__pycache__'} for part in path.parts)

text_files = [p for p in ROOT.rglob('*') if p.is_file() and not excluded(p) and p.suffix in {'.js', '.json', '.sh', '.md', '.service', '.timer', '.example'}]
for path in text_files:
    text = path.read_text()
    assert ('/' + 'Users' + '/guolvlin') not in text, f'Mac path in {path}'
    assert 'auth-profiles.json' not in text, f'Mac auth dependency in {path}'
    assert not re.search(r"sk-[A-Za-z0-9_-]{16,}", text), f'possible secret in {path}'
for path in ROOT.rglob('*.js'):
    if excluded(path):
        continue
    subprocess.run(['node', '--check', str(path)], check=True, capture_output=True, text=True)
for path in ROOT.rglob('*.json'):
    if excluded(path):
        continue
    json.loads(path.read_text())
config_test = "const c=require('./src/config'); if(c.PATHS.base!='/tmp/ai-news-test') process.exit(1); if(!c.PATHS.state.endsWith('/state.json')) process.exit(2);"
env = os.environ.copy()
env['AI_NEWS_AGENT_DIR'] = '/tmp/ai-news-test'
subprocess.run(['node', '-e', config_test], cwd=ROOT, env=env, check=True, capture_output=True, text=True)
daily = (ROOT / 'src' / 'daily.js').read_text()
assert 'AI_NEWS_DRY_RUN' in daily and 'skip Feishu, archive and state updates' in daily
assert 'AI_NEWS_VALIDATE_ONLY' in daily and 'AI_NEWS_FEED_ROOT' in daily
assert 'AI_NEWS_LLM_DRY_RUN' in daily and 'AI_NEWS_TARGET_COUNT' in daily
assert 'if (!dryRun && !validateOnly && !llmDryRun) {' in daily
assert 'missing_sources' in daily and 'degraded' in daily
assert (ROOT / 'systemd' / 'ai-news-agent.timer').exists()
subprocess.run(['node', str(ROOT / 'tests' / 'test_feed_package.js')], check=True)
subprocess.run(['node', str(ROOT / 'tests' / 'test_astra_backend.js')], check=True)
print(f'MIGRATION_STATIC_TEST_OK files={len(text_files)}')
