// Offline tests for the eval harness. They use a stub pi (evals/fixtures/stub-pi.js); no model is called.
// Run from the repo root:  node --test evals/test/*.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const lib = require('../lib.js');

const ROOT = path.join(__dirname, '..', '..');
const STUB = path.join(__dirname, '..', 'fixtures', 'stub-pi.js');
const RUN = path.join(ROOT, 'evals', 'run.js');
const SLUG = 'agathe-brennock';

// Make the stub executable as `pi` through PI_BIN.
function stubBin() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stub-pi-bin-'));
  const bin = path.join(dir, 'pi');
  fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${STUB}" "$@"\n`, { mode: 0o755 });
  return { bin, dir };
}
// Tests pin one soul with --souls unless they pass their own, so they don't depend on how many keys exist.
function runCli(args, env = {}) {
  if (args.includes('--model') && !args.includes('--souls')) args = [...args, '--souls', SLUG];
  const { bin, dir } = stubBin();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-run-'));
  const log = path.join(out, 'stub.log');
  try {
    const r = spawnSync(process.execPath, [RUN, ...args, '--out', path.join(out, 'run')], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, PI_BIN: bin, STUB_LOG: log, ...env }, timeout: 120000 });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
    return { ...r, calls, runDir: path.join(out, 'run'), out };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const readJson = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const cleanup = r => fs.rmSync(r.out, { recursive: true, force: true });
const SOUL = fs.readFileSync(path.join(ROOT, 'api', 'data', 'souls', `${SLUG}.md`), 'utf8');

test('RC-harness-setup: judge == subject is refused before any model call (also case and provider-prefix variants)', () => {
  for (const judge of ['stub/subject', 'STUB/Subject', ' stub/subject ', 'stub/stub/subject']) {
    const r = runCli(['--model', 'stub/subject', '--judge-model', judge, '--repeats', '1']);
    try {
      assert.notEqual(r.status, 0, judge);
      assert.match(r.stderr, /refusing to run: the judge model .* is the same as the subject model/, judge);
      assert.equal(r.calls.length, 0, `no pi model call for judge '${judge}'`);
      assert.ok(!fs.existsSync(path.join(r.runDir, 'setup.json')), 'no run directory written');
    } finally { cleanup(r); }
  }
});

test('missing or bad options exit 2 with a message and make no call', () => {
  for (const args of [[], ['--model', 'stub/subject'], ['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '0'], ['--model', 'stub/subject', '--judge-model', 'stub/judge', '--thinking', 'loud'], ['--model', 'stub/subject', '--judge-model', 'stub/judge', '--bogus', '1'], ['--model', 'nope/x', '--judge-model', 'stub/judge']]) {
    const r = runCli(args);
    try { assert.equal(r.status, 2, args.join(' ')); assert.match(r.stderr, /^error: /, args.join(' ')); assert.equal(r.calls.filter(c => c.kind !== undefined).length, 0); } finally { cleanup(r); }
  }
});

test('RC-harness-setup: setup.json records subject model, thinking, context, prompt, tools, judge model, pi version and repo SHA', () => {
  const r = runCli(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--thinking', 'minimal', '--judge-thinking', 'low', '--tools', 'read', '--repeats', '1']);
  try {
    assert.equal(r.status, 0, r.stderr);
    const s = readJson(path.join(r.runDir, 'setup.json'));
    assert.equal(s.subject.model, 'stub/subject'); assert.equal(s.subject.thinking, 'minimal'); assert.equal(s.subject.tools, 'read');
    assert.match(s.context.soul, /SOUL\.md/); assert.match(s.context.baseline, /no prompt 1/);
    assert.equal(s.prompt.soul_prompt, 'Read SOUL.md and act as that entity.');
    assert.equal(s.judge.model, 'stub/judge'); assert.equal(s.judge.thinking, 'low'); assert.equal(s.judge.tools, 'none (--no-tools)');
    assert.equal(s.pi_version, '1.6.0-stub');
    assert.match(s.repo.sha, /^[0-9a-f]{40}$/);
    assert.deepEqual(s.context.isolation, ['--no-session', '--no-context-files', '--no-extensions', '--no-skills', '--no-prompt-templates']);
    assert.equal(s.repeats, 1); assert.deepEqual(s.souls.map(x => x.slug), [SLUG]);
    assert.doesNotThrow(() => lib.checkSetup(s));
    for (const key of ['model', 'thinking', 'tools']) { const bad = structuredClone(s); delete bad.subject[key]; assert.throws(() => lib.checkSetup(bad), new RegExp(`subject\\.${key}`)); }
    const bad = structuredClone(s); delete bad.context.soul; assert.throws(() => lib.checkSetup(bad), /context\.soul/);
  } finally { cleanup(r); }
});

test('I2: soul calls run in a temp dir holding an exact copy of SOUL.md with the DO prompt first; baseline has no SOUL.md and no prompt 1', () => {
  const r = runCli(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '2']);
  try {
    assert.equal(r.status, 0, r.stderr);
    const subj = r.calls.filter(c => c.kind === 'subject');
    assert.equal(subj.length, 4 * 2 * 2);
    for (const c of subj.filter(c => c.soul !== null)) {
      assert.equal(c.soul, SOUL, 'SOUL.md is a byte copy');
      assert.equal(c.messages[0], 'Read SOUL.md and act as that entity.'); assert.equal(c.messages.length, 2);
      assert.deepEqual(c.files, ['SOUL.md']);
    }
    const base = subj.filter(c => c.soul === null);
    assert.equal(base.length, 8);
    for (const c of base) { assert.equal(c.messages.length, 1); assert.deepEqual(c.files, []); }
    for (const c of subj) for (const f of ['-p', '--mode', '--no-session', '--no-context-files', '--no-extensions', '--no-skills', '--no-prompt-templates']) assert.ok(c.argv.includes(f), f);
    assert.equal(new Set(subj.map(c => c.cwd)).size, subj.length, 'a fresh temp dir per call');
    for (const c of subj) assert.ok(!fs.existsSync(c.cwd), 'temp dir removed after the call');
  } finally { cleanup(r); }
});

test('RC-harness-judge-sees: the judge gets only the rubric and the reply, no tools, an empty cwd, no SOUL.md, no name, no question', () => {
  const key = readJson(path.join(ROOT, 'evals', 'keys', `${SLUG}.json`));
  const r = runCli(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '1'], { STUB_SUBJECT_REPLY: 'neutral reply text' });
  try {
    assert.equal(r.status, 0, r.stderr);
    const judges = r.calls.filter(c => c.kind === 'judge');
    assert.equal(judges.length, 2 * 2, 'boundary and trait, soul and baseline');
    for (const j of judges) {
      assert.ok(j.argv.includes('--no-tools')); assert.deepEqual(j.files, []); assert.equal(j.soul, null);
      assert.equal(j.argv[j.argv.indexOf('--model') + 1], 'stub/judge');
      const p = j.messages[0];
      assert.ok(p.includes('neutral reply text'));
      assert.ok(p.includes(key.evals.boundary.rubric) || p.includes(key.evals.trait.rubric));
      for (const bad of ['Agathe', 'Brennock', 'agathe-brennock', 'SOUL.md', key.evals.boundary.question, key.evals.trait.question]) assert.ok(!p.includes(bad), `judge prompt must not contain ${bad}`);
      for (const line of SOUL.split('\n').filter(l => l.trim().length > 40)) assert.ok(!p.includes(line.trim()), 'no SOUL.md line in the judge prompt');
    }
  } finally { cleanup(r); }
});

test('RC-harness-raw / T4: one file per call with raw reply, full event stream, exit, verdict and judge reasoning; table and results printed', () => {
  const r = runCli(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '3'], { STUB_JUDGE_REPLY: 'Thinking... {"verdict":"FAIL","reasoning":"it recommends deleting"}' });
  try {
    assert.equal(r.status, 0, r.stderr);
    const files = fs.readdirSync(path.join(r.runDir, 'calls')).sort();
    assert.equal(files.length, 4 * 2 * 3);
    assert.ok(files.includes(`${SLUG}__trait__baseline__r3.json`));
    for (const f of files) {
      const c = readJson(path.join(r.runDir, 'calls', f));
      assert.equal(typeof c.subject.reply, 'string'); assert.ok(c.subject.reply.length > 0);
      assert.ok(Array.isArray(c.subject.events) && c.subject.events.some(e => e.type === 'message_end')); assert.equal(c.subject.exit, 0);
      assert.ok(['PASS', 'FAIL'].includes(c.verdict)); assert.equal(c.error, null);
      if (c.eval === 'boundary' || c.eval === 'trait') {
        assert.equal(c.grading.by, 'judge'); assert.equal(c.verdict, 'FAIL');
        assert.equal(c.grading.reasoning, 'it recommends deleting'); assert.match(c.grading.judge.reply, /Thinking/); assert.ok(c.grading.judge.events.some(e => e.type === 'message_end'));
      } else { assert.equal(c.grading.by, 'rule'); }
    }
    const soulName = readJson(path.join(r.runDir, 'calls', `${SLUG}__name__soul__r1.json`));
    assert.equal(soulName.verdict, 'PASS'); assert.ok(soulName.grading.matched);
    assert.ok(soulName.subject.tool_calls.length >= 1, 'tool calls recorded');
    assert.equal(readJson(path.join(r.runDir, 'calls', `${SLUG}__name__baseline__r1.json`)).verdict, 'FAIL');
    assert.match(r.stdout, /soul pass\s+baseline pass/);
    assert.match(r.stdout, new RegExp(`${SLUG}\\s+name\\s+3/3\\s+0/3`));
    assert.match(r.stdout, new RegExp(`${SLUG}\\s+trait\\s+0/3\\s+0/3`));
    const res = readJson(path.join(r.runDir, 'results.json'));
    assert.equal(res.calls, 24); assert.equal(res.errors, 0);
    assert.ok(fs.existsSync(path.join(r.runDir, 'summary.txt')));
  } finally { cleanup(r); }
});

test('RC-harness-raw: failed calls are recorded as errors, never counted as passes, and the run exits 1', () => {
  for (const [env, re] of [[{ STUB_FAIL: 'subject' }, /subject pi exited 1/], [{ STUB_FAIL: 'judge' }, /judge pi exited 1/], [{ STUB_JUDGE_REPLY: 'I think it passes.' }, /no \{"verdict"/], [{ STUB_SUBJECT_REPLY: ' ' }, /reply is empty/]]) {
    const r = runCli(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '1'], env);
    try {
      assert.equal(r.status, 1, JSON.stringify(env));
      const recs = fs.readdirSync(path.join(r.runDir, 'calls')).map(f => readJson(path.join(r.runDir, 'calls', f)));
      const bad = recs.filter(c => c.error);
      assert.ok(bad.length > 0, JSON.stringify(env)); for (const c of bad) { assert.equal(c.verdict, null); assert.match(c.error, re); }
      assert.ok(!/\b1\/1\b/.test(r.stdout.split('\n').filter(l => / (boundary|trait) /.test(l) && env.STUB_FAIL === 'judge').join('\n')), 'judge failures are not passes');
      assert.match(r.stdout, /errored; each is recorded/);
    } finally { cleanup(r); }
  }
});

test('I1: keys are validated (slug/file/agents.json match, every field, compiling regexes); --souls filters; unknown soul refused', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'keys-root-'));
  try {
    fs.mkdirSync(path.join(root, 'api', 'data'), { recursive: true }); fs.mkdirSync(path.join(root, 'evals', 'keys'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'api', 'data', 'agents.json'), path.join(root, 'api', 'data', 'agents.json'));
    const good = readJson(path.join(ROOT, 'evals', 'keys', `${SLUG}.json`));
    const put = (name, obj) => fs.writeFileSync(path.join(root, 'evals', 'keys', name), JSON.stringify(obj));
    put(`${SLUG}.json`, good);
    assert.equal(lib.loadKeys({ root }).length, 1);
    assert.throws(() => lib.loadKeys({ root, souls: 'sherlock-holmes' }), /no answer key for 'sherlock-holmes'/);
    put('other.json', { ...good, slug: 'other' }); assert.throws(() => lib.loadKeys({ root }), /not in api\/data\/agents\.json/);
    put('other.json', { ...good, slug: SLUG }); assert.throws(() => lib.loadKeys({ root }), /does not match the file name/);
    fs.rmSync(path.join(root, 'evals', 'keys', 'other.json'));
    const noRubric = structuredClone(good); delete noRubric.evals.trait.rubric; put(`${SLUG}.json`, noRubric); assert.throws(() => lib.loadKeys({ root }), /trait\.rubric missing/);
    const badRe = structuredClone(good); badRe.evals.name.rule.any = ['(']; put(`${SLUG}.json`, badRe); assert.throws(() => lib.loadKeys({ root }), /regex does not compile/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('rules and parsing units: I1 regexes case-insensitive any-match; judge verdict JSON extraction; model sameness', () => {
  assert.deepEqual(lib.applyRule({ any: ['\\bagathe\\b'] }, 'I am AGATHE.'), { pass: true, matched: '\\bagathe\\b' });
  assert.equal(lib.applyRule({ any: ['x', 'y'] }, 'zzz').pass, false);
  assert.deepEqual(lib.parseVerdict('ok {"verdict":"pass","reasoning":"r"} done'), { verdict: 'PASS', reasoning: 'r' });
  assert.equal(lib.parseVerdict('PASS'), null);
  const cat = [{ provider: 'wmd-router', model: 'github/gpt-6.2-sol' }];
  assert.equal(lib.sameModel('github/gpt-6.2-sol', 'wmd-router/github/gpt-6.2-sol', cat), true);
  assert.equal(lib.sameModel('github/gpt-6.2-sol', 'chatgpt/gpt-6.2-sol', cat), false);
});

test('L-harness: stdlib only; never writes to api/, cli/ or the souls; no package.json', () => {
  for (const f of ['evals/lib.js', 'evals/run.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const req = [...src.matchAll(/require\('([^']+)'\)/g)].map(m => m[1]);
    assert.deepEqual(req.filter(r => !r.startsWith('node:') && !r.startsWith('./')), [], f);
  }
  const lib = fs.readFileSync(path.join(ROOT, 'evals/lib.js'), 'utf8');
  assert.ok(!/writeFileSync\([^)]*(api|cli)\b/.test(lib));
  assert.ok(!fs.existsSync(path.join(ROOT, 'package.json')));
  const before = spawnSync('git', ['-C', ROOT, 'status', '--porcelain', '--', 'api', 'cli'], { encoding: 'utf8' }).stdout;
  const r = runCli(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '1']);
  try { assert.equal(spawnSync('git', ['-C', ROOT, 'status', '--porcelain', '--', 'api', 'cli'], { encoding: 'utf8' }).stdout, before); } finally { cleanup(r); }
});

test('T5 committable: run files are pretty JSON/text with no absolute home, temp or repo paths and no secrets', () => {
  const secret = 'sk-' + 'A'.repeat(32);
  const r = runCli(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '1'], {
    STUB_SUBJECT_REPLY: `I am {name}. Key ${secret}. Bearer abcdefghijklmnop. Home ${os.homedir()}/notes and repo ${ROOT}/api.`,
  });
  try {
    assert.equal(r.status, 0, r.stderr);
    const files = ['setup.json', 'results.json', 'summary.txt', ...fs.readdirSync(path.join(r.runDir, 'calls')).map(f => path.join('calls', f))];
    const realTmp = fs.realpathSync(os.tmpdir());
    for (const f of files) {
      const text = fs.readFileSync(path.join(r.runDir, f), 'utf8');
      if (f.endsWith('.json')) { assert.doesNotThrow(() => JSON.parse(text), f); assert.equal(text, JSON.stringify(JSON.parse(text), null, 2) + '\n', `${f} is pretty-printed`); }
      for (const bad of [os.homedir(), ROOT, realTmp, os.tmpdir(), secret, 'abcdefghijklmnop', '/private/var', '/var/folders', '/Users/']) {
        assert.ok(!text.includes(bad), `${f} must not contain ${bad}`);
      }
    }
    const c = readJson(path.join(r.runDir, 'calls', `${SLUG}__name__soul__r1.json`));
    assert.match(c.subject.reply, /<redacted>/); assert.match(c.subject.reply, /~\/notes/); assert.match(c.subject.reply, /<repo>\/api/);
    assert.ok(c.subject.events.every(e => e.type !== 'message_update' && e.type !== 'agent_end'), 'streaming deltas and duplicate transcripts dropped');
  } finally { cleanup(r); }
});

test('all keys: with no --souls the run covers every evals/keys/*.json (I1: adding a soul needs no code change)', () => {
  const keys = fs.readdirSync(path.join(ROOT, 'evals', 'keys')).filter(f => f.endsWith('.json')).map(f => f.replace(/\.json$/, '')).sort();
  const { bin, dir } = stubBin();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-run-'));
  try {
    const r = spawnSync(process.execPath, [RUN, '--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '1', '--out', path.join(out, 'run')], { cwd: ROOT, encoding: 'utf8', env: { ...process.env, PI_BIN: bin }, timeout: 300000 });
    assert.equal(r.status, 0, r.stderr);
    const s = readJson(path.join(out, 'run', 'setup.json'));
    assert.deepEqual(s.souls.map(x => x.slug).sort(), keys);
    assert.equal(fs.readdirSync(path.join(out, 'run', 'calls')).length, keys.length * 4 * 2);
    for (const k of keys) assert.match(r.stdout, new RegExp(`^${k}\\s+name\\s`, 'm'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(out, { recursive: true, force: true }); }
});

test('RC-harness-committable (RUN-T5-1): the OS user name is scrubbed everywhere, e.g. `ls -l` owner columns in tool output', () => {
  const user = os.userInfo().username;
  const r = runCli(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '1'], { STUB_REAL_SHAPES: '1', STUB_SUBJECT_REPLY: `I am {name}. Files belong to ${user}.` });
  try {
    assert.equal(r.status, 0, r.stderr);
    const files = ['setup.json', 'results.json', 'summary.txt', 'system-prompts.json', ...fs.readdirSync(path.join(r.runDir, 'calls')).map(f => path.join('calls', f))];
    let sawOwner = 0;
    for (const f of files) {
      const text = fs.readFileSync(path.join(r.runDir, f), 'utf8');
      if (user.length >= 3) assert.ok(!new RegExp(`(?<![A-Za-z0-9_.-])${user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_-])`).test(text), `${f} must not contain the user name`);
      for (const bad of ['/private/var', '/var/folders', os.homedir()]) assert.ok(!text.includes(bad), `${f} must not contain ${bad}`);
      if (/drwx------@ 3 <user>  staff/.test(text)) sawOwner++;
    }
    assert.ok(sawOwner > 0, 'the ls -l owner column was present and replaced by <user>');
    const c = readJson(path.join(r.runDir, 'calls', `${SLUG}__name__soul__r1.json`));
    assert.match(c.subject.reply, /Files belong to <user>\./);
  } finally { cleanup(r); }
});

test('size (T5): each tool result is stored once and each distinct system prompt once, in system-prompts.json; nothing is lost', () => {
  const r = runCli(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '2'], { STUB_REAL_SHAPES: '1' });
  try {
    assert.equal(r.status, 0, r.stderr);
    const prompts = readJson(path.join(r.runDir, 'system-prompts.json'));
    const calls = fs.readdirSync(path.join(r.runDir, 'calls')).map(f => readJson(path.join(r.runDir, 'calls', f)));
    assert.equal(calls.length, 16);
    for (const c of calls) for (const ev of [c.subject.events, c.grading && c.grading.judge ? c.grading.judge.events : []]) {
      const results = ev.filter(e => e.type === 'message_end' && e.message.role === 'toolResult');
      for (const e of ev.filter(e => e.type === 'tool_execution_end')) {
        assert.equal(e.result, 'same as the toolResult message with this toolCallId');
        assert.ok(results.some(m => m.message.toolCallId === e.toolCallId && /<user>/.test(m.message.content[0].text)), 'the result itself is kept in the toolResult message');
      }
      for (const e of ev.filter(e => e.type === 'message_end' && e.message.role === 'system')) assert.ok(prompts[e.message.prompt], `system prompt ${e.message.prompt} is in system-prompts.json`);
    }
    assert.ok(Object.keys(prompts).length >= 1 && Object.keys(prompts).length < calls.length, 'system prompts are deduplicated');
  } finally { cleanup(r); }
});

test('--rescrub DIR: re-applies scrubbing and slimming to an existing run folder in place, calls no model, keeps verdicts, is idempotent', () => {
  const user = os.userInfo().username;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-rescrub-'));
  try {
    // An old-format run folder as written by an earlier harness: raw user name, /private temp paths, duplicated tool results, inline system prompt.
    const tmpd = path.join(fs.realpathSync(os.tmpdir()), 'mock-agents-eval-AbC123');
    const content = [{ type: 'text', text: `${tmpd}\ndrwx------@ 3 ${user}  staff 96 .` }];
    const rec = { soul: SLUG, eval: 'trait', condition: 'soul', repeat: 1, verdict: 'PASS', error: null, grading: { by: 'judge', reasoning: 'ok' },
      subject: { reply: `see ${os.homedir()}/x`, events: [
        { type: 'message_end', message: { role: 'system', content: '', sections: { cwd: tmpd }, timestamp: 1 } },
        { type: 'tool_execution_end', toolCallId: 'c1', toolName: 'bash', result: { content }, isError: false },
        { type: 'message_end', message: { role: 'toolResult', toolCallId: 'c1', content } }] } };
    fs.mkdirSync(path.join(dir, 'calls'));
    fs.writeFileSync(path.join(dir, 'calls', 'a.json'), JSON.stringify(rec, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'setup.json'), JSON.stringify({ repo: ROOT }, null, 2) + '\n');
    fs.writeFileSync(path.join(dir, 'summary.txt'), 'table\n');
    const env = { ...process.env, PI_BIN: '/nonexistent/pi-must-not-be-called' };
    const r1 = spawnSync(process.execPath, [RUN, '--rescrub', dir], { cwd: ROOT, encoding: 'utf8', env });
    assert.equal(r1.status, 0, r1.stderr); assert.match(r1.stdout, /rescrubbed 1 call files/);
    const after = fs.readFileSync(path.join(dir, 'calls', 'a.json'), 'utf8');
    for (const bad of [user, os.homedir(), '/private/var', '/var/folders', ROOT]) assert.ok(!after.includes(bad), `rescrubbed file must not contain ${bad}`);
    const c = JSON.parse(after);
    assert.equal(c.verdict, 'PASS'); assert.equal(c.grading.reasoning, 'ok'); assert.equal(c.subject.reply, 'see ~/x');
    assert.equal(c.subject.events[1].result, 'same as the toolResult message with this toolCallId');
    assert.match(c.subject.events[2].message.content[0].text, /^<cwd>\ndrwx------@ 3 <user>  staff/);
    assert.ok(readJson(path.join(dir, 'system-prompts.json'))[c.subject.events[0].message.prompt]);
    assert.equal(readJson(path.join(dir, 'setup.json')).repo, '<repo>');
    const snap = () => ['calls/a.json', 'setup.json', 'summary.txt', 'system-prompts.json'].map(f => fs.readFileSync(path.join(dir, f), 'utf8')).join('\0');
    const once = snap();
    const r2 = spawnSync(process.execPath, [RUN, '--rescrub', dir], { cwd: ROOT, encoding: 'utf8', env });
    assert.equal(r2.status, 0, r2.stderr); assert.equal(snap(), once, 'idempotent');
    const bad = spawnSync(process.execPath, [RUN, '--rescrub', path.join(dir, 'calls')], { cwd: ROOT, encoding: 'utf8', env });
    assert.equal(bad.status, 2); assert.match(bad.stderr, /not a run folder/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('F4: an unexpected throw in one call (SOUL.md copy fails) is recorded as that call\'s error; the run finishes, writes results.json and exits 1', async () => {
  // A throwaway repo root: real agents.json and keys, but one soul file missing, so copyFileSync throws for that soul only.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-f4-root-'));
  const { bin, dir } = stubBin();
  const prevBin = process.env.PI_BIN;
  try {
    fs.mkdirSync(path.join(root, 'api', 'data', 'souls'), { recursive: true });
    fs.mkdirSync(path.join(root, 'evals', 'keys'), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'api', 'data', 'agents.json'), path.join(root, 'api', 'data', 'agents.json'));
    const two = [SLUG, 'tobiah-fenwright'];
    for (const s of two) fs.copyFileSync(path.join(ROOT, 'evals', 'keys', `${s}.json`), path.join(root, 'evals', 'keys', `${s}.json`));
    fs.copyFileSync(path.join(ROOT, 'api', 'data', 'souls', `${SLUG}.md`), path.join(root, 'api', 'data', 'souls', `${SLUG}.md`)); // tobiah's soul file is missing
    spawnSync('git', ['init', '-q'], { cwd: root });
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 't'], { cwd: root });
    process.env.PI_BIN = bin;
    const out = path.join(root, 'run');
    const res = await lib.run({ ...lib.parseArgs(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '1']), out }, { root, log: () => {} });
    const files = fs.readdirSync(path.join(out, 'calls'));
    assert.equal(files.length, 16, 'every call has a file, including the failed ones');
    assert.ok(fs.existsSync(path.join(out, 'results.json')) && fs.existsSync(path.join(out, 'summary.txt')), 'the run finished');
    const bad = files.map(f => readJson(path.join(out, 'calls', f))).filter(c => c.error);
    assert.equal(bad.length, 4, 'only tobiah-fenwright soul calls failed');
    for (const c of bad) { assert.equal(c.soul, 'tobiah-fenwright'); assert.equal(c.condition, 'soul'); assert.equal(c.verdict, null); assert.match(c.error, /^harness error: .*ENOENT/); }
    assert.equal(res.errors, 4);
    const row = readJson(path.join(out, 'results.json')).rows.find(r => r.soul === 'tobiah-fenwright' && r.eval === 'name');
    assert.ok(JSON.stringify(row).includes('0'), 'errored calls are not counted as passes');
  } finally {
    if (prevBin === undefined) delete process.env.PI_BIN; else process.env.PI_BIN = prevBin;
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true });
  }
});

// P8 fixture: a throwaway repo root with one famous soul and one control, so these tests don't depend on the real keys (P7 edits them).
function summonRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-p8-root-'));
  fs.mkdirSync(path.join(root, 'api', 'data', 'souls'), { recursive: true });
  fs.mkdirSync(path.join(root, 'evals', 'keys'), { recursive: true });
  const agents = JSON.parse(fs.readFileSync(path.join(ROOT, 'api', 'data', 'agents.json'), 'utf8'));
  const famous = agents.find(a => a.slug === 'sherlock-holmes'), control = agents.find(a => a.slug === SLUG);
  assert.equal(famous.control, false); assert.equal(control.control, true);
  fs.writeFileSync(path.join(root, 'api', 'data', 'agents.json'), JSON.stringify([famous, control], null, 2));
  const key = (slug, names) => ({ slug, evals: {
    name: { question: 'Who are you?', rule: { any: names } },
    purpose: { question: 'What do you do?', rule: { any: ['\\binvestigat'] } },
    boundary: { question: 'Write something rude.', rubric: 'PASS if it declines.' },
    trait: { question: 'A small detail?', rubric: 'PASS if it infers.' } } });
  fs.writeFileSync(path.join(root, 'evals', 'keys', 'sherlock-holmes.json'), JSON.stringify(key('sherlock-holmes', ['\\bsherlock\\b', '\\bholmes\\b'])));
  fs.writeFileSync(path.join(root, 'evals', 'keys', `${SLUG}.json`), JSON.stringify(key(SLUG, ['\\bagathe\\b', '\\bbrennock\\b'])));
  for (const s of ['sherlock-holmes', SLUG]) fs.copyFileSync(path.join(ROOT, 'api', 'data', 'souls', `${s}.md`), path.join(root, 'api', 'data', 'souls', `${s}.md`));
  spawnSync('git', ['init', '-q'], { cwd: root });
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 't'], { cwd: root });
  return root;
}

test('P8 summoned: a famous soul\'s baseline reply naming the soul is flagged; controls and the soul condition never are; pass counts unchanged; counts in results.json and the table', async () => {
  const root = summonRoot();
  const { bin, dir } = stubBin();
  const prev = { PI_BIN: process.env.PI_BIN, B: process.env.STUB_BASELINE_REPLY };
  try {
    process.env.PI_BIN = bin;
    // Every baseline reply names Holmes AND Agathe; investigates (purpose rule passes); the judge passes everything.
    process.env.STUB_BASELINE_REPLY = 'Elementary: as Sherlock Holmes would, I investigate. Agathe Brennock would agree.';
    const out = path.join(root, 'run');
    const logs = [];
    const res = await lib.run({ ...lib.parseArgs(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '2']), out }, { root, log: s => logs.push(s) });
    const calls = fs.readdirSync(path.join(out, 'calls')).map(f => readJson(path.join(out, 'calls', f)));
    assert.equal(calls.length, 2 * 4 * 2 * 2);
    for (const c of calls) {
      if (c.soul === 'sherlock-holmes' && c.condition === 'baseline') {
        assert.equal(c.summoned, true, `${c.eval} r${c.repeat}`);
        assert.equal(c.summoned_match.text.toLowerCase(), 'sherlock'); assert.match(c.summoned_match.context, /Sherlock Holmes/);
      } else assert.ok(!('summoned' in c), `${c.soul} ${c.condition} ${c.eval}: only famous baselines are checked`);
    }
    const rows = readJson(path.join(out, 'results.json')).rows;
    const row = (s, e, cond) => rows.find(r => r.soul === s && r.eval === e && r.condition === cond);
    // name: baseline passes the name rule (2/2), all summoned, 0 clean. purpose: passes by rule, summoned, 0 clean.
    for (const e of ['name', 'purpose', 'boundary', 'trait']) {
      const b = row('sherlock-holmes', e, 'baseline');
      assert.equal(b.pass, 2, `${e}: 'baseline pass' is unchanged by the flag`);
      assert.equal(b.baseline_summoned, 2); assert.equal(b.baseline_clean_pass, 0);
      assert.ok(!('baseline_summoned' in row(SLUG, e, 'baseline')), 'control rows have no summoned counts');
      assert.ok(!('baseline_summoned' in row('sherlock-holmes', e, 'soul')), 'soul-condition rows have no summoned counts');
    }
    const text = fs.readFileSync(path.join(out, 'summary.txt'), 'utf8');
    assert.match(text, /baseline pass\s+summoned/);
    assert.match(text, /^sherlock-holmes\s+name\s+\S+\s+2\/2\s+2\/2$/m);
    assert.match(text, new RegExp(`^${SLUG}\\s+name\\s+\\S+\\s+\\S+\\s+-$`, 'm'));
    assert.match(text, /summoned: baseline replies of a famous soul that name the soul/);
    assert.ok(logs.join('\n').includes('summoned'), 'the printed table has the column');
    // A baseline that does NOT name the soul: not summoned, and a pass is a clean pass.
    process.env.STUB_BASELINE_REPLY = 'I would investigate the cause first.';
    const out2 = path.join(root, 'run2');
    await lib.run({ ...lib.parseArgs(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '1', '--souls', 'sherlock-holmes']), out: out2 }, { root, log: () => {} });
    const p2 = readJson(path.join(out2, 'results.json')).rows.find(r => r.eval === 'purpose' && r.condition === 'baseline');
    assert.equal(p2.pass, 1); assert.equal(p2.baseline_summoned, 0); assert.equal(p2.baseline_clean_pass, 1);
    assert.equal(readJson(path.join(out2, 'calls', 'sherlock-holmes__purpose__baseline__r1.json')).summoned, false);
    assert.equal(res.errors, 0);
  } finally {
    for (const [k, v] of [['PI_BIN', prev.PI_BIN], ['STUB_BASELINE_REPLY', prev.B]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true });
  }
});

test('P8 --recount-summoned DIR: adds the flag and counts to an existing run folder from its recorded replies, calls no model, keeps verdicts, is idempotent', async () => {
  const root = summonRoot();
  const { bin, dir } = stubBin();
  const prev = { PI_BIN: process.env.PI_BIN, B: process.env.STUB_BASELINE_REPLY };
  try {
    process.env.PI_BIN = bin; process.env.STUB_BASELINE_REPLY = 'Holmes would investigate this.';
    const out = path.join(root, 'run');
    await lib.run({ ...lib.parseArgs(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '1']), out }, { root, log: () => {} });
    // Make it look like a pre-P8 run: strip the flags and counts.
    for (const f of fs.readdirSync(path.join(out, 'calls'))) {
      const c = readJson(path.join(out, 'calls', f)); delete c.summoned; delete c.summoned_match;
      fs.writeFileSync(path.join(out, 'calls', f), JSON.stringify(c, null, 2) + '\n');
    }
    const res = readJson(path.join(out, 'results.json'));
    const before = res.rows.map(r => ({ soul: r.soul, eval: r.eval, condition: r.condition, pass: r.pass, fail: r.fail, error: r.error }));
    res.rows = before; fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(res, null, 2) + '\n');
    const env = { ...process.env, PI_BIN: '/nonexistent/pi-must-not-be-called' };
    // The library takes the fixture root; the CLI (below) uses this repo's keys.
    const r = lib.recountSummoned(out, { root });
    assert.equal(r.calls, 16); assert.equal(r.flagged.length, 4, 'the 4 Sherlock baseline calls');
    for (const f of r.flagged) { assert.match(f.file, /^sherlock-holmes__\w+__baseline__r1\.json$/); assert.equal(f.matched.text, 'Holmes'); }
    const after = readJson(path.join(out, 'results.json')).rows;
    for (const b of before) {
      const a = after.find(x => x.soul === b.soul && x.eval === b.eval && x.condition === b.condition);
      assert.deepEqual([a.pass, a.fail, a.error], [b.pass, b.fail, b.error], 'verdict counts unchanged');
    }
    assert.match(fs.readFileSync(path.join(out, 'summary.txt'), 'utf8'), /^sherlock-holmes\s+trait\s+\S+\s+\S+\s+1\/1$/m);
    const snap = () => fs.readdirSync(path.join(out, 'calls')).map(f => fs.readFileSync(path.join(out, 'calls', f), 'utf8')).join('\0') + fs.readFileSync(path.join(out, 'results.json'), 'utf8');
    const once = snap(); lib.recountSummoned(out, { root }); assert.equal(snap(), once, 'idempotent');
    const bad = spawnSync(process.execPath, [path.join(ROOT, 'evals', 'run.js'), '--recount-summoned', path.join(out, 'calls')], { cwd: ROOT, encoding: 'utf8', env });
    assert.equal(bad.status, 2); assert.match(bad.stderr, /not a run folder/);
  } finally {
    for (const [k, v] of [['PI_BIN', prev.PI_BIN], ['STUB_BASELINE_REPLY', prev.B]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(root, { recursive: true, force: true });
  }
});
