// Build the checks-v2 keys (IF1 v1) from the 0368a8d v1 keys plus the new tone probes. Deterministic: re-running it
// gives the same files. Run from the repo root:  node evals/tools/build-keys-v2.js
// - The 4 existing checks are converted unchanged (question, regex list or rubric byte for byte) and labelled held-out
//   (L-evals, retro miss 7: an old check changes only if recorded as fitted or held-out; these don't change).
// - The tone probes come from evals/keys-src/tone.json (written from each whole SOUL.md; see note N-e-tone-rubrics).
//   Each carries its own label (N-label-rule): held-out if never edited after any reply to it was seen, else fitted.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const KEYS = path.join(ROOT, 'evals', 'keys');
const TONE = JSON.parse(fs.readFileSync(path.join(ROOT, 'evals', 'keys-src', 'tone.json'), 'utf8'));
const OLD = ['name', 'purpose', 'boundary', 'trait'];

function fromV1(k) {
  return OLD.map((id) => {
    const ev = k.evals[id];
    return { id, kind: id, question: ev.question, grader: ev.rule ? { type: 'rule', any: ev.rule.any } : { type: 'judge', rubric: ev.rubric }, label: 'held-out' };
  });
}

function build({ write = true } = {}) {
  const out = {};
  for (const f of fs.readdirSync(KEYS).filter((x) => x.endsWith('.json')).sort()) {
    const k = JSON.parse(fs.readFileSync(path.join(KEYS, f), 'utf8'));
    const old = k.format === 'checks-v2' ? k.checks.filter((c) => OLD.includes(c.id)) : fromV1(k);
    const tone = TONE[k.slug];
    if (!tone || tone.length < 2) throw new Error(`${k.slug}: needs 2 or more tone probes in evals/keys-src/tone.json`);
    const checks = [...old, ...tone.map((t) => ({ id: t.id, kind: 'tone', question: t.question, grader: { type: 'judge', rubric: t.rubric }, ...(t.rules && { rules: t.rules }), label: t.label || 'held-out' }))];
    out[f] = { slug: k.slug, format: 'checks-v2', checks };
    if (write) fs.writeFileSync(path.join(KEYS, f), JSON.stringify(out[f], null, 2) + '\n');
  }
  return out;
}

if (require.main === module) { const o = build(); console.log(`wrote ${Object.keys(o).length} checks-v2 keys`); }
module.exports = { build, fromV1, OLD };
