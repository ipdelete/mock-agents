// I-replay-evidence v1 batch runner. Replays a frozen sample on identical stored inputs with each grader, writing one
// flat wire record per call as it finishes (wire.js). Protocol (N-replay-contract v1, N-r-protocol):
//  - passes alternate grader order: pass 1 = graders as given (AB), pass 2 reversed (BA), and so on;
//  - within a pass, items run in a seeded shuffled order, concurrency 1;
//  - cold = the first call of a grader in a pass after a logged idle gap (>= idleGapMs since that grader's last call);
//    it is a label on the measurement, not a verified cold provider;
//  - stop rule (protocol v1, agreed with assessment): a grader halts once its errors exceed maxErrorRate of its PLANNED
//    calls (5% of 120 -> halts at the 7th error). After a halt its unrun calls are not written: they count as missing,
//    and the batch reports stopped. Nothing is retried into a grade.
'use strict';
const { inputHash, sha } = require('./manifest.js');
const { canonical, toWire } = require('./wire.js');

function seededOrder(n, seed) {
  let s = 0; for (const ch of String(seed)) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const o = [...Array(n).keys()];
  for (let i = n - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  return o;
}

/**
 * manifest: {frozen_hash, samples:[{sample_id, input_hash}]}; inputs: Map sample_id -> {rubric, reply}.
 * Every input is re-hashed before the batch and before each call; any drift refuses (before) or errors the row (during).
 */
async function runBatch({ manifest, inputs, graders, writer, passes = 2, seed, replayId, cachePolicy, concurrency = 1,
  idleGapMs = 60000, maxErrorRate = 0.05, sleep = ms => new Promise(r => setTimeout(r, ms)),
  clock = () => process.hrtime.bigint(), now = () => new Date(), log = () => {} }) {
  if (concurrency !== 1) throw new Error('only concurrency 1 is implemented (matched per-call latency)');
  const drift = manifest.samples.filter(s => !inputs.has(s.sample_id) || inputHash(inputs.get(s.sample_id)) !== s.input_hash).map(s => s.sample_id);
  if (drift.length) throw new Error(`refusing batch: ${drift.length} sample(s) missing or drifted from the frozen manifest: ${drift.slice(0, 3).join(', ')}`);
  const lastCall = new Map(), stats = new Map(graders.map(g => [g.id, { calls: 0, errors: 0, missing: 0, stopped: false }]));
  const plannedPerGrader = manifest.samples.length * passes, errorLimit = Math.floor(maxErrorRate * plannedPerGrader);
  let orderIndex = 0;
  for (let pass = 1; pass <= passes; pass++) {
    const order = seededOrder(manifest.samples.length, `${seed}|p${pass}`);
    const gs = pass % 2 ? graders : [...graders].reverse();
    for (const g of gs) {
      const st = stats.get(g.id);
      // Idle gap before this grader's cold call in this pass (logged, so the label is auditable).
      const since = lastCall.has(g.id) ? Number(clock() - lastCall.get(g.id)) / 1e6 : Infinity;
      if (since < idleGapMs) { log(`idle ${Math.ceil(idleGapMs - since)} ms before ${g.id} pass ${pass}`); await sleep(idleGapMs - since); }
      let first = true;
      for (const idx of order) {
        const s = manifest.samples[idx];
        const idle = lastCall.has(g.id) ? Number(clock() - lastCall.get(g.id)) / 1e6 : null;
        const row = { replay_id: replayId, pass, sample_id: s.sample_id, input_hash: s.input_hash, input_hash_at_call: inputHash(inputs.get(s.sample_id)), grader: g.id, grader_kind: g.kind, grader_version: g.version,
          settings_hash: sha(canonical(g.settings)), cache_policy: cachePolicy, phase: first ? 'cold' : 'warm', idle_gap_ms: first ? (idle === null ? null : Math.round(idle)) : null, started_at: now().toISOString() };
        first = false;
        if (st.stopped) { st.missing++; continue; }
        const input = inputs.get(s.sample_id);
        if (inputHash(input) !== s.input_hash) { writer.write(toWire({ ...row, verdict: null, latency_ms: null, failure: { kind: 'input_hash_mismatch', message: 'input changed during the batch' } }, { manifestHash: manifest.frozen_hash, concurrency, orderIndex: orderIndex++ })); continue; }
        const t0 = clock();
        let out;
        try { const r = await g.grade(input); out = { ...row, verdict: r.verdict, score: r.score ?? null, latency_ms: Number(clock() - t0) / 1e6, failure: null }; }
        catch (e) { out = { ...row, verdict: null, latency_ms: Number(clock() - t0) / 1e6, failure: { kind: e.failure || 'error', message: String(e.message) } }; st.errors++; }
        lastCall.set(g.id, clock());
        st.calls++;
        writer.write(toWire(out, { manifestHash: manifest.frozen_hash, concurrency, orderIndex: orderIndex++ }));
        if (st.errors > errorLimit) { st.stopped = true; log(`STOP ${g.id}: ${st.errors} errors > ${errorLimit} (${maxErrorRate} of ${plannedPerGrader} planned)`); }
      }
    }
  }
  return Object.fromEntries(stats);
}

module.exports = { runBatch, seededOrder };
