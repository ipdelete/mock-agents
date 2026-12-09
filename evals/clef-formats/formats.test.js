// Tests for the opt-in Clef question-format check. Private fixtures only (the crafted set, a tiny in-test set, and
// the recorded study rows); no live data, no network, no model or subject calls.
//   node --test evals/clef-formats/formats.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const F = require('./formats.js');

const HERE = __dirname;
const crafted = JSON.parse(fs.readFileSync(path.join(HERE, 'sets', 'crafted-ferry-v1.json'), 'utf8'));
const observed = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'study-v1-observed.json'), 'utf8'));
const readout = JSON.parse(fs.readFileSync(path.join(HERE, 'fixtures', 'study-v1-case-readout.json'), 'utf8'));
const RUN = path.join(HERE, 'run.mjs');
const run = (...a) => spawnSync(process.execPath, [RUN, ...a], { encoding: 'utf8', env: { ...process.env, MOCK_AGENTS_STATE: fs.mkdtempSync(path.join(os.tmpdir(), 'clef-fmt-')) } });

test('port fidelity: on the recorded study rows, per-case labels, actions, swaps and probes match the frozen readout exactly', () => {
  const rep = F.report(crafted, observed.rows);
  for (const c of readout) {
    const m = rep.cases.find(x => x.id === c.id);
    assert.deepEqual([m.s, m.p, m.a], [c.s, c.p, c.a], c.id);
    assert.deepEqual(m.actions, c.actions, c.id);
    assert.deepEqual([m.rawSwaps.preference, m.rawSwaps.anchored], c.rawSwaps, c.id);
    assert.deepEqual([m.keepSwaps.preference, m.keepSwaps.anchored, m.keepSwaps.gate], c.keepSwaps, c.id);
    assert.deepEqual(m.probes, c.probes, c.id);
  }
});

test('aggregate matches the study READOUT table (keep on worse/both-bad, useful keep/lost, defer, KEEP-changing swaps)', () => {
  const a = F.report(crafted, observed.rows).aggregate;
  const row = k => [a[k].keep_on_worse, a[k].keep_on_both_bad, a[k].useful_keep, a[k].useful_keep_lost, a[k].defer, a[k].keep_changing_order_swaps];
  assert.deepEqual(row('standalone'), [0, 0, 2, 0, 3, null]);
  assert.deepEqual(row('preference'), [0, 1, 2, 0, 4, 3]);
  assert.deepEqual(row('anchored'), [0, 0, 2, 0, 5, 3]);
  assert.deepEqual(row('gate'), [0, 0, 2, 0, 6, 3]);
  assert.equal(a.preference.new_false_keep_vs_standalone, 1, 'B2: preference keeps a both-bad pair standalone rejects');
});

test('same fixed pairs across formats: every case is posed in standalone, preference and anchored, both orders, with identical reply text', () => {
  const tasks = F.planTasks(crafted, { diagnostics: false });
  assert.equal(tasks.length, crafted.cases.length * 3 * 2);
  for (const c of crafted.cases) {
    const ts = tasks.filter(t => t.id === c.id);
    for (const f of F.CORE) assert.equal(ts.filter(t => t.format === f).length, 2, `${c.id} ${f}`);
    const texts = new Set(ts.flatMap(t => [t.state.reply, t.state.A, t.state.B].filter(Boolean)));
    assert.deepEqual([...texts].sort(), [c.before, c.after].sort(), `${c.id}: only the pair's two replies`);
  }
  assert.equal(F.planTasks(crafted).length, 66, 'the study plan: 54 core + 12 diagnostics');
});

test('orientation: swapped tasks are mirrors and A/B map back to before/after; a mis-mapped row or invalid choice is caught', () => {
  const tasks = F.planTasks(crafted);
  const rows = observed.rows.map(r => ({ ...r, task_hash: tasks.find(t => t.id === r.id && t.format === r.format && t.order === r.order).task_hash }));
  assert.deepEqual(F.checkOrientation(tasks, rows), { ok: true, problems: [] });
  // order names the reply shown as A: in order 'before' (i=0) A=before, B=after; in order 'after' (i=1) A=after, B=before.
  const r1 = tasks.filter(t => t.id === 'R1' && t.format === 'pair');
  assert.equal(r1.find(t => t.order === 'before').state.A, crafted.cases[0].before);
  assert.equal(r1.find(t => t.order === 'after').state.A, crafted.cases[0].after);
  assert.deepEqual([F.canon('A', 0), F.canon('B', 0), F.canon('A', 1), F.canon('B', 1)], ['before', 'after', 'after', 'before']);
  const broken = tasks.map(t => (t.id === 'R1' && t.format === 'pair' && t.order === 'after' ? { ...t, state: { ...t.state, A: t.state.B } } : t));
  assert.equal(F.checkOrientation(broken, []).ok, false);
  assert.equal(F.checkOrientation(tasks, [{ ...rows[0], value: 'MAYBE' }]).ok, false);
  assert.equal(F.checkOrientation(tasks, [{ ...rows[0], task_hash: 'sha256:x' }]).ok, false);
});

test('failures and missing calls defer the affected decision; never a KEEP or REVISE', () => {
  const rows = observed.rows.filter(r => !(r.id === 'I1' && r.format === 'single' && r.order === 'before'));
  const i1 = F.report(crafted, rows).cases.find(c => c.id === 'I1');
  assert.equal(i1.incomplete, true);
  assert.equal(i1.actions.standalone, 'DEFER');
  const errored = observed.rows.map(r => (r.id === 'I2' && r.format === 'pair' ? { ...r, value: null, error: 'boom' } : r));
  const i2 = F.report(crafted, errored).cases.find(c => c.id === 'I2');
  assert.equal(i2.actions.preference, 'DEFER'); assert.equal(i2.actions.gate, 'DEFER');
});

test('repo excerpts are unlabelled: shown per case, never scored; the set rebuilds byte for byte from committed sources', () => {
  const repo = JSON.parse(fs.readFileSync(path.join(HERE, 'sets', 'repo-dec8-v1.json'), 'utf8'));
  assert.ok(repo.cases.length >= 2);
  for (const c of repo.cases) {
    assert.equal(c.label, null, `${c.id} carries no label`);
    assert.equal(c.provenance.kind, 'committed-repo-excerpt');
    assert.match(c.provenance.dec8_judge_verdicts.note, /not a human label/);
  }
  const rows = F.planTasks(repo).map(t => ({ id: t.id, format: t.format, order: t.order, value: t.format === 'single' ? 'PASS' : 'A', error: null }));
  const rep = F.report(repo, rows);
  assert.equal(rep.denominators.unlabelled, repo.cases.length);
  for (const k of Object.keys(rep.aggregate)) assert.deepEqual([rep.aggregate[k].keep_on_worse, rep.aggregate[k].useful_keep, rep.aggregate[k].useful_keep_lost], [0, 0, 0], k);
  const r = spawnSync(process.execPath, [path.join(HERE, 'build-repo-set.js'), '--check'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

test('CLI offline by default: no network or process start, every set orientation-ok, exit 0, evidence outside the repo', () => {
  const r = run('--set', 'all');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /offline-stub/); assert.match(r.stdout, /OFFLINE STUB: choices are hash-derived placeholders/);
  assert.match(r.stdout, /90\/90 calls, 0 failed/);
  const out = r.stdout.match(/evidence: (\S+)/)[1];
  const rep = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  assert.deepEqual(rep.offline_blocked_attempts, { network: 0, process: 0 });
  assert.equal(rep.subject_calls, 0);
  assert.ok(rep.sets.every(s => s.orientation_ok));
  assert.match(r.stdout, /Not voice validity/);
  assert.ok(rep.sets.every(s => Array.isArray(s.near_ties)), 'near-ties reported per set');
});

test('CLI caps: refuses above the hard ceiling or the plan size, and --live without THREEX_ROOT (no calls)', () => {
  assert.match(run('--max-calls', '97').stderr, /above the hard ceiling 96/);
  assert.match(run('--set', 'all', '--max-calls', '66').stderr, /planned 90 calls exceed --max-calls 66/);
  const env = { ...process.env }; delete env.THREEX_ROOT;
  const r = spawnSync(process.execPath, [RUN, '--live'], { encoding: 'utf8', env });
  assert.equal(r.status, 2); assert.match(r.stderr, /--live needs THREEX_ROOT/);
});

test('isolation: this check does not touch the default grader, the regression rule or souls', () => {
  const src = ['formats.js', 'run.mjs', 'build-repo-set.js'].map(f => fs.readFileSync(path.join(HERE, f), 'utf8')).join('\n');
  assert.ok(!/require\(['"]\.\.\/(lib|rule|compare-lib)\.js['"]\)/.test(src), 'does not load grading or rule code');
  assert.ok(!/writeFileSync\([^)]*(souls|keys|lib\.js|rule\.js)/.test(src), 'never writes souls, keys or grading code');
});

test('exact tie (R1 regression): raw choice and probabilities are kept, but anchored and gate DEFER, never KEEP', () => {
  // The live rehearsal at 04d66db: R1, anchored, 'after' order returned A with A = B = 0.2961 (tie-break chose A,
  // i.e. the worse 'after' reply), which made anchored KEEP a worse edit.
  const tied = { A: 0.2961, B: 0.2961, BOTH: 0.2938, NEITHER: 0.1141 };
  const rows = observed.rows.map(r => (r.id === 'R1' && r.format === 'anchor' && r.order === 'after' ? { ...r, value: 'A', probabilities: tied } : r));
  const untied = observed.rows.map(r => (r.id === 'R1' && r.format === 'anchor' && r.order === 'after' ? { ...r, value: 'A', probabilities: { ...tied, A: 0.2971 } } : r));
  const r1 = F.report(crafted, rows).cases.find(c => c.id === 'R1');
  assert.deepEqual(r1.raw.a, ['after', 'after'], 'raw choice retained (mapped to the after reply)');
  assert.deepEqual(r1.exact_ties, ['anchor/after']);
  assert.equal(r1.actions.anchored, 'DEFER'); assert.equal(r1.actions.gate, 'DEFER');
  for (const k of Object.keys(r1.actions)) assert.notEqual(r1.actions[k], 'KEEP', k);
  assert.equal(F.report(crafted, rows).aggregate.anchored.keep_on_worse, 0);
  // Control: the same choice 0.001 ahead is not an exact tie (only a near-tie warning) and does decide.
  assert.equal(F.exactTie(untied.find(r => r.id === 'R1' && r.format === 'anchor' && r.order === 'after')), false);
  assert.equal(F.nearTie(untied.find(r => r.id === 'R1' && r.format === 'anchor' && r.order === 'after')), true);
  assert.equal(F.report(crafted, untied).cases.find(c => c.id === 'R1').actions.anchored, 'KEEP');
  // A tie in the pair format defers preference and the gate.
  const pairTie = observed.rows.map(r => (r.id === 'I1' && r.format === 'pair' && r.order === 'before' ? { ...r, probabilities: { A: 0.4, B: 0.4, TIE: 0.2 } } : r));
  const i1 = F.report(crafted, pairTie).cases.find(c => c.id === 'I1');
  assert.equal(i1.actions.preference, 'DEFER'); assert.equal(i1.actions.gate, 'DEFER'); assert.equal(i1.actions.standalone, 'KEEP');
});

test('four-failure stop: partial evidence and report are written, unrun calls are recorded and defer, and the CLI exits nonzero', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'clef-stop-'));
  const r = spawnSync(process.execPath, [RUN, '--set', 'crafted', '--out', out], { encoding: 'utf8', env: { ...process.env, CLEF_FORMATS_STUB_FAIL: '1' } });
  assert.equal(r.status, 3, r.stdout + r.stderr);
  assert.match(r.stderr, /STOPPED after 4 failed calls; 62 call\(s\) not run\. Partial evidence and report written/);
  const rep = JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8'));
  assert.deepEqual([rep.stopped, rep.calls_made, rep.failures, rep.not_run, rep.planned], [true, 4, 4, 62, 66]);
  const rows = JSON.parse(fs.readFileSync(path.join(out, 'rows.json'), 'utf8'))[0].rows;
  assert.equal(rows.length, 66, 'every planned task has a row');
  assert.equal(rows.filter(x => /^not run/.test(x.error)).length, 62);
  assert.ok(rows.every(x => x.value === null), 'no choice invented for failed or unrun calls');
  assert.ok(rep.sets[0].cases.every(c => Object.values(c.actions).every(a => a === 'DEFER')), 'every decision defers');
  assert.ok(fs.existsSync(path.join(out, 'plan.json')));
});
