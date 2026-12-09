// Assessment side of I-replay-evidence v1 (N-replay-contract v1): A1 flat per-call records.
// - adaptReplayRows(): the tested field map from replay's evidence rows to A1 records.
// - contractCheck(): executable cross-area checks: manifest binding, unknown or duplicate keys, input drift,
//   verdict XOR failure, nonempty matched rows, failure counts, historical rows kept out of timing and repeats.
// - freezeProtocol(): picks the predeclared stratified sample from a replay manifest's ids and strata only (no verdicts).
// Node stdlib only. No model calls. Reads files only when a caller passes paths (CLI), never in tests.
'use strict';
const { sha, freezeSample, analyse, OPT } = require('./assess.js');

/** Map one replay evidence row (replay study d525f04 field names) to an A1 record. */
function adaptReplayRow(r, { concurrency }) {
  if (concurrency == null) throw new Error('concurrency must be set explicitly (N-replay-contract v1)');
  return {
    sample_id: r.sample_id,
    input_hash: r.input_hash,
    input_hash_at_call: r.input_hash_at_call ?? r.input_hash,
    replay_id: r.replay_id,
    grader: r.grader,
    grader_kind: r.grader_kind ?? null,
    grader_version: typeof r.grader_version === 'string' ? r.grader_version : JSON.stringify(r.grader_version ?? null),
    settings_hash: r.settings_hash,
    cache_policy: r.cache_policy ?? null,
    pass_id: String(r.pass),
    source: 'new',
    grade: r.failure ? null : r.verdict ?? null,
    score: typeof r.score === 'number' ? r.score : null,
    error: r.failure ? (r.failure.kind || 'error') : null,
    latency_ms: typeof r.latency_ms === 'number' ? r.latency_ms : null,
    phase: r.phase ?? null,
    concurrency,
  };
}
const adaptReplayRows = (rows, opts) => rows.map((r) => adaptReplayRow(r, opts));

/** Historical December 8 labels as A1 records: source=historical, never timed, never a repeat pass. */
function historicalRecords(items, grader) {
  return items.filter((i) => i.incumbent).map((i) => ({
    sample_id: i.sample_id, input_hash: i.input_hash, grader, grader_version: 'historical', settings_hash: null, pass_id: 'historical', source: 'historical',
    grade: i.incumbent.verdict ?? null, score: null, error: null, latency_ms: null, phase: null, concurrency: null,
  }));
}

/**
 * Executable contract checks over A1 records for a frozen protocol. Returns {ok, problems, counts}.
 * The protocol says which graders and passes are expected, so missing rows are counted, not ignored.
 */
function contractCheck(protocol, records) {
  const problems = [];
  const sample = new Map(protocol.manifest.samples.map((s) => [s.sample_id, s.input_hash]));
  const seen = new Set();
  const counts = {};
  for (const r of records) {
    if (r.source !== 'new' && r.source !== 'historical') problems.push(`${r.sample_id}: source must be new or historical`);
    if (!sample.has(r.sample_id)) { problems.push(`unknown sample ${r.sample_id}`); continue; }
    if (sample.get(r.sample_id) !== r.input_hash) problems.push(`${r.sample_id}: input hash differs from the frozen sample`);
    if (r.input_hash_at_call && r.input_hash_at_call !== r.input_hash) problems.push(`${r.sample_id}: input drift at call time`);
    if (r.source === 'historical') {
      if (r.latency_ms != null || r.phase != null) problems.push(`${r.sample_id}: historical row carries timing`);
      if (r.pass_id !== 'historical') problems.push(`${r.sample_id}: historical row used as a repeat pass`);
      continue;
    }
    const key = `${r.grader}|${r.pass_id}|${r.sample_id}`;
    if (seen.has(key)) problems.push(`duplicate key ${key}`);
    seen.add(key);
    if ((r.grade === null) === (r.error === null)) problems.push(`${key}: needs exactly one of grade or error`);
    if (r.grade !== null && !['PASS', 'FAIL'].includes(r.grade)) problems.push(`${key}: grade ${r.grade}`);
    if (!['cold', 'warm'].includes(r.phase)) problems.push(`${key}: phase ${r.phase}`);
    if (r.concurrency !== protocol.concurrency) problems.push(`${key}: concurrency ${r.concurrency}, protocol says ${protocol.concurrency}`);
    if (r.error === null && typeof r.latency_ms !== 'number') problems.push(`${key}: graded row without latency`);
    const c = (counts[r.grader] ||= { rows: 0, graded: 0, failures: 0, failure_kinds: {}, missing: 0, matched_warm: 0 });
    c.rows++; if (r.error) { c.failures++; c.failure_kinds[r.error] = (c.failure_kinds[r.error] || 0) + 1; } else c.graded++;
  }
  // Fixed configuration per grader across passes (T3).
  for (const g of protocol.graders) {
    const cfg = new Set(records.filter((r) => r.source === 'new' && r.grader === g).map((r) => `${r.grader_version}|${r.settings_hash}|${r.cache_policy}`));
    if (cfg.size > 1) problems.push(`${g}: version, settings or cache policy changed between passes`);
  }
  // Coverage: every grader x pass x sample present (a row, graded or failed). Missing is counted, never silent.
  for (const g of protocol.graders) {
    const c = (counts[g] ||= { rows: 0, graded: 0, failures: 0, failure_kinds: {}, missing: 0, matched_warm: 0 });
    for (const p of protocol.passes) for (const id of sample.keys()) if (!seen.has(`${g}|${p}|${id}`)) c.missing++;
  }
  // Matched warm rows: sample x pass graded warm by every grader. Must be nonempty for a timing comparison.
  const warmOk = (g, p, id) => records.some((r) => r.source === 'new' && r.grader === g && r.pass_id === p && r.sample_id === id && r.phase === 'warm' && r.error === null);
  let matched = 0;
  for (const p of protocol.passes) for (const id of sample.keys()) if (protocol.graders.every((g) => warmOk(g, p, id))) matched++;
  for (const g of protocol.graders) counts[g].matched_warm = matched;
  if (matched === 0) problems.push('no matched warm rows across graders: timing cannot be compared');
  for (const g of protocol.graders) if (!counts[g].graded) problems.push(`${g}: no graded rows`);
  // Stop rule (predeclared): more than the failure ceiling for any grader ends the batch as a result, not a retry.
  const stop = protocol.graders.filter((g) => counts[g].rows && (counts[g].failures + counts[g].missing) / (protocol.passes.length * sample.size) > protocol.stop_failure_rate);
  return { ok: problems.length === 0, problems, counts, matched_warm: matched, stop_rule_triggered: stop };
}

/**
 * Freeze the predeclared protocol from replay's manifest items (ids and hashes only; verdicts are dropped before
 * selection). Stratified: each run x soul x tone check stratum contributes `perStratum` items by seeded hash order.
 */
function freezeProtocol(items, { seed, perStratum, graders, passes, concurrency, stopFailureRate, notes }) {
  const cands = items.map((i) => {
    const [run, soul, check, condition] = i.sample_id.split('/');
    return { sample_id: i.sample_id, input_hash: i.input_hash, soul, check, model: run, condition, label: 'fitted' };
  });
  const manifest = freezeSample(cands, { seed, perStratum });
  const body = { manifest_hash: manifest.frozen_hash, graders, passes, concurrency, stop_failure_rate: stopFailureRate };
  return { protocol_version: 1, ...body, protocol_hash: sha(JSON.stringify(body)), manifest, source_frame: { n: items.length, frame_hash: sha(items.map((i) => `${i.sample_id}\t${i.input_hash}`).join('\n')) }, notes };
}

module.exports = { adaptReplayRow, adaptReplayRows, historicalRecords, contractCheck, freezeProtocol, analyse, OPT };
