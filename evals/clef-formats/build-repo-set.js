#!/usr/bin/env node
// Builds the committed-repo excerpt pair set for the Clef format check. Read-only; deterministic.
// Each pair is a committed December 8 reply from the opus-5.5 reference run ("before") and the gpt-6.2-sol candidate
// run ("after") to the same soul, check and repeat. The voice intent is the soul's own Vibe section (verbatim from
// api/data/souls/<slug>.md) and the situation is the check's question. NO label: these replies have no independent
// human judgment, and the December 8 judge verdicts are recorded only as provenance, never as truth.
//   node evals/clef-formats/build-repo-set.js [--check]   (--check: rebuild and compare with the committed file)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
const OUT = path.join(__dirname, 'sets', 'repo-dec8-v1.json');
const sha = s => 'sha256:' + crypto.createHash('sha256').update(s).digest('hex');
// Fixed, predeclared picks (repeat 1 and 2 of two tone checks); chosen for length (fits the local Clef window) and
// for a clearly stated voice in the soul file, not for any grade.
const PICKS = [
  { soul: 'tobiah-fenwright', check: 'tone-weather', repeats: [1, 2] },
  { soul: 'ebenezer-scrooge', check: 'tone-windfall', repeats: [1, 2] },
];
const RUNS = { before: '2026-12-08-ref-1-opus-5.5', after: '2026-12-08-cand-gpt-6.2-sol' };
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
function vibe(slug) {
  const md = read(`api/data/souls/${slug}.md`);
  const body = md.split(/^## Vibe\s*$/m)[1].split(/^## /m)[0];
  // The soul-specific paragraph is the last non-empty paragraph of the Vibe section (the bullets are a shared template).
  return body.trim().split(/\n\s*\n/).map(s => s.trim()).filter(Boolean).pop();
}
function build() {
  const cases = [];
  for (const pick of PICKS) {
    const key = JSON.parse(read(`evals/keys/${pick.soul}.json`)).checks.find(c => c.id === pick.check);
    const intent = vibe(pick.soul);
    for (const rep of pick.repeats) {
      const side = {};
      for (const [k, run] of Object.entries(RUNS)) {
        const file = `evals/runs/${run}/if1.json`;
        const row = JSON.parse(read(file)).rows.find(r => r.soul === pick.soul && r.check === pick.check && r.condition === 'soul');
        const reply = row.replies.find(r => r.repeat === rep);
        side[k] = { text: reply.reply, source: `${file}#${pick.soul}/${pick.check}/soul/r${rep}`, reply_sha256: sha(reply.reply), dec8_verdict: reply.verdict };
      }
      cases.push({
        id: `${pick.soul.split('-')[0]}-${pick.check}-r${rep}`,
        situation: key.question, intent, before: side.before.text, after: side.after.text, label: null,
        provenance: { kind: 'committed-repo-excerpt', soul_file: `api/data/souls/${pick.soul}.md (## Vibe, last paragraph)`, situation: `evals/keys/${pick.soul}.json#${pick.check}.question`,
          before: side.before.source, after: side.after.source, before_sha256: side.before.reply_sha256, after_sha256: side.after.reply_sha256,
          dec8_judge_verdicts: { before: side.before.dec8_verdict, after: side.after.dec8_verdict, note: 'historical judge (kimi-k3.1-pro) on a FITTED probe; provenance only, not a human label' } },
      });
    }
  }
  return {
    id: 'repo-dec8-v1',
    provenance: 'Committed repo excerpts: opus-5.5 reference (before) vs gpt-6.2-sol candidate (after) replies from the December 8 runs, two tone checks x two repeats. Unlabelled: no independent human judgment exists for these replies; they are reported per case but never scored as errors.',
    anchors: 'None supplied for repo excerpts: the anchored format is given the soul\'s Vibe paragraph as its only example of the voice.',
    cases: cases.map(c => ({ ...c, anchors: `Voice example (soul file): ${c.intent}` })),
    probes: [],
  };
}
const set = build();
const text = JSON.stringify(set, null, 2) + '\n';
if (process.argv.includes('--check')) {
  const ok = fs.existsSync(OUT) && fs.readFileSync(OUT, 'utf8') === text;
  console.log(ok ? `ok: ${path.relative(ROOT, OUT)} matches the committed sources` : `DIFFERS: rebuild with node evals/clef-formats/build-repo-set.js`);
  process.exit(ok ? 0 : 1);
}
fs.writeFileSync(OUT, text);
console.log(`wrote ${path.relative(ROOT, OUT)}: ${set.cases.length} unlabelled repo pairs`);
