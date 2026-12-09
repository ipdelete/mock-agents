#!/usr/bin/env node
// Freeze the assessment protocol (v1) from the committed December 8 runs. Score-blind: only sample ids and input
// hashes leave this script's reader; verdicts, reasoning and scores are never passed to selection.
// Usage: node evals/study/assess/freeze.js <repo-root> <out.json>
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { sha } = require('./assess.js');
const { freezeProtocol } = require('./contract.js');

const [root, out] = process.argv.slice(2);
if (!root || !out) { console.error('usage: freeze.js <repo-root> <out.json>'); process.exit(2); }
const RUNS = ['2026-12-08-ref-1-opus-5.5', '2026-12-08-ref-2-opus-5.5', '2026-12-08-cand-gpt-6.2-sol'];
const rubrics = {};
const items = [];
for (const run of RUNS) {
  const setup = JSON.parse(fs.readFileSync(path.join(root, 'evals/runs', run, 'setup.json'), 'utf8'));
  for (const s of setup.souls) for (const [c, ev] of Object.entries(s.evals)) if (ev.rubric) {
    const k = `${s.slug}/${c}`;
    if (rubrics[k] && rubrics[k] !== ev.rubric) throw new Error(`rubric for ${k} differs between runs`);
    rubrics[k] = ev.rubric;
  }
  const if1 = JSON.parse(fs.readFileSync(path.join(root, 'evals/runs', run, 'if1.json'), 'utf8'));
  for (const row of if1.rows) {
    if (row.condition !== 'soul' || !row.check.startsWith('tone-')) continue;
    for (const r of row.replies) {
      if (r.by !== 'judge') continue; // gate-failed or rule-graded: no judge input to replay
      // Same canonical input and id scheme as replay's manifest.js (d525f04), reproduced independently.
      items.push({ sample_id: `${if1.run_id}/${row.soul}/${row.check}/soul/r${r.repeat}`, input_hash: sha(JSON.stringify({ rubric: rubrics[`${row.soul}/${row.check}`], reply: r.reply })) });
    }
  }
}
items.sort((a, b) => a.sample_id.localeCompare(b.sample_id));
const protocol = freezeProtocol(items, {
  seed: 'mock-agents-clef/assessment/v1',
  perStratum: 2,
  graders: ['incumbent', 'clef'],
  passes: ['1', '2'],
  concurrency: 1,
  stopFailureRate: 0.05,
  notes: 'See PROTOCOL.md (v1). Frame = 149 judged soul-condition tone replies; sample = 2 per run x soul x tone-check stratum (30 strata).',
});
fs.writeFileSync(out, JSON.stringify(protocol, null, 2) + '\n');
console.log(`frame ${protocol.source_frame.n} (${protocol.source_frame.frame_hash}); sample ${protocol.manifest.samples.length}; manifest ${protocol.manifest.frozen_hash}; protocol ${protocol.protocol_hash}`);
