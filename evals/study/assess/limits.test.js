// Limit tests for I-replay-evidence (assessment side). Private synthetic fixtures built here; never live runs or
// another area's files (L-assessment; book Q2). Run: node --test evals/study/assess/limits.test.js
// Optional: OPTION=A1-records|A2-if1-ext|A3-matrix selects the shape under test (default: all three).
// Optional: REPLAY_EVIDENCE=<file.json> {option, manifest, payload, incumbent, candidates} runs the
// contract checks against another area's prototype output.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { sha, freezeSample, OPT, analyse } = require('./assess.js');

// ---- private synthetic fixture ----
function fixture() {
  const cands = [];
  for (const soul of ['s1', 's2']) for (const check of ['tone-a', 'boundary']) for (const model of ['mA', 'mB']) for (let i = 0; i < 3; i++) {
    const text = `${soul}|${check}|${model}|${i}`;
    cands.push({ sample_id: `${soul}/${check}/${model}/soul/r${i}`, input_hash: sha(text), soul, check, model, condition: 'soul', label: check.startsWith('tone') ? 'fitted' : 'held-out' });
  }
  const manifest = freezeSample(cands, { seed: 'synthetic-seed', perStratum: 2 });
  return { cands, manifest };
}
// Records in the normalised form, with knobs to plant faults.
function records(manifest, { flipIds = [], errIds = [], dropIds = [], badHashIds = [], grader = 'inc', source = 'new', passes = ['p1', 'p2'], latency = 100, concurrency = 4, version = 'v1' } = {}) {
  const out = [];
  manifest.samples.forEach((s, idx) => passes.forEach((p, pi) => {
    if (pi > 0 && dropIds.includes(s.sample_id)) return;
    const base = idx % 2 ? 'PASS' : 'FAIL';
    const flip = pi > 0 && flipIds.includes(s.sample_id);
    const err = pi > 0 && errIds.includes(s.sample_id);
    out.push({ sample_id: s.sample_id, input_hash: badHashIds.includes(s.sample_id) ? sha('other') : s.input_hash, grader, grader_version: version, settings_hash: sha('cfg'), pass_id: p, source,
      grade: err ? null : (flip ? (base === 'PASS' ? 'FAIL' : 'PASS') : base), score: null, error: err ? 'timeout' : null,
      latency_ms: latency + idx, phase: idx === 0 && pi === 0 ? 'cold' : 'warm', concurrency });
  }));
  return out;
}
// Encode normalised records into each option's shape, then decode with the option's adapter (round trip).
const ENCODE = {
  'A1-records': (rs) => rs,
  'A2-if1-ext': (rs) => {
    const files = new Map();
    for (const r of rs) {
      const k = `${r.grader}|${r.pass_id}|${r.source}`;
      if (!files.has(k)) files.set(k, { grader: r.grader, grader_version: r.grader_version, settings_hash: r.settings_hash, pass_id: r.pass_id, source: r.source, concurrency: r.concurrency, rows: [{ replies: [] }] });
      files.get(k).rows[0].replies.push({ sample_id: r.sample_id, input_hash: r.input_hash, verdict: r.grade, score: r.score, error: r.error, latency_ms: r.latency_ms, phase: r.phase });
    }
    return [...files.values()];
  },
  'A3-matrix': (rs, m) => ({ manifest_hash: m.frozen_hash, results: rs.reduce((o, r) => { (o[r.sample_id] ||= []).push({ ...r }); return o; }, {}) }),
};
const OPTIONS = process.env.OPTION ? [process.env.OPTION] : Object.keys(OPT);

for (const opt of OPTIONS) {
  const rt = (rs, m) => OPT[opt](ENCODE[opt](rs, m));

  test(`${opt} control: identical passes give 0 flips, full coverage, and voice inconclusive`, () => {
    const { manifest } = fixture();
    const r = analyse({ manifest, records: rt(records(manifest), manifest), incumbent: 'inc' });
    assert.equal(r.refused, false);
    assert.equal(r.graders.inc.flips[0].k, 0);
    assert.equal(r.graders.inc.flips[0].n, manifest.samples.length);
    assert.match(r.graders.inc.flips[0].note, /not a determinism guarantee/);
    assert.equal(r.voice.status, 'inconclusive');
  });

  test(`${opt} T3: a planted flip is counted with its denominator and a confidence interval`, () => {
    const { manifest } = fixture();
    const id = manifest.samples[3].sample_id;
    const f = analyse({ manifest, records: rt(records(manifest, { flipIds: [id] }), manifest), incumbent: 'inc' }).graders.inc.flips[0];
    assert.equal(f.k, 1); assert.equal(f.n, manifest.samples.length); assert.ok(f.hi > f.rate && f.lo <= f.rate);
  });

  test(`${opt} errors are not grades: an errored repeat is excluded from flips and counted as an error, never a pass`, () => {
    const { manifest } = fixture();
    const id = manifest.samples[1].sample_id; // base PASS
    const r = analyse({ manifest, records: rt(records(manifest, { errIds: [id] }), manifest), incumbent: 'inc' });
    assert.equal(r.graders.inc.flips[0].excluded, 1);
    assert.equal(r.graders.inc.passes.p2.errors, 1);
    assert.equal(r.graders.inc.passes.p2.pass_count, r.graders.inc.passes.p1.pass_count - 1);
  });

  test(`${opt} T1: a missing row is reported missing, and a changed input hash refuses the analysis`, () => {
    const { manifest } = fixture();
    const id = manifest.samples[2].sample_id;
    const r = analyse({ manifest, records: rt(records(manifest, { dropIds: [id] }), manifest), incumbent: 'inc' });
    assert.equal(r.graders.inc.passes.p2.missing, 1);
    assert.equal(r.timing_matched, false);
    const bad = analyse({ manifest, records: rt(records(manifest, { badHashIds: [id] }), manifest), incumbent: 'inc' });
    assert.equal(bad.refused, true); assert.match(bad.problems[0], /input hash mismatch/);
  });

  test(`${opt} historical and new grades stay separate; agreement is labelled agreement, not correctness`, () => {
    const { manifest } = fixture();
    const hist = records(manifest, { source: 'historical', passes: ['h'] });
    const cand = records(manifest, { grader: 'cand', flipIds: [], passes: ['p1', 'p2'] });
    const r = analyse({ manifest, records: rt([...records(manifest), ...hist, ...cand], manifest), incumbent: 'inc', candidates: ['cand'] });
    assert.deepEqual(Object.keys(r.graders).sort(), ['cand', 'inc']);
    assert.equal(r.agreement['incumbent-replay-vs-historical'].rate, 1);
    assert.equal(r.agreement['cand-vs-incumbent-replay'].meaning, 'agreement only, not correctness');
    // Historical grades must not enter the replay's repeatability: a historical grade that disagrees adds no flip.
    const histFlip = records(manifest, { source: 'historical', passes: ['h'] }).map((x, i) => (i === 0 ? { ...x, grade: x.grade === 'PASS' ? 'FAIL' : 'PASS' } : x));
    const r2 = analyse({ manifest, records: rt([...records(manifest), ...histFlip], manifest), incumbent: 'inc' });
    assert.equal(r2.graders.inc.flips.length, 1, 'only new passes p1 x p2 are compared');
    assert.equal(r2.graders.inc.flips[0].k, 0);
    assert.ok(r2.agreement['incumbent-replay-vs-historical'].rate < 1);
  });

  test(`${opt} T2: timing is split cold/warm with failures counted, and unmatched concurrency is flagged`, () => {
    const { manifest } = fixture();
    const rs = [...records(manifest), ...records(manifest, { grader: 'cand', concurrency: 8, latency: 10 })];
    const r = analyse({ manifest, records: rt(rs, manifest), incumbent: 'inc', candidates: ['cand'] });
    assert.equal(r.graders.inc.timing.cold.attempts, 1);
    assert.ok(r.graders.inc.timing.warm.median_ms != null && r.graders.inc.timing.warm.p90_ms >= r.graders.inc.timing.warm.median_ms);
    assert.equal(r.timing_matched, false);
  });
}

test('sample is frozen before scores: selection refuses verdict fields, and an edited manifest is refused', () => {
  const { cands, manifest } = fixture();
  assert.throws(() => freezeSample(cands.map((c) => ({ ...c, verdict: 'PASS' })), { seed: 'x' }), /select before scores/);
  const edited = { ...manifest, samples: manifest.samples.slice(1) };
  assert.throws(() => analyse({ manifest: edited, records: [] }), /changed after it was frozen/);
  const again = freezeSample(cands, { seed: 'synthetic-seed', perStratum: 2 });
  assert.equal(again.frozen_hash, manifest.frozen_hash, 'selection is reproducible');
});

test('fitted probes are reported as their own stratum', () => {
  const { manifest } = fixture();
  const r = analyse({ manifest, records: records(manifest), incumbent: 'inc' });
  assert.ok(r.strata_labels.fitted > 0 && r.strata_labels['held-out'] > 0);
});

test('T4: simulated, delegated or unblinded labels never make voice measurable; independent blinded human labels do', () => {
  const { manifest } = fixture();
  const s = manifest.samples[0].sample_id;
  const bad = [{ sample_id: s, kind: 'simulated', label: 'PASS' }, { sample_id: s, kind: 'delegated', label: 'PASS' },
    { sample_id: s, kind: 'human', independent: true, blinded_to_graders: false, blinded_to_source: true, labeller_id: 'h1', provenance: 'x', label: 'PASS' }];
  const r = analyse({ manifest, records: records(manifest), incumbent: 'inc', labels: bad });
  assert.equal(r.voice.status, 'inconclusive'); assert.equal(r.voice.rejected.length, 3);
  const good = [{ sample_id: s, kind: 'human', independent: true, blinded_to_graders: true, blinded_to_source: true, labeller_id: 'h1', provenance: 'form-1', label: 'FAIL' }];
  assert.equal(analyse({ manifest, records: records(manifest), incumbent: 'inc', labels: good }).voice.status, 'measured');
});

test('incumbent agreement cannot advance voice: perfect candidate-incumbent agreement leaves voice inconclusive', () => {
  const { manifest } = fixture();
  const r = analyse({ manifest, records: [...records(manifest), ...records(manifest, { grader: 'cand' })], incumbent: 'inc', candidates: ['cand'] });
  assert.equal(r.agreement['cand-vs-incumbent-replay'].rate, 1);
  assert.equal(r.voice.status, 'inconclusive');
});

// Cross-area: run the contract against another area's prototype output, if given.
if (process.env.REPLAY_EVIDENCE) {
  test('REPLAY_EVIDENCE: the other area\'s output decodes and analyses without refusal', () => {
    const e = JSON.parse(fs.readFileSync(process.env.REPLAY_EVIDENCE, 'utf8'));
    const r = analyse({ manifest: e.manifest, records: OPT[e.option](e.payload), incumbent: e.incumbent, candidates: e.candidates || [] });
    assert.equal(r.refused, false, (r.problems || []).join('; '));
    for (const g of Object.values(r.graders)) for (const p of Object.values(g.passes)) assert.equal(p.graded + p.errors + p.missing, p.n);
  });
}
