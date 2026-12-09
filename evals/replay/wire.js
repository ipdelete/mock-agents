// I-replay-evidence v1 wire (ruling N-replay-contract v1): flat per-call records, JSON Lines, appended as each call
// finishes so a partial run stays visible. Bound to a frozen sample manifest: unknown samples, input drift and
// duplicate keys are refused before writing. Node stdlib only.
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');

const WIRE_VERSION = 'I-replay-evidence/v1';
// Canonical JSON (sorted keys) so grader_version and settings serialize the same way every time.
function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
const sha = s => 'sha256:' + crypto.createHash('sha256').update(s).digest('hex');

// Required A1 fields (assessment OPT-A1 needs) plus the binding fields the ruling asks for.
const REQUIRED = ['wire', 'manifest_hash', 'replay_id', 'sample_id', 'input_hash', 'input_hash_at_call', 'grader', 'grader_version', 'settings_hash', 'pass_id', 'source', 'grade', 'score', 'error', 'latency_ms', 'phase', 'concurrency', 'cache_policy', 'order_index', 'started_at'];

/** Map one runner evidence row (graders.js runReplay) to a flat A1 wire record. */
function toWire(row, { manifestHash, concurrency, orderIndex }) {
  return {
    wire: WIRE_VERSION,
    manifest_hash: manifestHash,
    replay_id: row.replay_id,
    sample_id: row.sample_id,
    input_hash: row.input_hash,
    input_hash_at_call: row.input_hash_at_call ?? row.input_hash,
    grader: row.grader,
    grader_kind: row.grader_kind,
    grader_version: canonical(row.grader_version),
    settings_hash: row.settings_hash,
    pass_id: String(row.pass),
    source: 'new',
    grade: row.verdict ?? null,
    score: typeof row.score === 'number' ? row.score : null,
    error: row.failure ? row.failure.kind : null,
    error_detail: row.failure ? String(row.failure.message || '').slice(0, 300) : null,
    latency_ms: typeof row.latency_ms === 'number' ? Math.round(row.latency_ms * 1000) / 1000 : null,
    phase: row.phase,
    idle_gap_ms: row.idle_gap_ms ?? null,
    concurrency,
    cache_policy: row.cache_policy,
    order_index: orderIndex,
    started_at: row.started_at,
    // Runner-row names, kept so assessment's adaptReplayRow (contract.js) maps the wire as-is.
    pass: row.pass,
    verdict: row.verdict ?? null,
    failure: row.failure ? { kind: row.failure.kind, message: String(row.failure.message || '').slice(0, 300) } : null,
  };
}

/**
 * A writer bound to a frozen manifest ({frozen_hash, samples:[{sample_id, input_hash}]}, assessment's freezeSample
 * shape). write() validates and appends one line; it throws (and writes nothing) on an unknown sample, an input hash
 * that differs from the manifest, a duplicate (sample, grader, pass) key, or a malformed record.
 */
function openWriter(file, manifest) {
  if (!manifest || !manifest.frozen_hash || !Array.isArray(manifest.samples)) throw new Error('writer needs a frozen manifest {frozen_hash, samples}');
  const expected = new Map(manifest.samples.map(s => [s.sample_id, s.input_hash]));
  const seen = new Set();
  // Resume: keep existing lines (appendable), refuse a file from another manifest.
  if (fs.existsSync(file)) for (const line of fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)) {
    const r = JSON.parse(line);
    if (r.manifest_hash !== manifest.frozen_hash) throw new Error(`${file} holds records from manifest ${r.manifest_hash}`);
    seen.add(`${r.sample_id}|${r.grader}|${r.pass_id}`);
  }
  return {
    file, seen,
    write(rec) {
      for (const k of REQUIRED) if (!(k in rec)) throw new Error(`record missing ${k}`);
      if (rec.wire !== WIRE_VERSION) throw new Error(`wire ${rec.wire}`);
      if (rec.manifest_hash !== manifest.frozen_hash) throw new Error(`record for manifest ${rec.manifest_hash}, writer bound to ${manifest.frozen_hash}`);
      if (!expected.has(rec.sample_id)) throw new Error(`unknown sample ${rec.sample_id}`);
      if (expected.get(rec.sample_id) !== rec.input_hash) throw new Error(`input drift on ${rec.sample_id}`);
      if (rec.input_hash_at_call !== rec.input_hash && rec.error !== 'input_hash_mismatch') throw new Error(`input drift at call on ${rec.sample_id}`);
      if (rec.source !== 'new') throw new Error('replay writes source=new only; historical labels stay separate');
      if ((rec.grade === null) === (rec.error === null)) throw new Error(`${rec.sample_id}: exactly one of grade and error must be set`);
      if (rec.grade !== null && !['PASS', 'FAIL'].includes(rec.grade)) throw new Error(`grade ${rec.grade}`);
      if (!['cold', 'warm'].includes(rec.phase)) throw new Error(`phase ${rec.phase}`);
      const key = `${rec.sample_id}|${rec.grader}|${rec.pass_id}`;
      if (seen.has(key)) throw new Error(`duplicate record ${key}`);
      seen.add(key);
      fs.appendFileSync(file, JSON.stringify(rec) + '\n');
    },
  };
}

/** Read a wire file back (for assessment's OPT A1-records). */
function readWire(file) { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)); }

module.exports = { WIRE_VERSION, REQUIRED, canonical, sha, toWire, openWriter, readWire };
