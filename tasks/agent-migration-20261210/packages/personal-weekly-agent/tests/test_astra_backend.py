import json
import os
import pathlib
import tempfile
import unittest

from astra_backend import chat
from generate_personal_weekly import is_smoke_post, is_smoke_record


class AstraBackendTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        root = pathlib.Path(self.temp.name)
        self.args_file = root / 'args.json'
        self.input_file = root / 'input.txt'
        self.fake = root / 'fake-astra.py'
        self.fake.write_text('''#!/usr/bin/env python3
import json, os, sys
payload = sys.stdin.read()
pathlib = __import__('pathlib')
pathlib.Path(os.environ['FAKE_ARGS_FILE']).write_text(json.dumps(sys.argv[1:]))
pathlib.Path(os.environ['FAKE_INPUT_FILE']).write_text(payload)
count = int(os.environ.get('FAKE_TOOL_CALLS', '0'))
print(json.dumps({'success': True, 'final_state': 'completed', 'text': 'ok', 'tool_calls_count': count, 'tools_used': ['read_file'] if count else []}))
''')
        self.fake.chmod(0o755)
        self.old = os.environ.copy()
        os.environ['ASTRA_BIN'] = str(self.fake)
        os.environ['FAKE_ARGS_FILE'] = str(self.args_file)
        os.environ['FAKE_INPUT_FILE'] = str(self.input_file)
        os.environ.pop('FAKE_TOOL_CALLS', None)

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self.old)
        self.temp.cleanup()

    def test_current_model_and_deny(self):
        self.assertEqual(chat([{'role': 'user', 'content': 'test-current-model'}], retries=0), 'ok')
        args = json.loads(self.args_file.read_text())
        self.assertIn('--permission-mode', args)
        self.assertIn('deny', args)
        self.assertIn('--no-resume', args)
        self.assertNotIn('--model', args)
        self.assertIn('test-current-model', self.input_file.read_text())

    def test_tool_safety(self):
        os.environ['FAKE_TOOL_CALLS'] = '1'
        with self.assertRaisesRegex(RuntimeError, 'safety violation'):
            chat([{'role': 'user', 'content': 'must reject tools'}], retries=0)

    def test_smoke_filter(self):
        self.assertTrue(is_smoke_post('[tester] anything'))
        self.assertTrue(is_smoke_post('please smoke do-not-keep this'))
        self.assertFalse(is_smoke_post('substantive project progress'))

    def test_title_smoke_record(self):
        self.assertTrue(is_smoke_record({'title': '[tester] smoke do-not-keep', 'body': 'real task body'}))
        self.assertTrue(is_smoke_record({'title': 'real task', 'body': '[tester]'}))
        self.assertFalse(is_smoke_record({'title': 'real task', 'body': 'substantive project progress'}))


if __name__ == '__main__':
    unittest.main()
