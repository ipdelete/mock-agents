// The pre-registered regression rule (P-e-rule, T1/T2; note N-e-rule-prereg). Pure functions over IF1 rows, read
// through readIF1. Platform's compare (P-h-compare) calls verdict() rather than re-implementing it.
//
// Definitions, per soul x check x condition='soul' (the baseline is reported, not judged):
//   pass rate p = pass / n_valid, where n_valid = n - error (errored calls are excluded from the rate; see below).
//   noise band B(check) = the largest |pass_ref1 - pass_ref2| over the same soul x check across the reference reruns,
//     measured, never assumed; with R reference runs, the largest pairwise swing. B is per soul x check.
//   reference pass count = the MINIMUM pass count over the reference runs (a conservative reference: a drop must beat
//     the worst reference run, not the best).
//   worse:  candidate pass < reference_min pass - B, i.e. the drop beyond the worst reference exceeds the band.
//   better: candidate pass > reference_max pass + B.
//   same:   otherwise.
//   inconclusive (no verdict): any errored call in a compared row (n_valid < n), or rows with different n, or a missing
//     row. Errors are never read as fails or passes; the report shows them.
// Repeat count: N = 5 per soul x check x condition (not 3). With N = 3 a band of 1 leaves only a 3->0 drop detectable,
// and the prior case already saw 3/3 -> 1/3 swings (A2), so a 2-pass drop could never show. With N = 5 and a band of 1,
// drops of 2 or more from the worst reference show. If a measured band is 2 or more for a check, that check is reported
// as "too noisy at N = 5" in the summary instead of being given a verdict that can only flag 5->0 or 5->1 drops.
'use strict';
const { readIF1 } = require('./if1-read.js');

const REPEATS = 5;
const NOISY_BAND = 2;
const key = (r) => `${r.soul}\t${r.check}`;

function soulRows(file) { return new Map(readIF1(file).filter((r) => r.condition === 'soul').map((r) => [key(r), r])); }

/** Band per soul x check from two or more reference runs of the same setup. */
function band(refFiles) {
  if (refFiles.length < 2) throw new Error('the noise band needs at least 2 reference runs (T2: measured, not assumed)');
  const runs = refFiles.map(soulRows);
  const out = new Map();
  for (const k of runs[0].keys()) {
    const rows = runs.map((m) => m.get(k));
    if (rows.some((r) => !r)) { out.set(k, { band: null, why: 'missing in a reference run' }); continue; }
    if (rows.some((r) => r.error)) { out.set(k, { band: null, why: 'errored calls in a reference run' }); continue; }
    if (new Set(rows.map((r) => r.n)).size > 1) { out.set(k, { band: null, why: 'reference runs differ in n' }); continue; }
    const p = rows.map((r) => r.pass);
    out.set(k, { band: Math.max(...p) - Math.min(...p), refMin: Math.min(...p), refMax: Math.max(...p), n: rows[0].n });
  }
  return out;
}

/** worse | same | better | inconclusive | too-noisy, per soul x check, for a candidate run against measured reference runs. */
function verdict(refFiles, candFile) {
  const b = band(refFiles), cand = soulRows(candFile), out = [];
  for (const [k, ref] of b) {
    const [soul, check] = k.split('\t');
    const c = cand.get(k);
    let v, why = null;
    if (ref.band === null) { v = 'inconclusive'; why = ref.why; }
    else if (!c) { v = 'inconclusive'; why = 'missing in the candidate run'; }
    else if (c.error) { v = 'inconclusive'; why = `${c.error} errored call(s) in the candidate`; }
    else if (c.n !== ref.n) { v = 'inconclusive'; why = `candidate n ${c.n} differs from reference n ${ref.n}`; }
    else if (ref.band >= NOISY_BAND) { v = 'too-noisy'; why = `band ${ref.band} at n ${ref.n}`; }
    else if (c.pass < ref.refMin - ref.band) v = 'worse';
    else if (c.pass > ref.refMax + ref.band) v = 'better';
    else v = 'same';
    out.push({ soul, check, verdict: v, why, band: ref.band, refMin: ref.refMin ?? null, refMax: ref.refMax ?? null, candidate: c ? c.pass : null, n: ref.n ?? null });
  }
  return out;
}

module.exports = { verdict, band, REPEATS, NOISY_BAND };
