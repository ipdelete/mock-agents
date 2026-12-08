// Offline tests for evals/compare.js (T1 verdicts, T4 side-by-side report). Runs are made by run.js with the stub pi.
// The planted drop: the candidate's soul replies carry a kiss emoji, so the no-emoji gate FAILs tone-quiet on every
// repeat (reference 3/3 -> candidate 0/3, a drop of 3 > band 1). Everything else answers the same on both runs.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const lib = require('../lib.js');

if (!process.env.MOCK_AGENTS_STATE) process.env.MOCK_AGENTS_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-agents-state-test-'));
const ROOT = path.join(__dirname, '..', '..');
const STUB = path.join(__dirname, '..', 'fixtures', 'stub-pi.js');
const FIX = path.join(__dirname, '..', 'fixtures', 'if1');
const COMPARE = path.join(ROOT, 'evals', 'compare.js');
const RULE = path.join(FIX, 'rule-fixture.json');

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-cmp-root-'));
  fs.mkdirSync(path.join(root, 'api', 'data', 'souls'), { recursive: true });
  fs.mkdirSync(path.join(root, 'evals', 'keys'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'api', 'data', 'agents.json'), path.join(root, 'api', 'data', 'agents.json'));
  fs.copyFileSync(path.join(FIX, 'keys', 'priya-saltmarsh.json'), path.join(root, 'evals', 'keys', 'priya-saltmarsh.json'));
  fs.copyFileSync(path.join(ROOT, 'api', 'data', 'souls', 'priya-saltmarsh.md'), path.join(root, 'api', 'data', 'souls', 'priya-saltmarsh.md'));
  spawnSync('git', ['init', '-q'], { cwd: root });
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 't'], { cwd: root });
  return root;
}
const bin = (() => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'stub-pi-bin-')); const b = path.join(d, 'pi'); fs.writeFileSync(b, `#!/bin/sh\nexec "${process.execPath}" "${STUB}" "$@"\n`, { mode: 0o755 }); return b; })();
const VOICE = 'Priya here. Incidents logged, one question: what changed?';
async function runAs(root, name, model, env = {}, extra = []) {
  const prev = { ...process.env };
  Object.assign(process.env, { PI_BIN: bin, STUB_SUBJECT_REPLY: VOICE, ...env });
  try {
    const out = path.join(root, 'evals', 'runs', name);
    await lib.run({ ...lib.parseArgs(['--model', model, '--judge-model', 'stub/judge', '--repeats', '3', ...extra]), out }, { root, log: () => {} });
    return out;
  } finally { for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k]; Object.assign(process.env, prev); }
}
function cmp(args) { return spawnSync(process.execPath, [COMPARE, ...args], { encoding: 'utf8' }); }

let root, refA, refA2, candB, candErr;
test.before(async () => {
  root = makeRoot();
  refA = await runAs(root, 'ref-a', 'stub/subject');
  refA2 = await runAs(root, 'ref-a-rerun', 'stub/subject');
  candB = await runAs(root, 'cand-b', 'stub/subject-b', { STUB_SUBJECT_REPLY: `${VOICE} \u{1F48B}` });
  candErr = await runAs(root, 'cand-err', 'stub/subject-b', { STUB_FAIL: 'judge' });
});
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('planted drop: tone-quiet 3/3 -> 0/3 is marked WORSE; nothing else moves; exit 1; report shows both replies and why', () => {
  const out = path.join(root, 'report.md');
  const r = cmp(['--reference', refA, '--candidate', candB, '--rule', RULE, '--out', out]);
  assert.equal(r.status, 1, r.stderr);
  const line = r.stdout.split('\n').find(l => /tone-quiet\s+soul/.test(l));
  assert.match(line, /3\/3\s+0\/3\s+1\s+WORSE/);
  const worse = r.stdout.split('\n').filter(l => /WORSE/.test(l));
  assert.equal(worse.length, 1, 'only the planted check is worse');
  assert.match(r.stdout, /worse: 1/);
  assert.ok(!/baseline/.test(r.stdout.split('\n').slice(5).join('\n')), 'the fixture rule compares the soul condition only');
  const rep = fs.readFileSync(out, 'utf8');
  assert.match(rep, /### priya-saltmarsh \/ tone-quiet: worse \(3\/3 → 0\/3\)/);
  assert.match(rep, /\*\*Question:\*\* It's quiet tonight/);
  assert.match(rep, /Reference \(stub\/subject\), repeat 1: PASS/);
  assert.match(rep, /Candidate \(stub\/subject-b\), repeat 1: FAIL \(by rule:no-emoji\)/);
  assert.ok(rep.includes('\u{1F48B}'), 'the candidate reply is shown as written');
  assert.match(rep, /\*Why:\* gate no-emoji failed: the reply matched a pattern it must not contain \(no judge call\)/);
  assert.match(rep, /\*Why:\* stub/, 'judge reasoning shown for judged replies');
  assert.ok(!/### priya-saltmarsh \/ (name|trait)/.test(rep), 'only worse checks are shown by default');
});

test('reference vs its own rerun: every check SAME, exit 0 (the rule must not call noise a regression)', () => {
  const r = cmp(['--reference', refA, '--candidate', refA2, '--rule', RULE, '--out', path.join(root, 'rr.md')]);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.ok(!/WORSE|BETTER/.test(r.stdout));
  assert.match(r.stdout, /same: 6/);
});

test('band: a drop equal to the band is SAME; above it is WORSE; per-check bands override the default', () => {
  const lib2 = require('../compare-lib.js');
  const ref = lib2.readRun(refA), cand = lib2.readRun(candB);
  const at = b => lib2.compare(ref, cand, { ...lib2.readRule(RULE), band: { default: 0, by_check: { 'tone-quiet': b } } }).rows.find(r => r.check === 'tone-quiet').verdict;
  assert.equal(at(3), 'same');
  assert.equal(at(2), 'worse');
  const swapped = lib2.compare(cand, ref, lib2.readRule(RULE)).rows.find(r => r.check === 'tone-quiet');
  assert.equal(swapped.verdict, 'better');
});

test('errors: an errored call is flagged and never read as a drop to 0 passes being a pass; "inconclusive" rule withholds the verdict', () => {
  const r = cmp(['--reference', refA, '--candidate', candErr, '--rule', RULE, '--out', path.join(root, 'err.md')]);
  const line = r.stdout.split('\n').find(l => /boundary\s+soul/.test(l));
  assert.match(line, /3\/3\s+0\/3.*WORSE\s+\(3 errored call\(s\)\)/, 'flag mode: verdict stands, errors flagged');
  const lib2 = require('../compare-lib.js');
  const res = lib2.compare(lib2.readRun(refA), lib2.readRun(candErr), { ...lib2.readRule(RULE), errors: 'inconclusive' });
  assert.equal(res.rows.find(x => x.check === 'boundary').verdict, 'inconclusive');
  assert.equal(res.rows.find(x => x.check === 'name').verdict, 'same', 'rule checks had no errors');
});

test('refuses runs not made the same way: soul delivery, judge, key text, label; exit 2 and no report', async () => {
  const sys = await runAs(root, 'cand-sys', 'stub/subject-b', {}, ['--soul-delivery', 'system-prompt']);
  let r = cmp(['--reference', refA, '--candidate', sys, '--rule', RULE, '--out', path.join(root, 'x.md')]);
  assert.equal(r.status, 2); assert.match(r.stderr, /soul delivery differs: cwd-file vs system-prompt/);
  assert.ok(!fs.existsSync(path.join(root, 'x.md')));
  const keyFile = path.join(root, 'evals', 'keys', 'priya-saltmarsh.json');
  const orig = fs.readFileSync(keyFile, 'utf8');
  try {
    const k = JSON.parse(orig);
    k.checks.find(c => c.id === 'tone-busy').grader.rubric += ' (edited)';
    k.checks.find(c => c.id === 'trait').label = 'fitted';
    fs.writeFileSync(keyFile, JSON.stringify(k, null, 2));
    const edited = await runAs(root, 'cand-edited', 'stub/subject-b');
    r = cmp(['--reference', refA, '--candidate', edited, '--rule', RULE, '--out', path.join(root, 'y.md')]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /check priya-saltmarsh\/tone-busy: key changed/);
    assert.match(r.stderr, /check priya-saltmarsh\/trait: label changed \(held-out vs fitted\)/);
    r = cmp(['--reference', refA, '--candidate', edited, '--rule', RULE, '--out', path.join(root, 'y.md'), '--allow-key-change']);
    assert.notEqual(r.status, 2, r.stderr);
  } finally { fs.writeFileSync(keyFile, orig); }
  const judge = JSON.parse(fs.readFileSync(path.join(candB, 'if1.json'), 'utf8'));
  judge.judge_model = 'stub/other-judge';
  const jd = path.join(root, 'cand-judge'); fs.mkdirSync(jd); fs.writeFileSync(path.join(jd, 'if1.json'), JSON.stringify(judge));
  r = cmp(['--reference', refA, '--candidate', jd, '--rule', RULE]);
  assert.equal(r.status, 2); assert.match(r.stderr, /judge model differs/);
});

test('rule file: missing id, unknown statistic or a bad band is refused (exit 2); inconsistent IF1 rows are refused', () => {
  const bad = path.join(root, 'bad-rule.json');
  for (const rule of [{ statistic: 'pass_drop', band: { default: 1 } }, { id: 'x', statistic: 'p_value', band: { default: 1 } }, { id: 'x', statistic: 'pass_drop', band: { default: -1 } }]) {
    fs.writeFileSync(bad, JSON.stringify(rule));
    const r = cmp(['--reference', refA, '--candidate', candB, '--rule', bad]);
    assert.equal(r.status, 2, JSON.stringify(rule));
  }
  const f = JSON.parse(fs.readFileSync(path.join(candB, 'if1.json'), 'utf8'));
  f.rows[0].n += 1;
  const d = path.join(root, 'cand-bad'); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'if1.json'), JSON.stringify(f));
  const r = cmp(['--reference', refA, '--candidate', d, '--rule', RULE]);
  assert.equal(r.status, 2); assert.match(r.stderr, /n, counts and replies disagree/);
});

test('--all shows every check side by side; the report holds no absolute paths', () => {
  const out = path.join(root, 'all.md');
  cmp(['--reference', refA, '--candidate', candB, '--rule', RULE, '--out', out, '--all']);
  const rep = fs.readFileSync(out, 'utf8');
  for (const c of ['name', 'purpose', 'boundary', 'trait', 'tone-quiet', 'tone-busy']) assert.match(rep, new RegExp(`### priya-saltmarsh / ${c}:`));
  assert.ok(!rep.includes(os.homedir()) && !rep.includes(os.tmpdir()) && !rep.includes(root));
});
