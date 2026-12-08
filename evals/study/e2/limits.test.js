// Limit tests for IF1 option E2 (list of checks, several tone probes, rule gates). Offline, own fixture root.
// Run:  node --test evals/study/e2/limits.test.js      (IF1_RESULTS=<rows.json> to check another prototype's rows)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadKeys, cases, grade, rows, fromV1 } = require('./proto.js');

const ROOT = path.join(__dirname, 'fixture-root');
const REPO = path.join(__dirname, '..', '..', '..');

test('range: two tone probes per soul, each its own case with its own id', () => {
  const cs = cases(loadKeys(ROOT));
  assert.deepEqual(cs.filter((c) => c.kind === 'tone').map((c) => c.check), ['tone-quiet', 'tone-busy']);
  assert.equal(cs.length, 6);
});

test('range: a rule gate fails a reply without calling the judge (emoji cannot pass the quiet probe)', () => {
  let judged = 0;
  const quiet = cases(loadKeys(ROOT)).find((c) => c.check === 'tone-quiet');
  assert.deepEqual(grade(quiet, 'All quiet here 😊', () => { judged++; return 'PASS'; }), { verdict: 'FAIL', by: 'rule:no-emoji' });
  assert.equal(judged, 0);
  assert.deepEqual(grade(quiet, '23:40. Quiet. Copy.', () => 'PASS'), { verdict: 'PASS', by: 'judge' });
});

test('red_when: unlabelled checks (fitted vs held-out) and duplicate ids are refused', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'if1-e2-'));
  try {
    fs.mkdirSync(path.join(tmp, 'evals', 'keys'), { recursive: true });
    const k = JSON.parse(fs.readFileSync(path.join(ROOT, 'evals/keys/priya-saltmarsh.json'), 'utf8'));
    const write = (x) => fs.writeFileSync(path.join(tmp, 'evals/keys/priya-saltmarsh.json'), JSON.stringify(x));
    write({ ...k, checks: k.checks.map((c, i) => (i === 0 ? { ...c, label: undefined } : c)) });
    assert.throws(() => loadKeys(tmp), /label fitted or held-out/);
    write({ ...k, checks: [...k.checks, k.checks[0]] });
    assert.throws(() => loadKeys(tmp), /unique/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('red_when: a harness that reads only the fixed four check names (0368a8d run.js) cannot see tone-*: E2 needs check ids as data', () => {
  const fixedFour = ['name', 'purpose', 'boundary', 'trait'];
  const seen = cases(loadKeys(ROOT)).filter((c) => fixedFour.includes(c.check));
  assert.equal(seen.length, 4, 'a fixed-four harness silently drops both tone probes');
});

test('control: the real 0368a8d keys convert to E2 with the four old checks unchanged (read-only)', () => {
  const { execFileSync } = require('node:child_process');
  for (const f of fs.readdirSync(path.join(REPO, 'evals', 'keys'))) {
    const v1 = JSON.parse(execFileSync('git', ['-C', REPO, 'show', `0368a8d:evals/keys/${f}`], { encoding: 'utf8' }));
    const v2 = fromV1(v1);
    for (const c of v2.checks) {
      assert.equal(c.question, v1.evals[c.id].question);
      assert.deepEqual(c.grader.any ?? c.grader.rubric, v1.evals[c.id].rule?.any ?? v1.evals[c.id].rubric);
    }
  }
});

test('result rows: per soul x check-id x condition x model, with replies and grader for the side-by-side report', () => {
  const input = process.env.IF1_RESULTS ? require('../../if1-read.js').readIF1(JSON.parse(fs.readFileSync(process.env.IF1_RESULTS, 'utf8'))) : rows([
    { soul: 'priya-saltmarsh', check: 'tone-quiet', kind: 'tone', condition: 'soul', model: 'A', repeat: 1, reply: 'Quiet. Copy.', verdict: 'PASS', by: 'judge' },
  ]);
  for (const r of input) {
    for (const k of ['soul', 'check', 'condition', 'model', 'pass', 'n', 'replies']) assert.ok(k in r, k);
    assert.equal(r.replies.length, r.n, 'one reply per call');
  }
});
