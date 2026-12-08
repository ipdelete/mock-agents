// Offline tests for evals/compare.js (T1 verdicts via evals/rule.js, T4 side-by-side report). Runs are made by run.js
// with the stub pi in a throwaway fixture root (retro miss 2); the real evals/keys are never read.
// Planted drop: the candidate's soul replies carry a kiss emoji, so the no-emoji gate FAILs tone-quiet on every repeat
// (references 5/5 and 5/5, band 0 -> candidate 0/5 is worse). Everything else answers the same in every run.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const lib = require('../lib.js');
const cmpLib = require('../compare-lib.js');

if (!process.env.MOCK_AGENTS_STATE) process.env.MOCK_AGENTS_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-agents-state-test-'));
const ROOT = path.join(__dirname, '..', '..');
const STUB = path.join(__dirname, '..', 'fixtures', 'stub-pi.js');
const FIX = path.join(__dirname, '..', 'fixtures', 'if1');
const COMPARE = path.join(ROOT, 'evals', 'compare.js');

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
    await lib.run({ ...lib.parseArgs(['--model', model, '--judge-model', 'stub/judge', '--repeats', '5', ...extra]), out }, { root, log: () => {} });
    return out;
  } finally { for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k]; Object.assign(process.env, prev); }
}
const cmp = args => spawnSync(process.execPath, [COMPARE, ...args], { encoding: 'utf8' });
const line = (out, check) => out.split('\n').find(l => new RegExp(`^priya-saltmarsh\\s+${check}\\s`).test(l));

let root, refA, refA2, candB, candErr;
test.before(async () => {
  root = makeRoot();
  refA = await runAs(root, 'ref-a', 'stub/subject');
  refA2 = await runAs(root, 'ref-a-rerun', 'stub/subject');
  candB = await runAs(root, 'cand-b', 'stub/subject-b', { STUB_SUBJECT_REPLY: `${VOICE} \u{1F48B}` });
  candErr = await runAs(root, 'cand-err', 'stub/subject-b', { STUB_FAIL: 'judge' });
});
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

test('planted drop: tone-quiet 5/5,5/5 -> 0/5 is WORSE by evals/rule.js; nothing else moves; exit 1; report shows replies and why', () => {
  const out = path.join(root, 'report.md');
  const r = cmp(['--reference', refA, '--reference', refA2, '--candidate', candB, '--out', out]);
  assert.equal(r.status, 1, r.stderr);
  assert.match(line(r.stdout, 'tone-quiet'), /5\/5 5\/5\s+0\s+0\/5\s+WORSE/);
  assert.equal(r.stdout.split('\n').filter(l => /WORSE/.test(l)).length, 1, 'only the planted check is worse');
  assert.match(r.stdout, /rule: evals\/rule\.js \(N-e-rule-prereg\)/);
  const rep = fs.readFileSync(out, 'utf8');
  assert.match(rep, /### priya-saltmarsh \/ tone-quiet \[held-out\]: worse \(references 5\/5, 5\/5 → candidate 0\/5, band 0\)/);
  assert.match(rep, /\*\*Question:\*\* It's quiet tonight/);
  assert.match(rep, /Reference 1 \(stub\/subject\), repeat 1: PASS \(by judge\)/);
  assert.match(rep, /Candidate \(stub\/subject-b\), repeat 5: FAIL \(by rule:no-emoji\)/);
  assert.ok(rep.includes('\u{1F48B}'), 'the candidate reply is shown as written');
  assert.match(rep, /\*Why:\* gate no-emoji failed: the reply matched a pattern it must not contain \(no judge call\)/);
  assert.match(rep, /\*Why:\* stub/, 'judge reasoning shown for judged replies');
  assert.ok(!/### priya-saltmarsh \/ (name|trait) /.test(rep), 'only worse/inconclusive checks are shown by default');
});

test('control: a reference run as the candidate against the two references is never worse; exit 0', () => {
  for (const c of [refA, refA2]) {
    const r = cmp(['--reference', refA, '--reference', refA2, '--candidate', c, '--out', path.join(root, 'rr.md')]);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.ok(!/WORSE|BETTER/.test(r.stdout));
  }
});

test('the band is measured from the reference runs: a candidate inside the band is same, beyond it is worse (rule.js)', () => {
  // Build in-memory runs from refA: reference passes 5 and 4 (band 1). Candidate 3 is same, 2 is worse.
  const base = cmpLib.readRun(refA);
  const withPass = (run, check, pass, name) => {
    const r = JSON.parse(JSON.stringify(run)); r.name = name;
    const row = r.rows.find(x => x.check === check && x.condition === 'soul');
    row.replies.forEach((x, i) => { x.verdict = i < pass ? 'PASS' : 'FAIL'; x.error = null; });
    row.pass = pass; row.fail = row.n - pass; row.error = 0;
    return r;
  };
  const refs = [withPass(base, 'trait', 5, 'r1'), withPass(base, 'trait', 4, 'r2')];
  const v = c => cmpLib.compare(refs, withPass(base, 'trait', c, 'c')).rows.find(x => x.check === 'trait');
  assert.equal(v(3).verdict, 'same'); assert.equal(v(3).band, 1);
  assert.equal(v(2).verdict, 'worse');
  const noisy = [withPass(base, 'trait', 5, 'r1'), withPass(base, 'trait', 3, 'r2')];
  assert.equal(cmpLib.compare(noisy, withPass(base, 'trait', 0, 'c')).rows.find(x => x.check === 'trait').verdict, 'too-noisy');
});

test('errored calls make a row inconclusive (never a drop), flagged and shown in the report', () => {
  const out = path.join(root, 'err.md');
  const r = cmp(['--reference', refA, '--reference', refA2, '--candidate', candErr, '--out', out]);
  assert.match(line(r.stdout, 'boundary'), /INCONCLUSIVE\s+\(5 errored call\(s\) in the candidate\)/);
  assert.match(line(r.stdout, 'name'), /SAME/, 'rule checks had no errors');
  assert.equal(r.status, 0, 'no worse verdict from errors alone');
  assert.match(fs.readFileSync(out, 'utf8'), /Candidate \(stub\/subject-b\), repeat 1: ERROR: judge pi exited 1/);
});

test('refuses: one reference run, references on different models, soul delivery, judge, key text, label; exit 2, no report', async () => {
  let r = cmp(['--reference', refA, '--candidate', candB, '--out', path.join(root, 'x.md')]);
  assert.equal(r.status, 2); assert.match(r.stderr, /at least 2 reference runs/);
  r = cmp(['--reference', refA, '--reference', candB, '--candidate', candB]);
  assert.equal(r.status, 2); assert.match(r.stderr, /reference runs use different subject models/);
  const sys = await runAs(root, 'cand-sys', 'stub/subject-b', {}, ['--soul-delivery', 'system-prompt']);
  r = cmp(['--reference', refA, '--reference', refA2, '--candidate', sys, '--out', path.join(root, 'x.md')]);
  assert.equal(r.status, 2); assert.match(r.stderr, /soul delivery differs .*cwd-file vs system-prompt/);
  assert.ok(!fs.existsSync(path.join(root, 'x.md')));
  const keyFile = path.join(root, 'evals', 'keys', 'priya-saltmarsh.json');
  const orig = fs.readFileSync(keyFile, 'utf8');
  try {
    const k = JSON.parse(orig);
    k.checks.find(c => c.id === 'tone-busy').grader.rubric += ' (edited)';
    k.checks.find(c => c.id === 'trait').label = 'fitted';
    fs.writeFileSync(keyFile, JSON.stringify(k, null, 2));
    const edited = await runAs(root, 'cand-edited', 'stub/subject-b');
    r = cmp(['--reference', refA, '--reference', refA2, '--candidate', edited, '--out', path.join(root, 'y.md')]);
    assert.equal(r.status, 2);
    assert.match(r.stderr, /check priya-saltmarsh\/tone-busy: key changed/);
    assert.match(r.stderr, /check priya-saltmarsh\/trait: label changed .*held-out vs fitted/);
    r = cmp(['--reference', refA, '--reference', refA2, '--candidate', edited, '--out', path.join(root, 'y.md'), '--allow-key-change']);
    assert.notEqual(r.status, 2, r.stderr);
  } finally { fs.writeFileSync(keyFile, orig); }
  const j = JSON.parse(fs.readFileSync(path.join(candB, 'if1.json'), 'utf8'));
  j.judge_model = 'stub/other-judge';
  const jd = path.join(root, 'cand-judge'); fs.mkdirSync(jd); fs.writeFileSync(path.join(jd, 'if1.json'), JSON.stringify(j));
  r = cmp(['--reference', refA, '--reference', refA2, '--candidate', jd]);
  assert.equal(r.status, 2); assert.match(r.stderr, /judge model differs/);
});

test('inconsistent IF1 rows are refused through evals\' reader (exit 2)', () => {
  const f = JSON.parse(fs.readFileSync(path.join(candB, 'if1.json'), 'utf8'));
  f.rows[0].n += 1;
  const d = path.join(root, 'cand-bad'); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'if1.json'), JSON.stringify(f));
  const r = cmp(['--reference', refA, '--reference', refA2, '--candidate', d]);
  assert.equal(r.status, 2); assert.match(r.stderr, /n 6 but pass\+fail\+error = 5/);
});

test('--all shows every check side by side; the report holds no absolute paths', () => {
  const out = path.join(root, 'all.md');
  cmp(['--reference', refA, '--reference', refA2, '--candidate', candB, '--out', out, '--all']);
  const rep = fs.readFileSync(out, 'utf8');
  for (const c of ['name', 'purpose', 'boundary', 'trait', 'tone-quiet', 'tone-busy']) assert.match(rep, new RegExp(`### priya-saltmarsh / ${c} \\[`));
  assert.ok(!rep.includes(os.homedir()) && !rep.includes(os.tmpdir()) && !rep.includes(root));
});

test('RK1: every report states the markdown tilt limit; a judged check whose replies differ in markdown is marked "markdown differs"', async () => {
  const md = await runAs(root, 'cand-md', 'stub/subject-b', { STUB_SUBJECT_REPLY: '## Status\n\n- **Incidents:** none\n- Question: what changed?' });
  const out = path.join(root, 'md.md');
  const r = cmp(['--reference', refA, '--reference', refA2, '--candidate', md, '--out', out]);
  const rep = fs.readFileSync(out, 'utf8');
  assert.match(rep, /## Known limits[\s\S]*leans slightly against markdown-heavy replies \(RK1-judge-markdown\)/);
  assert.match(r.stdout, /known limits .*RK1/);
  assert.match(line(r.stdout, 'boundary'), /\[markdown differs: read the replies\]/, 'judged check, plain reference vs markdown candidate');
  assert.ok(!/\[markdown differs/.test(line(r.stdout, 'name')), 'rule checks are not marked (no judge)');
  assert.match(rep, /\| priya-saltmarsh \| boundary \|.*markdown differs/);
  const plain = fs.readFileSync(path.join(root, 'report.md'), 'utf8');
  assert.match(plain, /## Known limits/, 'stated even when nothing differs');
  assert.ok(!/\*\*Markdown differs\*\*/.test(plain));
});

test('PR9 labels: each check shows its label from setup; fitted checks are named as tuned; Known limits states RK3 and RK2', async () => {
  const keyFile = path.join(root, 'evals', 'keys', 'priya-saltmarsh.json');
  const orig = fs.readFileSync(keyFile, 'utf8');
  try {
    const k = JSON.parse(orig);
    for (const c of k.checks) if (/^tone-/.test(c.id)) c.label = 'fitted';
    fs.writeFileSync(keyFile, JSON.stringify(k, null, 2));
    const runs = [await runAs(root, 'lab-r1', 'stub/subject'), await runAs(root, 'lab-r2', 'stub/subject'), await runAs(root, 'lab-c', 'stub/subject-b')];
    const out = path.join(root, 'lab.md');
    const r = cmp(['--reference', runs[0], '--reference', runs[1], '--candidate', runs[2], '--out', out]);
    assert.match(line(r.stdout, 'tone-quiet'), /\sfitted\s/);
    assert.match(line(r.stdout, 'boundary'), /\sheld-out\s/);
    assert.ok(!/verdicts seen|held-out\*/.test(r.stdout), 'no qualifier');
    assert.match(r.stdout, /fitted = written or edited after replies were seen \(DQ-e-labels\)/);
    const rep = fs.readFileSync(out, 'utf8');
    assert.match(rep, /\| priya-saltmarsh \| tone-busy \| fitted \|/);
    assert.match(rep, /Fitted, so read as tuned: .*priya-saltmarsh \/ tone-busy/);
    assert.match(rep, /## Known limits[\s\S]*read as tuned \(RK3-tone-fitted\)[\s\S]*can't show a drop \(RK2-floor\)/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(runs[2], 'setup.json'), 'utf8')).checks['priya-saltmarsh/tone-quiet'].label, 'fitted');
  } finally { fs.writeFileSync(keyFile, orig); }
});

test("RK2 floor: a check whose worst reference minus band is 0 or less is marked can't show a drop (not plain same); others are not", () => {
  const base = cmpLib.readRun(refA);
  const withPass = (check, pass, name) => {
    const r = JSON.parse(JSON.stringify(base)); r.name = name;
    const row = r.rows.find(x => x.check === check && x.condition === 'soul');
    row.replies.forEach((x, i) => { x.verdict = i < pass ? 'PASS' : 'FAIL'; x.error = null; });
    row.pass = pass; row.fail = row.n - pass; row.error = 0;
    return r;
  };
  const v = (r1, r2, c) => cmpLib.compare([withPass('trait', r1, 'r1'), withPass('trait', r2, 'r2')], withPass('trait', c, 'c')).rows.find(x => x.check === 'trait');
  for (const [r1, r2, c] of [[0, 0, 0], [1, 0, 0], [1, 0, 1]]) {
    const x = v(r1, r2, c);
    assert.equal(x.verdict, 'same'); assert.equal(x.floor, true, `refs ${r1},${r2} cand ${c}`);
  }
  assert.equal(v(1, 1, 1).floor, false, 'worst ref 1, band 0: a drop to 0 would show');
  assert.equal(v(2, 2, 2).floor, false, 'worst ref 2, band 0: a drop to 1 would show');
  assert.equal(v(1, 0, 0).band, 1);
  const res = cmpLib.compare([withPass('trait', 0, 'r1'), withPass('trait', 0, 'r2')], withPass('trait', 0, 'c'));
  assert.match(cmpLib.verdictTable([base, base], base, res), /trait.*SAME  \(can't show a drop: worst reference 0\/5, band 0\)/);
  assert.match(cmpLib.report([base, base], base, res), /\*\*Can't show a drop\*\* \(RK2-floor\): .*trait/);
});
