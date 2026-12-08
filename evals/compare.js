#!/usr/bin/env node
// Compare a candidate eval run with stored reference runs: marks each soul x check worse, same, better, inconclusive or
// too-noisy with evals' pre-registered rule (evals/rule.js), and writes the side-by-side report.
// Usage: node evals/compare.js --reference DIR --reference DIR --candidate DIR [options]   (--help)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { readRun, compare, verdictTable, report } = require('./compare-lib.js');

const HELP = `usage: node evals/compare.js --reference <run dir> --reference <run dir> [...] --candidate <run dir> [options]

  --reference DIR     a stored reference run (a folder holding if1.json). Give it 2 or more times: runs of the same
                      setup on the reference model. The largest swing between them is the noise band.
  --candidate DIR     the run to judge against them (e.g. the same souls on a new model)
  --out FILE          write the side-by-side report here (default <candidate>/report.md)
  --all               show every check side by side, not only those marked worse, inconclusive or too-noisy
  --allow-soul-change compare runs whose SOUL.md differs (a soul-edit comparison; noted in the report)
  --allow-key-change  compare runs whose check text or labels differ (otherwise refused)

The verdicts come from evals/rule.js (pre-registered, note N-e-rule-prereg). Refuses (exit 2, no report) fewer than 2
reference runs, reference runs on different models, and runs that differ in soul delivery, judge model or repeats, or
whose checks or SOUL.md differ, unless allowed. Exits 1 if any check is worse, 0 otherwise.`;

function parse(argv) {
  const o = { references: [], all: false, allowSoulChange: false, allowKeyChange: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') return { help: true };
    if (a === '--all') { o.all = true; continue; }
    if (a === '--allow-soul-change') { o.allowSoulChange = true; continue; }
    if (a === '--allow-key-change') { o.allowKeyChange = true; continue; }
    if (!['--reference', '--candidate', '--out'].includes(a)) throw new Error(`unknown option '${a}'`);
    if (argv[i + 1] === undefined) throw new Error(`${a} needs a value`);
    const v = argv[++i];
    if (a === '--reference') o.references.push(v); else o[a.slice(2)] = v;
  }
  if (!o.references.length) throw new Error('--reference is required (twice: the noise band needs 2 reference runs)');
  if (!o.candidate) throw new Error('--candidate is required');
  return o;
}

try {
  const o = parse(process.argv.slice(2));
  if (o.help) { process.stdout.write(HELP + '\n'); process.exit(0); }
  const refs = o.references.map(readRun), cand = readRun(o.candidate);
  const res = compare(refs, cand, o);
  if (res.refused.length) {
    process.stderr.write(`refusing to compare:\n${res.refused.map(m => `  - ${m}`).join('\n')}\n`);
    process.exit(2);
  }
  process.stdout.write(verdictTable(refs, cand, res) + '\n');
  const out = o.out || path.join(cand.dir, 'report.md');
  fs.writeFileSync(out, report(refs, cand, res, o));
  process.stdout.write(`\nreport: ${path.relative(process.cwd(), out) || out}\n`);
  process.exit(res.counts.worse ? 1 : 0);
} catch (e) {
  process.stderr.write(`error: ${e.message}\n\n${HELP}\n`);
  process.exit(e.code === 2 || /required|unknown option|needs a value/.test(e.message) ? 2 : 1);
}
