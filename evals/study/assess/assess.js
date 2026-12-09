// Assessment prototype (study stage, throwaway internals) for interface I-replay-evidence.
// Three candidate evidence shapes (options) are normalised into one record list; analyse() computes the
// predeclared metrics. Node stdlib only. No model calls, no live data.
'use strict';
const crypto = require('node:crypto');

const sha = (s) => 'sha256:' + crypto.createHash('sha256').update(String(s)).digest('hex');

// ---------- the frozen sample ----------
// Selection reads only stratum fields and ids, never verdicts or scores (guard against selection after scores).
const STRATUM_FIELDS = ['soul', 'check', 'model', 'condition'];
function freezeSample(candidates, { seed, perStratum }) {
  for (const c of candidates) {
    for (const k of Object.keys(c)) if (/verdict|score|grade|pass|reasoning/i.test(k)) throw new Error(`selection input carries a result field '${k}': select before scores`);
  }
  const strata = new Map();
  for (const c of candidates) {
    const key = STRATUM_FIELDS.map((f) => c[f]).join('|');
    if (!strata.has(key)) strata.set(key, []);
    strata.get(key).push(c);
  }
  const picked = [];
  for (const key of [...strata.keys()].sort()) {
    const order = strata.get(key).map((c) => ({ c, r: sha(seed + c.sample_id) })).sort((a, b) => (a.r < b.r ? -1 : 1));
    picked.push(...order.slice(0, perStratum ?? order.length).map((o) => o.c));
  }
  const samples = picked.map((c) => ({ sample_id: c.sample_id, input_hash: c.input_hash, soul: c.soul, check: c.check, model: c.model, condition: c.condition, label: c.label }));
  const body = JSON.stringify({ seed, perStratum: perStratum ?? null, samples });
  return { manifest_version: 1, seed, perStratum: perStratum ?? null, frozen_hash: sha(body), samples };
}
function checkManifest(m) {
  const body = JSON.stringify({ seed: m.seed, perStratum: m.perStratum, samples: m.samples });
  if (sha(body) !== m.frozen_hash) throw new Error('manifest changed after it was frozen');
  return m;
}

// ---------- three option adapters -> normalised grade records ----------
// Normalised record: {sample_id, input_hash, grader, grader_version, settings_hash, pass_id, source: new|historical,
//   grade: PASS|FAIL|null, score: number|null, error: string|null, latency_ms: number|null, phase: cold|warm|null, concurrency}
const OPT = {
  // A1: one flat record per sample x grader x pass (JSON Lines).
  'A1-records': (input) => input.map((r) => ({ ...r })),
  // A2: IF1-like rows per grader pass: rows[].replies[] carry sample_id, input_hash and timing.
  'A2-if1-ext': (files) => files.flatMap((f) => f.rows.flatMap((row) => row.replies.map((p) => ({
    sample_id: p.sample_id, input_hash: p.input_hash, grader: f.grader, grader_version: f.grader_version, settings_hash: f.settings_hash,
    pass_id: f.pass_id, source: f.source, grade: p.verdict ?? null, score: p.score ?? null, error: p.error ?? null,
    latency_ms: p.latency_ms ?? null, phase: p.phase ?? null, concurrency: f.concurrency }))) ),
  // A3: one batch file: manifest hash + results keyed by sample id -> list of grader passes.
  'A3-matrix': (batch) => Object.entries(batch.results).flatMap(([sample_id, passes]) => passes.map((p) => ({
    sample_id, input_hash: p.input_hash, grader: p.grader, grader_version: p.grader_version, settings_hash: p.settings_hash, pass_id: p.pass_id,
    source: p.source, grade: p.grade ?? null, score: p.score ?? null, error: p.error ?? null, latency_ms: p.latency_ms ?? null, phase: p.phase ?? null,
    concurrency: p.concurrency, manifest_hash: batch.manifest_hash }))),
};

// ---------- statistics ----------
function wilson(k, n, z = 1.96) {
  if (!n) return { k, n, rate: null, lo: null, hi: null };
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return { k, n, rate: p, lo: Math.max(0, (c - m) / d), hi: Math.min(1, (c + m) / d) };
}
const quant = (xs, q) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]; };
function kappa(pairs) {
  const n = pairs.length; if (!n) return null;
  const agree = pairs.filter(([a, b]) => a === b).length / n;
  const pa = pairs.filter(([a]) => a === 'PASS').length / n, pb = pairs.filter(([, b]) => b === 'PASS').length / n;
  const pe = pa * pb + (1 - pa) * (1 - pb);
  return pe === 1 ? null : (agree - pe) / (1 - pe);
}

// ---------- analysis ----------
const VALID = (r) => !r.error && (r.grade === 'PASS' || r.grade === 'FAIL');
function analyse({ manifest, records, incumbent, candidates = [], labels = [] }) {
  checkManifest(manifest);
  const byId = new Map(manifest.samples.map((s) => [s.sample_id, s]));
  const problems = [];
  // T1: identity and completeness. Every record must match a frozen sample and its input hash.
  for (const r of records) {
    const s = byId.get(r.sample_id);
    if (!s) problems.push(`record for unknown sample ${r.sample_id}`);
    else if (s.input_hash !== r.input_hash) problems.push(`input hash mismatch on ${r.sample_id} (${r.grader} ${r.pass_id})`);
    if (r.manifest_hash && r.manifest_hash !== manifest.frozen_hash) problems.push(`record ${r.sample_id} from a different manifest`);
  }
  if (problems.length) return { refused: true, problems };
  const graders = [...new Set(records.filter((r) => r.source === 'new').map((r) => r.grader))].sort();
  const out = { refused: false, frozen_hash: manifest.frozen_hash, n_samples: manifest.samples.length, graders: {}, agreement: {}, voice: null, strata_labels: {} };
  for (const g of graders) {
    const recs = records.filter((r) => r.grader === g && r.source === 'new');
    const versions = new Set(recs.map((r) => `${r.grader_version}|${r.settings_hash}`));
    const passes = [...new Set(recs.map((r) => r.pass_id))].sort();
    const per = {};
    for (const p of passes) {
      const pr = recs.filter((r) => r.pass_id === p);
      const seen = new Set(pr.map((r) => r.sample_id));
      per[p] = { graded: pr.filter(VALID).length, errors: pr.filter((r) => r.error).length, missing: manifest.samples.filter((s) => !seen.has(s.sample_id)).length,
        pass_count: pr.filter((r) => VALID(r) && r.grade === 'PASS').length, n: manifest.samples.length };
    }
    // T3: flips between every pair of passes, on samples valid in both; errors excluded and counted.
    const flips = [];
    for (let i = 0; i < passes.length; i++) for (let j = i + 1; j < passes.length; j++) {
      const a = new Map(recs.filter((r) => r.pass_id === passes[i]).map((r) => [r.sample_id, r]));
      const b = new Map(recs.filter((r) => r.pass_id === passes[j]).map((r) => [r.sample_id, r]));
      let k = 0, n = 0, excluded = 0; const scoreDiffs = [];
      for (const s of manifest.samples) {
        const x = a.get(s.sample_id), y = b.get(s.sample_id);
        if (!x || !y || !VALID(x) || !VALID(y)) { excluded++; continue; }
        n++; if (x.grade !== y.grade) k++;
        if (typeof x.score === 'number' && typeof y.score === 'number') scoreDiffs.push(Math.abs(x.score - y.score));
      }
      flips.push({ passes: [passes[i], passes[j]], ...wilson(k, n), excluded, score_max_abs_diff: scoreDiffs.length ? Math.max(...scoreDiffs) : null,
        note: k === 0 && n ? `0 flips observed; 95% upper bound ${(wilson(0, n).hi * 100).toFixed(1)}% (not a determinism guarantee)` : null });
    }
    // T2: timing per phase, on all attempts and on successes; workload and concurrency reported.
    const timing = {};
    for (const phase of ['cold', 'warm']) {
      const all = recs.filter((r) => r.phase === phase && typeof r.latency_ms === 'number');
      const ok = all.filter(VALID);
      timing[phase] = { attempts: all.length, failures: all.length - ok.length, median_ms: quant(ok.map((r) => r.latency_ms), 0.5), p90_ms: quant(ok.map((r) => r.latency_ms), 0.9) };
    }
    out.graders[g] = { config_fixed: versions.size === 1, configs: [...versions], passes: per, flips, timing, concurrency: [...new Set(recs.map((r) => r.concurrency))] };
  }
  // Matched timing: only comparable when graders ran the same samples at the same concurrency.
  const conc = new Set(graders.flatMap((g) => out.graders[g].concurrency));
  out.timing_matched = conc.size === 1 && graders.every((g) => Object.values(out.graders[g].passes).every((p) => p.missing === 0));
  // Agreement: candidate vs incumbent (new grades, first pass), and incumbent replay vs its historical grades. Never 'accuracy'.
  const first = (g, src) => { const rs = records.filter((r) => r.grader === g && r.source === src); const p = [...new Set(rs.map((r) => r.pass_id))].sort()[0]; return new Map(rs.filter((r) => r.pass_id === p && VALID(r)).map((r) => [r.sample_id, r.grade])); };
  const agree = (A, B) => { const pairs = [...A].filter(([id]) => B.has(id)).map(([id, g]) => [g, B.get(id)]); return { ...wilson(pairs.filter(([a, b]) => a === b).length, pairs.length), kappa: kappa(pairs), meaning: 'agreement only, not correctness' }; };
  if (incumbent) {
    const inc = first(incumbent, 'new');
    const hist = first(incumbent, 'historical');
    if (hist.size) out.agreement['incumbent-replay-vs-historical'] = agree(inc, hist);
    for (const c of candidates) out.agreement[`${c}-vs-incumbent-replay`] = agree(first(c, 'new'), inc);
  }
  // Fitted probes: report label strata so no pooled claim hides them.
  for (const s of manifest.samples) out.strata_labels[s.label ?? 'unlabelled'] = (out.strata_labels[s.label ?? 'unlabelled'] || 0) + 1;
  // T4: voice validity needs independent, blinded human labels with provenance. Anything else is refused as evidence.
  const human = labels.filter((l) => l.kind === 'human' && l.independent === true && l.blinded_to_graders === true && l.blinded_to_source === true && l.labeller_id && l.provenance);
  const rejected = labels.filter((l) => !human.includes(l)).map((l) => `${l.sample_id}: ${l.kind ?? 'unknown'} label not usable for voice validity`);
  if (!human.length) out.voice = { status: 'inconclusive', reason: 'no independent blinded human voice judgments (GS3-proof-limits)', rejected };
  else {
    const H = new Map(human.filter((l) => l.label !== 'ambiguous').map((l) => [l.sample_id, l.label]));
    out.voice = { status: 'measured', n_human: human.length, ambiguous: human.filter((l) => l.label === 'ambiguous').length, rejected,
      per_grader: Object.fromEntries(graders.map((g) => [g, agree(first(g, 'new'), H)])) };
  }
  return out;
}

module.exports = { sha, freezeSample, checkManifest, OPT, analyse, wilson, kappa };
