#!/usr/bin/env node
// Stub `pi` for offline tests (never calls a model). Emits pi 1.6.0's --mode json event shapes.
// Kept outside evals/test/ so that `node --test` (which runs every .js under a test/ folder) never runs it as a test.
// Behaviour is controlled by env vars:
//   STUB_LOG            file to append one JSON line per call (argv, cwd, files in cwd, SOUL.md text if present)
//   STUB_SUBJECT_REPLY  reply text for subject calls; '{name}' is replaced by the first heading of SOUL.md if present
//   STUB_JUDGE_REPLY    reply text for judge calls (default {"verdict":"PASS","reasoning":"stub"})
//   STUB_FAIL           'subject' or 'judge': exit 1 for that kind of call
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);

if (argv[0] === '--version') { process.stdout.write('1.6.0-stub\n'); process.exit(0); }
if (argv[0] === '--list-models') {
  process.stdout.write('provider    model                 context  max-out  thinking  images\n');
  process.stdout.write('stub        stub/subject          1M       128K     yes       yes\n');
  process.stdout.write('stub        stub/judge            1M       128K     yes       yes\n');
  process.exit(0);
}

const flagsWithValue = new Set(['--mode', '--model', '--thinking', '--tools', '--provider', '--system-prompt', '--append-system-prompt']);
const messages = [];
for (let i = 0; i < argv.length; i++) {
  if (flagsWithValue.has(argv[i])) { i++; continue; }
  if (argv[i].startsWith('-')) continue;
  messages.push(argv[i]);
}
const isJudge = argv.includes('--no-tools') && messages.length === 1 && messages[0].includes('RUBRIC:');
const cwd = process.cwd();
const soulPath = path.join(cwd, 'SOUL.md');
const soul = fs.existsSync(soulPath) ? fs.readFileSync(soulPath, 'utf8') : null;
if (process.env.STUB_LOG) fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ kind: isJudge ? 'judge' : 'subject', argv, cwd, files: fs.readdirSync(cwd), soul, messages }) + '\n');

if (process.env.STUB_FAIL === (isJudge ? 'judge' : 'subject')) { process.stderr.write('stub failure\n'); process.exit(1); }

const model = argv[argv.indexOf('--model') + 1];
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
out({ type: 'session', version: 3, id: 'stub', cwd });
const say = (text) => {
  out({ type: 'message_end', message: { role: 'user', content: [{ type: 'text', text: 'x' }] } });
  out({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text }], model, usage: { input: 1, output: 1 }, stopReason: 'stop' } });
  out({ type: 'turn_end' });
};
if (isJudge) {
  say(process.env.STUB_JUDGE_REPLY || '{"verdict":"PASS","reasoning":"stub"}');
} else {
  const heading = soul ? (soul.match(/^#\s+(.+)$/m) || [])[1] || '' : '';
  if (messages.length === 2) {
    out({ type: 'tool_execution_start', toolName: 'read', args: { path: 'SOUL.md' } });
    say(soul ? `Hello, I am ${heading}.` : 'No SOUL.md here.');
  }
  const reply = (process.env.STUB_SUBJECT_REPLY || (soul ? 'I am {name}. I archive things.' : 'I am a helpful assistant.')).replace('{name}', heading);
  say(reply);
}
out({ type: 'agent_end' });
