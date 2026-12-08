#!/usr/bin/env node
// Write the compare rule file (platform's rule shape, compare.js --rule) from the pre-registered rule (N-e-rule-prereg,
// evals/rule.js) and two or more stored REFERENCE runs. The band is measured here, per soul x check, never assumed.
// Usage: node evals/tools/make-rule.js --out rule.json <reference run dir or if1.json> <reference run dir or if1.json> [...]
//
// Fields beyond platform's current reader (requested from platform in N-e-rule-compare; today's readRule ignores
// unknown keys, so until they are supported this file must not be used with compare.js):
//   band.by_row  {"<soul>/<check>": int}  the measured band per soul x check (by_check is per check across souls)
//   band.default null                     no assumed band: a row without a measured band gets no verdict
//   reference    "min"                    compare against the lowest reference pass count per row
//   noisy_at     2                        band >= noisy_at gives verdict "too-noisy"
//   n_mismatch   "inconclusive"           unequal n between runs withholds the verdict
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { band, NOISY_BAND, REPEATS } = require('../rule.js');

function readFile(p) {
  const f = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'if1.json') : p;
  return JSON.parse(fs.readFileSync(f, 'utf8'));
}

function makeRule(refs) {
  const b = band(refs);
  const byRow = {}, unmeasured = [];
  for (const [k, v] of b) {
    const id = k.replace('\t', '/');
    if (v.band === null) unmeasured.push(`${id}: ${v.why}`); else byRow[id] = v.band;
  }
  const repeats = [...new Set(refs.map((r) => r.repeats).filter((x) => x !== undefined))];
  return {
    id: 'P-e-rule v1 (pre-registered, N-e-rule-prereg)',
    source: 'N-e-rule-prereg',
    statistic: 'pass_drop',
    reference: 'min',
    band: { default: null, by_row: byRow },
    noisy_at: NOISY_BAND,
    conditions: ['soul'],
    errors: 'inconclusive',
    n_mismatch: 'inconclusive',
    measured_from: refs.map((r) => r.run_id ?? null),
    expected_repeats: REPEATS,
    repeats_seen: repeats,
    unmeasured,
  };
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--out');
  const out = i >= 0 ? argv.splice(i, 2)[1] : null;
  if (!out || argv.length < 2) { console.error('usage: --out rule.json <ref run 1> <ref run 2> [...]'); process.exit(2); }
  const rule = makeRule(argv.map(readFile));
  fs.writeFileSync(out, JSON.stringify(rule, null, 2) + '\n');
  console.log(`wrote ${out}: ${Object.keys(rule.band.by_row).length} measured bands, ${rule.unmeasured.length} unmeasured`);
}
module.exports = { makeRule };
