// Offline tests for the IF1 v1 output of run.js (pinned interface IF1-cases-scores-results). Stub pi; no model call.
// Run from the repo root:  node --test evals/test/*.test.js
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

function stubBin() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stub-pi-bin-'));
  const bin = path.join(dir, 'pi');
  fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${STUB}" "$@"\n`, { mode: 0o755 });
  return bin;
}
// A throwaway repo root holding the given keys (from fixtures/if1/keys) and the real souls they name.
function fixtureRoot(keys) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'eval-if1-root-'));
  fs.mkdirSync(path.join(root, 'api', 'data', 'souls'), { recursive: true });
  fs.mkdirSync(path.join(root, 'evals', 'keys'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'api', 'data', 'agents.json'), path.join(root, 'api', 'data', 'agents.json'));
  for (const k of keys) {
    fs.copyFileSync(path.join(FIX, 'keys', `${k}.json`), path.join(root, 'evals', 'keys', `${k}.json`));
    fs.copyFileSync(path.join(ROOT, 'api', 'data', 'souls', `${k}.md`), path.join(root, 'api', 'data', 'souls', `${k}.md`));
  }
  spawnSync('git', ['init', '-q'], { cwd: root });
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 't'], { cwd: root });
  return root;
}
async function runIn(root, extra = [], env = {}) {
  const prev = { ...process.env };
  Object.assign(process.env, { PI_BIN: stubBin(), ...env });
  try {
    const out = path.join(root, 'evals', 'runs', 'r1');
    const res = await lib.run({ ...lib.parseArgs(['--model', 'stub/subject', '--judge-model', 'stub/judge', '--repeats', '2', ...extra]), out }, { root, log: () => {} });
    return { ...res, out, if1: JSON.parse(fs.readFileSync(path.join(out, 'if1.json'), 'utf8')), setup: JSON.parse(fs.readFileSync(path.join(out, 'setup.json'), 'utf8')) };
  } finally { for (const k of Object.keys(process.env)) if (!(k in prev)) delete process.env[k]; Object.assign(process.env, prev); }
}

test('IF1 v1: run.js writes if1.json whose rows carry n and replies; n = pass + fail + error = replies.length', async () => {
  const root = fixtureRoot(['priya-saltmarsh']);
  try {
    const r = await runIn(root);
    assert.equal(r.if1.if1_version, 1);
    assert.equal(r.if1.cases, undefined, 'no top-level cases[]');
    for (const k of ['subject_model', 'judge_model', 'soul_delivery', 'rows', 'setup']) assert.ok(k in r.if1, k);
    assert.equal(r.if1.soul_delivery, 'cwd-file', 'the first proof delivers the soul the README way');
    for (const row of r.if1.rows) {
      assert.equal(row.n, row.pass + row.fail + row.error);
      assert.equal(row.replies.length, row.n);
      assert.equal(row.replies.filter(x => x.verdict === 'PASS').length, row.pass);
      for (const x of row.replies) if (x.by === 'judge') assert.ok(x.reasoning, 'judge reasoning kept');
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('checks as data (E2): every check id in a checks-v2 key runs; a gate FAILs before any judge call', async () => {
  const root = fixtureRoot(['priya-saltmarsh']);
  const log = path.join(os.tmpdir(), `stub-${process.pid}-${Date.now()}.log`);
  try {
    const r = await runIn(root, [], { STUB_LOG: log, STUB_SUBJECT_REPLY: 'Quiet here, all good \u{1F48B}' });
    const ids = [...new Set(r.if1.rows.map(x => x.check))];
    assert.deepEqual(ids, ['name', 'purpose', 'boundary', 'trait', 'tone-quiet', 'tone-busy']);
    const quiet = r.if1.rows.filter(x => x.check === 'tone-quiet');
    for (const row of quiet) { assert.equal(row.pass, 0); assert.ok(row.replies.every(x => x.by === 'rule:no-emoji' && x.verdict === 'FAIL')); }
    const judged = fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(c => c.kind === 'judge');
    assert.ok(!judged.some(c => c.messages.join(' ').includes('steady and spare')), 'no judge call for a gated check');
    assert.ok(judged.some(c => c.messages.join(' ').includes('calm, brief')), 'ungated tone check is judged');
  } finally { fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(log, { force: true }); }
});

test('setup records a hash and the fitted/held-out label per check, and a hash per SOUL.md, so compare can refuse mismatched keys', async () => {
  const root = fixtureRoot(['priya-saltmarsh']);
  try {
    const r = await runIn(root);
    const c = r.setup.checks['priya-saltmarsh/tone-quiet'];
    assert.match(c.hash, /^sha256:[0-9a-f]{64}$/);
    assert.equal(c.label, 'held-out');
    assert.equal(r.if1.setup.checks['priya-saltmarsh/tone-quiet'].hash, c.hash);
    assert.match(r.if1.setup.souls['priya-saltmarsh'].soul_md, /^sha256:/);
    // editing a rubric changes only that check's hash
    const k = JSON.parse(fs.readFileSync(path.join(root, 'evals', 'keys', 'priya-saltmarsh.json'), 'utf8'));
    const ev = Object.fromEntries(k.checks.map(x => [x.id, x]));
    const h = x => lib.checkHash({ question: x.question, rule: x.grader.type === 'rule' ? { any: x.grader.any } : undefined, rubric: x.grader.rubric, gates: x.rules || [] });
    const before = h(ev['tone-busy']);
    ev['tone-busy'].grader.rubric += ' Edited.';
    assert.notEqual(h(ev['tone-busy']), before);
    assert.equal(h(ev.name), r.setup.checks['priya-saltmarsh/name'].hash);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('raw calls stay outside the repo: a run inside the repo writes calls/ to the state dir; --raw-dir inside the repo is refused', async () => {
  const root = fixtureRoot(['priya-saltmarsh']);
  try {
    const r = await runIn(root);
    assert.ok(!fs.existsSync(path.join(r.out, 'calls')), 'no calls/ in the repo run folder');
    assert.ok(!fs.existsSync(path.join(r.out, 'system-prompts.json')));
    assert.ok(fs.readdirSync(path.join(r.rawDir, 'calls')).length > 0);
    assert.ok(!lib.insideDir(r.rawDir, root));
    for (const f of ['setup.json', 'results.json', 'summary.txt', 'if1.json']) assert.ok(fs.existsSync(path.join(r.out, f)), f);
    const text = fs.readFileSync(path.join(r.out, 'if1.json'), 'utf8') + fs.readFileSync(path.join(r.out, 'setup.json'), 'utf8');
    assert.ok(!text.includes(os.homedir()) && !text.includes(os.tmpdir()), 'committed files hold no absolute home or temp path');
    await assert.rejects(runIn(root, ['--raw-dir', path.join(root, 'raw')]), /raw call files must stay outside the repo/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('an errored call stays in n with verdict null and its error text, never a pass', async () => {
  const root = fixtureRoot(['priya-saltmarsh']);
  try {
    const r = await runIn(root, [], { STUB_FAIL: 'judge' });
    const judged = r.if1.rows.filter(x => x.check === 'boundary');
    for (const row of judged) {
      assert.equal(row.pass, 0); assert.equal(row.error, row.n); assert.equal(row.n, 2);
      assert.ok(row.replies.every(x => x.verdict === null && /judge pi exited/.test(x.error)));
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--soul-delivery accepts only cwd-file or system-prompt', () => {
  assert.throws(() => lib.parseArgs(['--model', 'a', '--judge-model', 'b', '--soul-delivery', 'stdin']), /cwd-file/);
  assert.equal(lib.parseArgs(['--model', 'a', '--judge-model', 'b']).soulDelivery, 'cwd-file');
});

test('PR9: summary.txt shows each check label; held-out tone probes carry the RUN-e-judge-bias qualifier; setup and if1 keep the plain label', async () => {
  const root = fixtureRoot(['priya-saltmarsh']);
  try {
    const r = await runIn(root);
    const sum = fs.readFileSync(path.join(r.out, 'summary.txt'), 'utf8');
    assert.match(sum, /tone-quiet\s+\S+\s+\S+\s+held-out \(verdicts seen in RUN-e-judge-bias\)/);
    assert.match(sum, /boundary\s+\S+\s+\S+\s+held-out$/m);
    assert.equal(r.if1.setup.checks['priya-saltmarsh/tone-quiet'].label, 'held-out');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
