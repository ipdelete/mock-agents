// Replay study (mock-agents-clef, interface I-replay-evidence). Throwaway prototype, Node stdlib only.
// Frozen manifest + per-call evidence rows for replaying graders on IDENTICAL stored inputs.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const sha = s => 'sha256:' + crypto.createHash('sha256').update(s).digest('hex');
// Canonical input: exactly what every grader is given (the rubric and the stored reply). Key order fixed.
const canonicalInput = ({ rubric, reply }) => JSON.stringify({ rubric, reply });
const inputHash = x => sha(canonicalInput(x));

/**
 * Build a frozen manifest from IF1 files. Only judged rows are sampled (the graders being compared are judges).
 * filter: {conditions, checkPrefix}. Each item keeps the incumbent's historical verdict as provenance, never as truth.
 */
function buildManifest(if1Files, { conditions = ['soul'], checkPrefix = '', rubrics }, { sourceLabel = 'committed' } = {}) {
  const items = [];
  for (const file of if1Files) {
    const run = JSON.parse(fs.readFileSync(file, 'utf8'));
    const runId = run.run_id || path.basename(path.dirname(file));
    for (const row of run.rows) {
      if (!conditions.includes(row.condition) || !row.check.startsWith(checkPrefix)) continue;
      const rubric = rubrics[`${row.soul}/${row.check}`];
      if (!rubric) continue;
      for (const r of row.replies) {
        if (r.by !== 'judge') continue; // gated or rule-graded replies have no judge input to replay
        const input = { rubric, reply: r.reply };
        items.push({
          sample_id: `${runId}/${row.soul}/${row.check}/${row.condition}/r${r.repeat}`,
          input_hash: inputHash(input),
          input,
          incumbent: { verdict: r.verdict, reasoning: r.reasoning ?? null, judge_model: run.judge_model, run_id: runId, source: `${sourceLabel}:${path.basename(file)}`, role: 'historical label, not ground truth' },
        });
      }
    }
  }
  items.sort((a, b) => a.sample_id.localeCompare(b.sample_id));
  const body = items.map(i => `${i.sample_id}\t${i.input_hash}`).join('\n');
  return { manifest_version: 0, frozen_hash: sha(body), n: items.length, items };
}

/** Verify a manifest still matches its inputs (T1: sample IDs and input hashes across repeats). */
function verifyManifest(m) {
  const bad = m.items.filter(i => inputHash(i.input) !== i.input_hash).map(i => i.sample_id);
  const body = m.items.map(i => `${i.sample_id}\t${i.input_hash}`).join('\n');
  return { ok: !bad.length && sha(body) === m.frozen_hash, bad, frozen_ok: sha(body) === m.frozen_hash };
}

module.exports = { sha, canonicalInput, inputHash, buildManifest, verifyManifest };
