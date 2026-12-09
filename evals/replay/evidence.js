// Replay study: what assessment reads from the evidence (I-replay-evidence v0). Checks the contract and derives
// T1 (coverage, hashes), T2 (latency by grader and phase) and T3 (flips) without judging voice validity.
'use strict';

const REQUIRED = ['replay_id', 'pass', 'sample_id', 'input_hash', 'grader', 'grader_kind', 'grader_version', 'settings_hash', 'cache_policy', 'phase', 'started_at', 'verdict', 'latency_ms', 'failure'];

function checkEvidence(manifest, rows) {
  const fail = [];
  for (const r of rows) {
    for (const k of REQUIRED) if (!(k in r)) fail.push(`${r.sample_id || '?'}: missing ${k}`);
    if (r.verdict === null && !r.failure) fail.push(`${r.sample_id}: no verdict and no failure`);
    if (r.verdict !== null && r.failure) fail.push(`${r.sample_id}: verdict and failure both set`);
    if (r.verdict !== null && !['PASS', 'FAIL'].includes(r.verdict)) fail.push(`${r.sample_id}: verdict ${r.verdict}`);
    if (!['cold', 'warm'].includes(r.phase)) fail.push(`${r.sample_id}: phase ${r.phase}`);
  }
  const ids = new Map(manifest.items.map(i => [i.sample_id, i.input_hash]));
  for (const r of rows) if (ids.has(r.sample_id) && ids.get(r.sample_id) !== r.input_hash) fail.push(`${r.sample_id}: input hash differs from manifest`);
  const graders = [...new Set(rows.map(r => r.grader))], passes = [...new Set(rows.map(r => r.pass))];
  const missing = [];
  for (const g of graders) for (const p of passes) for (const id of ids.keys()) if (!rows.some(r => r.grader === g && r.pass === p && r.sample_id === id)) missing.push(`${g}/p${p}/${id}`);
  return { ok: !fail.length && !missing.length, fail, missing };
}

const pct = (xs, q) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]; };

function summarise(manifest, rows) {
  const out = {};
  for (const g of [...new Set(rows.map(r => r.grader))]) {
    const rs = rows.filter(r => r.grader === g);
    const ok = rs.filter(r => r.verdict !== null);
    const lat = ph => ok.filter(r => ph === 'all' || r.phase === ph).map(r => r.latency_ms);
    // Flips: a sample whose valid verdicts differ across passes. Denominator: samples with a valid verdict in 2+ passes.
    const by = new Map();
    for (const r of ok) { if (!by.has(r.sample_id)) by.set(r.sample_id, new Set()); by.get(r.sample_id).add(r.verdict); }
    const multi = [...by.keys()].filter(id => new Set(ok.filter(r => r.sample_id === id).map(r => r.pass)).size >= 2);
    const flips = multi.filter(id => by.get(id).size > 1);
    // Agreement with the incumbent's historical label: agreement only, never correctness.
    const hist = new Map(manifest.items.map(i => [i.sample_id, i.incumbent.verdict]));
    const agree = ok.filter(r => hist.get(r.sample_id) && r.verdict === hist.get(r.sample_id)).length;
    const withHist = ok.filter(r => hist.get(r.sample_id)).length;
    out[g] = {
      calls: rs.length, failures: rs.length - ok.length, failure_kinds: rs.filter(r => r.failure).reduce((m, r) => (m[r.failure.kind] = (m[r.failure.kind] || 0) + 1, m), {}),
      latency_ms: { all: { median: pct(lat('all'), 0.5), p90: pct(lat('all'), 0.9), n: lat('all').length }, cold: { median: pct(lat('cold'), 0.5), n: lat('cold').length }, warm: { median: pct(lat('warm'), 0.5), p90: pct(lat('warm'), 0.9), n: lat('warm').length } },
      flips: { count: flips.length, denominator: multi.length, samples: flips },
      historical_agreement: { agree, of: withHist, note: 'agreement with the December 8 incumbent label; not ground truth' },
    };
  }
  return out;
}

module.exports = { checkEvidence, summarise, REQUIRED };
