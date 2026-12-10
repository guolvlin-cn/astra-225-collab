import json
import pathlib
import re
import subprocess
ROOT = pathlib.Path(__file__).resolve().parents[1]
for path in ROOT.rglob('*'):
    if not path.is_file() or path.suffix not in {'.js', '.json', '.sh', '.md', '.example', '.py'}:
        continue
    text = path.read_text()
    assert ('/' + 'Users' + '/guolvlin') not in text, str(path)
    assert ('auth-' + 'profiles.json') not in text, str(path)
    assert not re.search(r"sk-[A-Za-z0-9_-]{16,}", text), str(path)
for path in ROOT.rglob('*.js'):
    subprocess.run(['node', '--check', str(path)], check=True, capture_output=True, text=True)
for path in ROOT.rglob('*.json'):
    json.loads(path.read_text())
print('TEAM_REFERENCE_STATIC_TEST_OK')
