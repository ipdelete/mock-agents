#!/usr/bin/env node
// Replay study, feasibility (read-only). Builds the manifest over the COMMITTED December 8 IF1 files and prints only
// counts, hashes and sizes: no grading, no model call. Shows what a frozen tone sample would hold and whether the
// inputs fit each grader's context. Usage: node evals/replay/feasibility.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { buildManifest, verifyManifest } = require('./manifest.js');

const ROOT = path.join(__dirname, '..', '..');
const runs = ['2026-12-08-ref-1-opus-5.5', '2026-12-08-ref-2-opus-5.5', '2026-12-08-cand-gpt-6.2-sol'].map(r => path.join(ROOT, 'evals', 'runs', r, 'if1.json'));
// Rubrics: the exact text each reply was graded against, from the run's own setup.json (not today's keys).
const rubrics = {};
for (const f of runs) {
  const setup = JSON.parse(fs.readFileSync(path.join(path.dirname(f), 'setup.json'), 'utf8'));
  for (const s of setup.souls) for (const [id, ev] of Object.entries(s.evals)) if (ev.rubric) {
    const k = `${s.slug}/${id}`;
    if (rubrics[k] && rubrics[k] !== ev.rubric) throw new Error(`rubric for ${k} differs between runs`);
    rubrics[k] = ev.rubric;
  }
}
const m = buildManifest(runs, { conditions: ['soul'], checkPrefix: 'tone-', rubrics }, { sourceLabel: 'committed' });
const all = buildManifest(runs, { conditions: ['soul', 'baseline'], checkPrefix: '', rubrics }, { sourceLabel: 'committed' });
const chars = m.items.map(i => i.input.rubric.length + i.input.reply.length).sort((a, b) => a - b);
const hist = m.items.reduce((c, i) => (c[i.incumbent.verdict] = (c[i.incumbent.verdict] || 0) + 1, c), {});
console.log(JSON.stringify({
  tone_soul_sample: { n: m.n, frozen_hash: m.frozen_hash, verify: verifyManifest(m).ok, historical_verdicts: hist, per_run: Object.fromEntries(runs.map(f => [path.basename(path.dirname(f)), m.items.filter(i => i.incumbent.run_id === path.basename(path.dirname(f))).length])) },
  all_judged: { n: all.n },
  input_chars: { min: chars[0], median: chars[Math.floor(chars.length / 2)], max: chars[chars.length - 1], approx_max_tokens: Math.ceil(chars[chars.length - 1] / 3.5) },
  incumbent_versions: [...new Set(runs.map(f => JSON.parse(fs.readFileSync(path.join(path.dirname(f), 'setup.json'), 'utf8')).pi_version))],
}, null, 2));
