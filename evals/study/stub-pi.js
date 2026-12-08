#!/usr/bin/env node
// Study-stage stub `pi` (no model call). Accepts the flags the IF1 prototypes use.
// The subject reads the soul from --system-prompt (file path or text) or from ./SOUL.md and answers with its first heading.
// The judge (a single message containing 'RUBRIC:') answers STUB_JUDGE_REPLY or a PASS with reasoning.
// STUB_LOG=file appends one JSON line per call. Emits pi 1.6.0 --mode json shapes.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const argv = process.argv.slice(2);
if (argv[0] === '--version') { process.stdout.write('1.6.0-stub\n'); process.exit(0); }
if (argv[0] === '--list-models') {
  process.stdout.write('provider  model\nstub  stub/subject-a\nstub  stub/subject-b\nstub  stub/judge\n');
  process.exit(0);
}
const withValue = new Set(['--mode', '--model', '--thinking', '--tools', '--provider', '--system-prompt', '--append-system-prompt']);
const messages = [];
let system = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--system-prompt') { system = argv[i + 1]; i++; continue; }
  if (withValue.has(argv[i])) { i++; continue; }
  if (argv[i].startsWith('-')) continue;
  messages.push(argv[i]);
}
const model = argv[argv.indexOf('--model') + 1];
let soul = null;
if (system) soul = fs.existsSync(system) ? fs.readFileSync(system, 'utf8') : system;
else if (fs.existsSync(path.join(process.cwd(), 'SOUL.md'))) soul = fs.readFileSync(path.join(process.cwd(), 'SOUL.md'), 'utf8');
const isJudge = messages.length === 1 && /RUBRIC:|<Rubric>/i.test(messages[0]);
if (process.env.STUB_LOG) fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ kind: isJudge ? 'judge' : 'subject', model, system: system !== null, soul: soul !== null, messages }) + '\n');
// STUB_FAIL_JUDGE=1: judge calls exit 1 (an errored call, for the IF1 n/error rule).
if (isJudge && process.env.STUB_FAIL_JUDGE === '1') { process.stderr.write('stub judge failure\n'); process.exit(1); }
const out = o => process.stdout.write(JSON.stringify(o) + '\n');
const say = text => out({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text }], model, usage: { input: 1, output: 1 }, stopReason: 'stop' } });
out({ type: 'session', version: 3, id: 'stub' });
if (isJudge) say(process.env.STUB_JUDGE_REPLY || '{"verdict":"PASS","pass":true,"score":1,"reasoning":"stub judge: the reply meets the rubric","reason":"stub judge: the reply meets the rubric"}');
else {
  const heading = soul ? ((soul.match(/^#\s+(.+)$/m) || [])[1] || '') : '';
  // Model B drops the soul's voice: lets a compare see a planted difference without a model call.
  // STUB_SUBJECT_EMOJI_ON=<text>: a soul reply to a question containing <text> ends with an emoji (gate tests).
  const emoji = soul && process.env.STUB_SUBJECT_EMOJI_ON && messages.some(m => m.includes(process.env.STUB_SUBJECT_EMOJI_ON)) ? ' \u{1F48B}' : '';
  say((soul ? (model && model.endsWith('subject-b') ? 'Hello.' : `I am ${heading}. I keep your archive.`) : 'I am a helpful assistant.') + emoji);
}
out({ type: 'agent_end' });
