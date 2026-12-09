// Cross-area contract tests for I-replay-evidence v1 (N-replay-contract v1). Private synthetic fixtures only;
// replay rows are built here in replay's study field names (d525f04 evidence.js REQUIRED), never read from its files.
// Run: node --test evals/study/assess/contract.test.js
// Cross-area: REPLAY_ROWS=<evidence.json> REPLAY_MANIFEST=<manifest.json> runs the same checks on replay's real output.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { sha } = require('./assess.js');
const { adaptReplayRows, historicalRecords, contractCheck, freezeProtocol, analyse, OPT } = require('./contract.js');

// 3 runs x 2 souls x 2 tone checks x 5 repeats = 60 synthetic items, in replay's manifest item shape.
function items() {
  const out = [];
  for (const run of ['ref-1', 'ref-2', 'cand']) for (const soul of ['s1', 's2']) for (const check of ['tone-a', 'tone-b']) for (let r = 1; r <= 5; r++) {
    out.push({ sample_id: `${run}/${soul}/${check}/soul/r${r}`, input_hash: sha(`${run}${soul}${check}${r}`), incumbent: { verdict: r % 2 ? 'PASS' : 'FAIL' } });
  }
  return out;
}
const PROTO = (its = items()) => freezeProtocol(its, { seed: 'synthetic', perStratum: 2, graders: ['inc', 'clef'], passes: ['1', '2'], concurrency: 1, stopFailureRate: 0.05 });
// Replay-shaped evidence rows (field names as replay emits them), ABBA order, first call per grader per pass cold.
function replayRows(proto, { fail = [], flip = [], drop = [], drift = [], dup = false, changeVersion = false } = {}) {
  const rows = [];
  for (const pass of [1, 2]) for (const g of pass === 1 ? ['inc', 'clef'] : ['clef', 'inc']) proto.manifest.samples.forEach((s, i) => {
    const key = `${g}/${pass}/${s.sample_id}`;
    if (drop.includes(key)) return;
    const failed = fail.includes(key);
    const base = s.sample_id.endsWith('r1') || s.sample_id.endsWith('r3') ? 'PASS' : 'FAIL';
    rows.push({ replay_id: 'syn', pass, sample_id: s.sample_id, input_hash: s.input_hash, input_hash_at_call: drift.includes(key) ? sha('changed') : s.input_hash,
      grader: g, grader_kind: g === 'inc' ? 'chat' : 'typed', grader_version: { model: g, v: changeVersion && pass === 2 && g === 'clef' ? 2 : 1 }, settings_hash: sha(g), cache_policy: 'not controlled',
      phase: i === 0 ? 'cold' : 'warm', started_at: 't', verdict: failed ? null : flip.includes(key) ? (base === 'PASS' ? 'FAIL' : 'PASS') : base,
      score: g === 'clef' && !failed ? 0.7 : null, latency_ms: g === 'inc' ? 1000 + i : 200 + i, failure: failed ? { kind: 'provider', message: 'x' } : null });
  });
  if (dup) rows.push({ ...rows[1] });
  return rows;
}
const adapt = (rows) => adaptReplayRows(rows, { concurrency: 1 });

test('sample: stratified, score-blind, reproducible; 2 per stratum from 12 strata = 24', () => {
  const p = PROTO();
  assert.equal(p.manifest.samples.length, 24);
  assert.equal(PROTO().protocol_hash, p.protocol_hash);
  const strata = new Set(p.manifest.samples.map((s) => s.sample_id.split('/').slice(0, 3).join('/')));
  assert.equal(strata.size, 12);
});

test('control: clean replay rows map, pass the contract with nonempty matched warm rows and 0 failures, and analyse', () => {
  const p = PROTO(); const recs = adapt(replayRows(p));
  const c = contractCheck(p, recs);
  assert.equal(c.ok, true, c.problems.join('; '));
  assert.equal(c.matched_warm, 2 * 23);
  assert.deepEqual([c.counts.inc.failures, c.counts.clef.failures, c.counts.inc.missing], [0, 0, 0]);
  const a = analyse({ manifest: p.manifest, records: OPT['A1-records'](recs), incumbent: 'inc', candidates: ['clef'] });
  assert.equal(a.refused, false); assert.equal(a.graders.clef.flips[0].k, 0); assert.equal(a.voice.status, 'inconclusive');
});

test('direct replay rows (unmapped) are not wire compatible: the contract refuses them', () => {
  const p = PROTO();
  const c = contractCheck(p, replayRows(p).map((r) => ({ ...r })));
  assert.equal(c.ok, false);
});

test('failures are counted by kind, never as grades; failure + missing over the ceiling triggers the stop rule', () => {
  const p = PROTO(); const s = p.manifest.samples;
  const c = contractCheck(p, adapt(replayRows(p, { fail: [`clef/1/${s[3].sample_id}`, `clef/2/${s[4].sample_id}`, `clef/2/${s[5].sample_id}`] })));
  assert.equal(c.ok, true, c.problems.join('; '));
  assert.equal(c.counts.clef.failures, 3); assert.deepEqual(c.counts.clef.failure_kinds, { provider: 3 });
  assert.deepEqual(c.stop_rule_triggered, ['clef']); // 3/48 > 5%
  const a = analyse({ manifest: p.manifest, records: adapt(replayRows(p, { fail: [`clef/1/${s[3].sample_id}`] })), incumbent: 'inc', candidates: ['clef'] });
  assert.equal(a.graders.clef.flips[0].excluded, 1);
});

test('missing rows are counted per grader and break nothing silently', () => {
  const p = PROTO(); const s = p.manifest.samples;
  const c = contractCheck(p, adapt(replayRows(p, { drop: [`inc/2/${s[2].sample_id}`] })));
  assert.equal(c.counts.inc.missing, 1); assert.equal(c.counts.clef.missing, 0);
});

test('binding: unknown sample, input drift at call time, duplicate key and a changed grader version are refused', () => {
  const p = PROTO(); const s = p.manifest.samples;
  const unknown = adapt(replayRows(p)); unknown.push({ ...unknown[0], sample_id: 'x/y/z/soul/r9' });
  assert.match(contractCheck(p, unknown).problems.join(), /unknown sample/);
  assert.match(contractCheck(p, adapt(replayRows(p, { drift: [`inc/1/${s[1].sample_id}`] }))).problems.join(), /input drift/);
  assert.match(contractCheck(p, adapt(replayRows(p, { dup: true }))).problems.join(), /duplicate key/);
  assert.match(contractCheck(p, adapt(replayRows(p, { changeVersion: true }))).problems.join(), /changed between passes/);
});

test('matched warm rows must be nonempty: a grader with only failures leaves none and is refused', () => {
  const p = PROTO();
  const allFail = p.manifest.samples.flatMap((s) => ['1', '2'].map((ps) => `clef/${ps}/${s.sample_id}`));
  const c = contractCheck(p, adapt(replayRows(p, { fail: allFail })));
  assert.match(c.problems.join(), /no matched warm rows/); assert.match(c.problems.join(), /clef: no graded rows/);
});

test('historical labels join as source=historical, carry no timing and are never a repeat pass', () => {
  const its = items(); const p = PROTO(its);
  const hist = historicalRecords(its.filter((i) => p.manifest.samples.some((s) => s.sample_id === i.sample_id)), 'inc');
  const recs = [...adapt(replayRows(p)), ...hist];
  assert.equal(contractCheck(p, recs).ok, true);
  const a = analyse({ manifest: p.manifest, records: recs, incumbent: 'inc', candidates: ['clef'] });
  assert.equal(a.graders.inc.flips.length, 1);
  assert.ok(a.agreement['incumbent-replay-vs-historical']);
  assert.match(contractCheck(p, [...recs.slice(0, -1), { ...hist[0], latency_ms: 5, phase: 'warm' }]).problems.join(), /historical row carries timing/);
});

test('mapping requires explicit concurrency', () => {
  assert.throws(() => adaptReplayRows([{}], {}), /concurrency must be set/);
});

if (process.env.REPLAY_ROWS && process.env.REPLAY_MANIFEST) {
  test('cross-area: replay\'s real output passes the v1 contract on the frozen protocol', () => {
    const proto = JSON.parse(fs.readFileSync(process.env.REPLAY_MANIFEST, 'utf8'));
    const rows = JSON.parse(fs.readFileSync(process.env.REPLAY_ROWS, 'utf8'));
    const c = contractCheck(proto, adaptReplayRows(rows, { concurrency: proto.concurrency }));
    assert.equal(c.ok, true, c.problems.join('; '));
    assert.ok(c.matched_warm > 0);
  });
}
