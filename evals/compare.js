#!/usr/bin/env node
// Compare a candidate eval run with a reference run: marks each soul x check worse, same or better, and writes the
// side-by-side report. Usage: node evals/compare.js --reference DIR --candidate DIR --rule FILE [options]   (--help)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { readRun, readRule, compare, verdictTable, report } = require('./compare-lib.js');

const HELP = `usage: node evals/compare.js --reference <run dir> --candidate <run dir> --rule <rule.json> [options]

  --reference DIR     the stored reference run (a folder holding if1.json)
  --candidate DIR     the run to judge against it (e.g. the same souls on a new model)
  --rule FILE         the regression rule and noise band, from evals' pre-registered note (P-e-rule)
  --out FILE          write the side-by-side report here (default <candidate>/report.md)
  --all               show every check side by side, not only those marked worse or inconclusive
  --allow-soul-change compare runs whose SOUL.md differs (a soul-edit comparison; noted in the report)
  --allow-key-change  compare runs whose check text or labels differ (otherwise refused)

Refuses (exit 2) runs that differ in soul delivery, judge model or repeats, or whose check keys or labels or SOUL.md
differ, unless allowed. Exits 1 if any check is worse, 0 otherwise.`;

function parse(argv) {
  const o = { all: false, allowSoulChange: false, allowKeyChange: false };
  const names = { '--reference': 'reference', '--candidate': 'candidate', '--rule': 'rule', '--out': 'out' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') return { help: true };
    if (a === '--all') { o.all = true; continue; }
    if (a === '--allow-soul-change') { o.allowSoulChange = true; continue; }
    if (a === '--allow-key-change') { o.allowKeyChange = true; continue; }
    if (!names[a]) throw new Error(`unknown option '${a}'`);
    if (argv[i + 1] === undefined) throw new Error(`${a} needs a value`);
    o[names[a]] = argv[++i];
  }
  for (const k of ['reference', 'candidate', 'rule']) if (!o[k]) throw new Error(`--${k} is required`);
  return o;
}

try {
  const o = parse(process.argv.slice(2));
  if (o.help) { process.stdout.write(HELP + '\n'); process.exit(0); }
  const ref = readRun(o.reference), cand = readRun(o.candidate), rule = readRule(o.rule);
  const res = compare(ref, cand, rule, o);
  if (res.refused.length) {
    process.stderr.write(`refusing to compare: these runs were not made the same way\n${res.refused.map(m => `  - ${m}`).join('\n')}\n`);
    process.exit(2);
  }
  process.stdout.write(verdictTable(ref, cand, rule, res) + '\n');
  const out = o.out || path.join(cand.dir, 'report.md');
  fs.writeFileSync(out, report(ref, cand, rule, res, o));
  process.stdout.write(`\nreport: ${path.relative(process.cwd(), out) || out}\n`);
  process.exit(res.counts.worse ? 1 : 0);
} catch (e) {
  process.stderr.write(`error: ${e.message}\n\n${HELP}\n`);
  process.exit(e.code === 2 || /required|unknown option|needs a value/.test(e.message) ? 2 : 1);
}
