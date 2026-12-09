// Contract tests for I-replay-evidence v1 (N-replay-contract v1): the flat wire, manifest binding, the batch protocol,
// and a cross-area test of assessment's reader in the same checkout. Private synthetic fixtures only;
// no network, git history, live data, or model calls.
//   node --test evals/replay/contract.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inputHash } = require('./manifest.js');
const { openWriter, toWire, readWire, REQUIRED, WIRE_VERSION, canonical } = require('./wire.js');
const { runBatch } = require('./batch.js');

const assess = require('../study/assess/assess.js');
const contract = require('../study/assess/contract.js');

// ---- private synthetic fixture: 6 items in 3 strata, built here ----
const ITEMS = [
  ['syn/soul-a/tone-x/m1/r1', 'soul-a', 'tone-x', 'm1'], ['syn/soul-a/tone-x/m1/r2', 'soul-a', 'tone-x', 'm1'],
  ['syn/soul-a/tone-x/m2/r1', 'soul-a', 'tone-x', 'm2'], ['syn/soul-a/tone-x/m2/r2', 'soul-a', 'tone-x', 'm2'],
  ['syn/soul-b/tone-y/m1/r1', 'soul-b', 'tone-y', 'm1'], ['syn/soul-b/tone-y/m1/r2', 'soul-b', 'tone-y', 'm1'],
];
const INPUTS = new Map(ITEMS.map(([id], i) => [id, { rubric: `SYNTHETIC rubric ${i % 3}`, reply: `Synthetic reply ${i}.` }]));
function frozen(assess, perStratum) {
  return assess.freezeSample(ITEMS.map(([id, soul, check, model]) => ({ sample_id: id, input_hash: inputHash(INPUTS.get(id)), soul, check, model, condition: 'soul', label: 'fitted' })), { seed: 'syn-v1', perStratum });
}
function fakeGraders(specs) {
  let t = 0n; const clock = () => t;
  const sleep = async ms => { t += BigInt(Math.round(ms * 1e6)); };
  const graders = specs.map(s => ({ id: s.id, kind: s.kind, version: { model: s.id, pi: s.kind === 'chat' ? 'x' : undefined }, settings: { q: s.id },
    grade: async input => { const k = s.calls = (s.calls || 0) + 1; t += BigInt(Math.round(s.ms(k) * 1e6)); if (s.fail && s.fail(k)) throw Object.assign(new Error('scripted'), { failure: 'provider' }); return { verdict: s.verdict(k, input), score: s.kind === 'typed' ? 0.7 : null }; } }));
  return { clock, sleep, graders };
}
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wire-')), 'evidence.jsonl');

test('wire: every record carries the pinned fields; grade XOR error; source=new; versions serialized canonically', async () => {
  const m = frozen(assess);
  const { clock, sleep, graders } = fakeGraders([{ id: 'inc', kind: 'chat', ms: () => 1000, verdict: () => 'PASS' }, { id: 'clef', kind: 'typed', ms: () => 200, verdict: () => 'FAIL', fail: k => k === 3 }]);
  const f = tmpFile(); const w = openWriter(f, m);
  await runBatch({ manifest: m, inputs: INPUTS, graders, writer: w, passes: 2, seed: 's', replayId: 'r', cachePolicy: 'none', clock, sleep, maxErrorRate: 1 });
  const recs = readWire(f);
  assert.equal(recs.length, 6 * 2 * 2);
  for (const r of recs) {
    for (const k of REQUIRED) assert.ok(k in r, k);
    assert.equal(r.wire, WIRE_VERSION); assert.equal(r.source, 'new'); assert.equal(r.manifest_hash, m.frozen_hash); assert.equal(r.concurrency, 1);
    assert.ok((r.grade === null) !== (r.error === null));
  }
  assert.equal(recs.filter(r => r.error).length, 1);
  assert.equal(recs.find(r => r.grader === 'inc').grader_version, canonical({ model: 'inc', pi: 'x' }));
  assert.ok(recs.filter(r => r.grader === 'clef').every(r => r.score === 0.7 || r.error));
});

test('protocol: AB then BA; seeded shuffle; one cold per grader per pass after a logged idle gap; matched warm rows', async () => {
  const m = frozen(assess);
  const { clock, sleep, graders } = fakeGraders([{ id: 'inc', kind: 'chat', ms: () => 1000, verdict: () => 'PASS' }, { id: 'clef', kind: 'typed', ms: () => 200, verdict: () => 'PASS' }]);
  const f = tmpFile(); const logs = [];
  await runBatch({ manifest: m, inputs: INPUTS, graders, writer: openWriter(f, m), passes: 2, seed: 's', replayId: 'r', cachePolicy: 'none', clock, sleep, idleGapMs: 60000, log: l => logs.push(l) });
  const recs = readWire(f).sort((a, b) => a.order_index - b.order_index);
  assert.deepEqual([recs[0].grader, recs[6].grader, recs[12].grader, recs[18].grader], ['inc', 'clef', 'clef', 'inc'], 'AB then BA');
  const cold = recs.filter(r => r.phase === 'cold');
  assert.equal(cold.length, 4);
  for (const c of cold.filter(c => c.idle_gap_ms !== null)) assert.ok(c.idle_gap_ms >= 60000, `cold after a logged gap (${c.idle_gap_ms})`);
  assert.ok(logs.some(l => /^idle \d+ ms before (inc|clef) pass 2/.test(l)), 'the gap is logged: ' + logs.join(' | '));
  const p1 = recs.filter(r => r.pass_id === '1' && r.grader === 'inc').map(r => r.sample_id);
  const p2 = recs.filter(r => r.pass_id === '2' && r.grader === 'inc').map(r => r.sample_id);
  assert.notDeepEqual(p1, p2, 'each pass reshuffles'); assert.deepEqual([...p1].sort(), [...p2].sort());
});

test('binding: unknown sample, input drift, duplicate key, wrong manifest and historical rows are refused; nothing written', () => {
  const m = frozen(assess);
  const f = tmpFile(); const w = openWriter(f, m);
  const row = { replay_id: 'r', pass: 1, sample_id: ITEMS[0][0], input_hash: inputHash(INPUTS.get(ITEMS[0][0])), grader: 'g', grader_kind: 'typed', grader_version: { m: 1 }, settings_hash: 'h', cache_policy: 'none', phase: 'warm', started_at: 'x', verdict: 'PASS', latency_ms: 1, failure: null };
  const rec = o => toWire({ ...row, ...o }, { manifestHash: m.frozen_hash, concurrency: 1, orderIndex: 0 });
  w.write(rec({}));
  assert.throws(() => w.write(rec({})), /duplicate/);
  assert.throws(() => w.write(rec({ sample_id: 'syn/unknown' })), /unknown sample/);
  assert.throws(() => w.write(rec({ pass: 2, input_hash: 'sha256:drift' })), /input drift/);
  assert.throws(() => w.write({ ...rec({ pass: 3 }), manifest_hash: 'sha256:other' }), /manifest/);
  assert.throws(() => w.write({ ...rec({ pass: 4 }), source: 'historical' }), /historical/);
  assert.throws(() => w.write({ ...rec({ pass: 5 }), error: 'x' }), /exactly one/);
  assert.equal(readWire(f).length, 1);
  assert.throws(() => openWriter(f, { ...m, frozen_hash: 'sha256:other' }), /holds records from manifest/);
});

test('batch refuses before any call if a stored input drifted from the frozen manifest', async () => {
  const m = frozen(assess);
  const { clock, sleep, graders } = fakeGraders([{ id: 'inc', kind: 'chat', ms: () => 1, verdict: () => 'PASS' }]);
  const drifted = new Map(INPUTS); drifted.set(ITEMS[2][0], { ...INPUTS.get(ITEMS[2][0]), reply: 'edited' });
  await assert.rejects(runBatch({ manifest: m, inputs: drifted, graders, writer: openWriter(tmpFile(), m), seed: 's', replayId: 'r', cachePolicy: 'none', clock, sleep }), /refusing batch: 1 sample/);
  assert.equal(graders[0].calls, undefined);
});

test('stop rule v1: halt after errors exceed 5% of planned calls (a single early error does not stop); unrun calls are missing, not rows; appendable', async () => {
  const m = frozen(assess);
  // 6 items x 2 passes = 12 planned; 5% -> limit 0, so the 1st error halts (small fixture). Scale case below.
  const one = fakeGraders([{ id: 'g', kind: 'typed', ms: () => 1, verdict: () => 'PASS', fail: k => k === 1 }]);
  const f1 = tmpFile();
  const s1 = await runBatch({ manifest: m, inputs: INPUTS, graders: one.graders, writer: openWriter(f1, m), passes: 2, seed: 's', replayId: 'r', cachePolicy: 'none', clock: one.clock, sleep: one.sleep });
  assert.equal(s1.g.stopped, true); assert.equal(readWire(f1).length, 1); assert.equal(s1.g.missing, 11);
  // With a 50% limit (6 of 12), 6 errors run on, the 7th halts.
  const many = fakeGraders([{ id: 'g', kind: 'typed', ms: () => 1, verdict: () => 'PASS', fail: k => k <= 7 }]);
  const f2 = tmpFile();
  const s2 = await runBatch({ manifest: m, inputs: INPUTS, graders: many.graders, writer: openWriter(f2, m), passes: 2, seed: 's', replayId: 'r', cachePolicy: 'none', clock: many.clock, sleep: many.sleep, maxErrorRate: 0.5 });
  assert.equal(s2.g.stopped, true); assert.equal(readWire(f2).length, 7); assert.equal(s2.g.missing, 5);
  assert.ok(readWire(f2).every(r => r.error === 'provider'), 'no stopped rows; no retries into grades');
  assert.equal(openWriter(f2, m).seen.size, 7, 'reopening sees the existing rows');
});

test('CROSS-AREA: assessment analyse() (pinned reader) reads replay wire rows directly: coverage, errors, flips, timing, agreement', async () => {
  const m = frozen(assess);
  const { clock, sleep, graders } = fakeGraders([
    { id: 'inc', kind: 'chat', ms: k => (k === 1 || k === 7 ? 1500 : 1000), verdict: () => 'PASS' },
    { id: 'clef', kind: 'typed', ms: () => 200, verdict: (k, input) => (input.reply === 'Synthetic reply 0.' && k > 6 ? 'FAIL' : 'PASS'), fail: k => k === 4 },
  ]);
  const f = tmpFile();
  await runBatch({ manifest: m, inputs: INPUTS, graders, writer: openWriter(f, m), passes: 2, seed: 's', replayId: 'r', cachePolicy: 'none', clock, sleep, maxErrorRate: 1 });
  const res = assess.analyse({ manifest: m, records: assess.OPT['A1-records'](readWire(f)), incumbent: 'inc', candidates: ['clef'] });
  assert.equal(res.refused, false, JSON.stringify(res.problems));
  assert.equal(res.n_samples, 6);
  assert.deepEqual(Object.keys(res.graders).sort(), ['clef', 'inc']);
  const sum = (g, k) => Object.values(res.graders[g].passes).reduce((a, p) => a + p[k], 0);
  assert.deepEqual([sum('inc', 'graded'), sum('inc', 'errors'), sum('inc', 'missing')], [12, 0, 0]);
  assert.deepEqual([sum('clef', 'graded'), sum('clef', 'errors'), sum('clef', 'missing')], [11, 1, 0]);
  assert.equal(res.graders.clef.flips[0].k, 1, 'the planted flip'); assert.ok(res.graders.clef.flips[0].n <= 6);
  assert.equal(res.graders.inc.flips[0].k, 0); assert.match(res.graders.inc.flips[0].note, /not a determinism guarantee/);
  assert.equal(res.timing_matched, true);
  assert.equal(res.graders.inc.timing.warm.median_ms, 1000); assert.equal(res.graders.clef.timing.warm.median_ms, 200);
  assert.equal(res.graders.inc.timing.cold.attempts, 2);
  assert.match(res.agreement['clef-vs-incumbent-replay'].meaning, /not correctness/);
  assert.equal(res.voice.status, 'inconclusive');
});

test('CROSS-AREA negative: an altered input hash or a record from another manifest makes assessment refuse', async () => {
  const m = frozen(assess);
  const { clock, sleep, graders } = fakeGraders([{ id: 'inc', kind: 'chat', ms: () => 1, verdict: () => 'PASS' }]);
  const f = tmpFile();
  await runBatch({ manifest: m, inputs: INPUTS, graders, writer: openWriter(f, m), passes: 1, seed: 's', replayId: 'r', cachePolicy: 'none', clock, sleep });
  const recs = readWire(f);
  assert.equal(assess.analyse({ manifest: m, records: [{ ...recs[0], input_hash: 'sha256:bad' }, ...recs.slice(1)], incumbent: 'inc' }).refused, true);
  assert.equal(assess.analyse({ manifest: m, records: [{ ...recs[0], manifest_hash: 'sha256:other' }, ...recs.slice(1)], incumbent: 'inc' }).refused, true);
});

test('private fixtures only: this test reads no evals/runs, evals/keys or api/data', () => {
  const code = fs.readFileSync(__filename, 'utf8').split('\n').filter(l => /readFileSync|readWire|require\(/.test(l) && !/^\s*\/\//.test(l)).join('\n');
  for (const bad of ['runs', 'keys', 'api', 'data']) assert.ok(!new RegExp(`['"\`][^'"\`]*\\b${bad}/`).test(code), `a read path mentions ${bad}/`);
});

test('run-replay gates: refuses without a frozen protocol and settings, an edited manifest or protocol, mismatched settings, or a budget overrun (nothing written)', () => {
  const { spawnSync } = require('node:child_process');
  const m = frozen(assess);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'));
  const put = (n, o) => { const f = path.join(dir, n); fs.writeFileSync(f, JSON.stringify(o)); return f; };
  const pbody = { manifest_hash: m.frozen_hash, graders: ['incumbent', 'clef'], passes: ['1', '2'], concurrency: 1, stop_failure_rate: 0.05 };
  const proto = { protocol_version: 1, ...pbody, protocol_hash: require('./wire.js').sha(JSON.stringify(pbody)), manifest: m };
  const sett = { frozen: true, protocol_hash: proto.protocol_hash, seed: 's', idle_gap_ms: 60000, min_calls_for_stop: 10, cache_policy: 'none', call_budget: 24, graders: { incumbent: { kind: 'chat', model: 'x' }, clef: { kind: 'typed', provider: 'p', model: 'y' } } };
  const run = (...a) => spawnSync(process.execPath, [path.join(__dirname, 'run-replay.mjs'), ...a, '--dry-run'], { encoding: 'utf8', env: { ...process.env, REPLAY_OUT: dir } });
  assert.match(run().stderr, /--protocol .* required/);
  assert.match(run('--protocol', put('p.json', proto)).stderr, /--settings .* required/);
  const S = put('s.json', sett);
  assert.match(run('--protocol', put('p1.json', { ...proto, manifest: { ...m, samples: m.samples.slice(1) } }), '--settings', S).stderr, /does not verify/);
  assert.match(run('--protocol', put('p2.json', { ...proto, concurrency: 2 }), '--settings', S).stderr, /protocol_hash does not verify/);
  assert.match(run('--protocol', put('p.json', proto), '--settings', put('s2.json', { ...sett, protocol_hash: 'sha256:x' })).stderr, /settings are for protocol/);
  assert.match(run('--protocol', put('p.json', proto), '--settings', put('s3.json', { ...sett, frozen: false })).stderr, /not marked frozen/);
  const protocolFile = put('p.json', proto);
  assert.match(run('--protocol', protocolFile, '--settings', put('s4.json', { ...sett, call_budget: 23 })).stderr, /planned 24 calls exceed the frozen budget 23/);
  assert.ok(!fs.existsSync(path.join(dir, 'evidence.jsonl')), 'nothing was written');
  const env = { ...process.env, PI_BIN: path.join(dir, 'no-pi'), REPLAY_OUT: dir };
  delete env.THREEX_ROOT;
  for (const [script, args] of [
    ['run-replay.mjs', ['--protocol', protocolFile, '--settings', S]],
    ['limit-live.mjs', ['--incumbent', '--clef']],
  ]) {
    const result = spawnSync(process.execPath, [path.join(__dirname, script), ...args], { encoding: 'utf8', env });
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /THREEX_ROOT must point to a 3x checkout/);
  }
  assert.ok(!fs.existsSync(path.join(dir, 'evidence.jsonl')), 'missing live configuration writes no evidence');
});

test('CROSS-AREA (assessment contract.js): runner output on a nested-manifest protocol passes contractCheck with the expected matched warm pairs; stop semantics agree', async () => {
  // Build a protocol exactly as assessment's freezeProtocol does (nested manifest, graders/passes as names).
  const items = ITEMS.map(([id]) => ({ sample_id: id.replace(/^syn\/(soul-.)\/(tone-.)\/(m.)\/(r.)$/, '$3/$1/$2/soul/$4'), input: INPUTS.get(id) }));
  const proto = contract.freezeProtocol(items.map(i => ({ sample_id: i.sample_id, input_hash: inputHash(i.input) })), { seed: 'x', perStratum: 2, graders: ['incumbent', 'clef'], passes: ['1', '2'], concurrency: 1, stopFailureRate: 0.05 });
  const inputs = new Map(items.map(i => [i.sample_id, i.input]));
  const { clock, sleep, graders } = fakeGraders([{ id: 'incumbent', kind: 'chat', ms: () => 1000, verdict: () => 'PASS' }, { id: 'clef', kind: 'typed', ms: () => 200, verdict: () => 'PASS' }]);
  const f = tmpFile();
  await runBatch({ manifest: proto.manifest, inputs, graders, writer: openWriter(f, proto.manifest), passes: proto.passes.length, seed: 's', replayId: 'r', cachePolicy: 'none', clock, sleep, maxErrorRate: proto.stop_failure_rate });
  const n = proto.manifest.samples.length;
  const c = contract.contractCheck(proto, contract.adaptReplayRows(readWire(f), { concurrency: proto.concurrency }));
  assert.equal(c.ok, true, c.problems.join('; '));
  assert.equal(readWire(f).length, n * 2 * 2);
  assert.equal(c.matched_warm, 2 * (n - 1), 'both graders share each pass order, so the one cold item per pass is the same for both');
  // Stop semantics: assessment counts (failures+missing)/(passes*n) > rate; replay halts at errors > floor(rate*planned).
  const planned = n * 2, limit = Math.floor(0.05 * planned);
  const bad = fakeGraders([{ id: 'incumbent', kind: 'chat', ms: () => 1, verdict: () => 'PASS', fail: k => k <= limit + 1 }, { id: 'clef', kind: 'typed', ms: () => 1, verdict: () => 'PASS' }]);
  const f2 = tmpFile();
  const st = await runBatch({ manifest: proto.manifest, inputs, graders: bad.graders, writer: openWriter(f2, proto.manifest), passes: 2, seed: 's', replayId: 'r', cachePolicy: 'none', clock: bad.clock, sleep: bad.sleep, maxErrorRate: 0.05 });
  const c2 = contract.contractCheck(proto, contract.adaptReplayRows(readWire(f2), { concurrency: 1 }));
  assert.equal(st.incumbent.stopped, true);
  assert.deepEqual(c2.stop_rule_triggered, ['incumbent'], 'both sides call it stopped');
  assert.equal(c2.counts.incumbent.failures + c2.counts.incumbent.missing, planned, 'the errors plus unrun calls fill the frozen denominator');
});

test('stop-rule boundary at the frozen denominator (60 items x 2 passes = 120 planned): 1 failure in the first 10 does not stop; 6/120 does not stop; the 7th failure stops; unrun calls are missing, never rows or retries', async () => {
  const { sha } = require('./wire.js');
  const samples = [...Array(60)].map((_, i) => ({ sample_id: `syn/b/${i}`, input_hash: inputHash({ rubric: 'SYNTHETIC', reply: `r${i}` }) }));
  const m = { seed: 'b', perStratum: 1, samples }; m.frozen_hash = sha(JSON.stringify({ seed: m.seed, perStratum: m.perStratum, samples }));
  const inputs = new Map(samples.map((s, i) => [s.sample_id, { rubric: 'SYNTHETIC', reply: `r${i}` }]));
  const runWith = async failAt => {
    let k = 0, t = 0n;
    const g = { id: 'g', kind: 'typed', version: {}, settings: {}, grade: async () => { t += 1n; k++; if (failAt(k)) throw Object.assign(new Error('scripted'), { failure: 'provider' }); return { verdict: 'PASS' }; } };
    const f = tmpFile();
    const st = await runBatch({ manifest: m, inputs, graders: [g], writer: openWriter(f, m), passes: 2, seed: 's', replayId: 'r', cachePolicy: 'none', clock: () => t, sleep: async () => {}, maxErrorRate: 0.05 });
    return { st: st.g, rows: readWire(f), attempts: k };
  };
  const a = await runWith(k => k === 3);
  assert.deepEqual([a.st.stopped, a.rows.length, a.st.missing], [false, 120, 0], '1 failure in the first 10 calls does not stop');
  const b = await runWith(k => k <= 6);
  assert.deepEqual([b.st.stopped, b.rows.length, b.st.errors], [false, 120, 6], '6/120 = 5% does not exceed the threshold');
  const c = await runWith(k => k <= 7);
  assert.deepEqual([c.st.stopped, c.rows.length, c.st.errors, c.st.missing, c.attempts], [true, 7, 7, 113, 7], 'the 7th failure stops; 113 unrun calls are missing; no further attempts');
  assert.ok(c.rows.every(r => r.error === 'provider' && r.grade === null), 'no stopped rows, no retries into grades');
  const spread = await runWith(k => k % 20 === 0);
  assert.deepEqual([spread.st.stopped, spread.st.errors, spread.rows.length], [false, 6, 120], 'six failures spread over the batch (every 20th call) run to completion');
  const late = await runWith(k => k % 17 === 0);
  assert.deepEqual([late.st.stopped, late.st.errors, late.rows.length, late.st.missing], [true, 7, 119, 1], 'a 7th failure late in the batch still stops (call 119); the 1 unrun call is missing');
});
