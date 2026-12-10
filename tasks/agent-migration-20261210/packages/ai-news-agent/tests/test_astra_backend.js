const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { llm } = require('../vendor/astra-llm/client.js');

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'astra-backend-test-'));
  const fake = path.join(dir, 'fake-astra.js');
  const argsFile = path.join(dir, 'args.json');
  const inputFile = path.join(dir, 'input.txt');
  fs.writeFileSync(fake, `#!/usr/bin/env node
let input=''; process.stdin.on('data', c => input += c); process.stdin.on('end', () => {
  require('fs').writeFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify(process.argv.slice(2)));
  require('fs').writeFileSync(process.env.FAKE_INPUT_FILE, input);
  const count = Number(process.env.FAKE_TOOL_CALLS || 0);
  console.log(JSON.stringify({ success: true, final_state: 'completed', text: 'ok', tool_calls_count: count, tools_used: count ? ['read_file'] : [], qualified_usage: {} }));
});
`);
  fs.chmodSync(fake, 0o755);
  process.env.ASTRA_BIN = fake;
  process.env.FAKE_ARGS_FILE = argsFile;
  process.env.FAKE_INPUT_FILE = inputFile;
  delete process.env.FAKE_TOOL_CALLS;
  const text = await llm([{ role: 'user', content: 'test-current-model' }], { retries: 0 });
  assert.strictEqual(text, 'ok');
  const args = JSON.parse(fs.readFileSync(argsFile, 'utf8'));
  assert(args.includes('--permission-mode') && args.includes('deny'));
  assert(args.includes('--no-resume'));
  assert(!args.includes('--model'), 'default must use the current Astra model without override');
  assert(fs.readFileSync(inputFile, 'utf8').includes('test-current-model'));
  process.env.FAKE_TOOL_CALLS = '1';
  await assert.rejects(() => llm([{ role: 'user', content: 'must reject tools' }], { retries: 0 }), /safety violation/);
  delete process.env.ASTRA_BIN;
  delete process.env.FAKE_TOOL_CALLS;
  console.log('ASTRA_BACKEND_TEST_OK cases=2');
}

main().catch(error => {
  console.error(error);
  process.exit(1);
});
