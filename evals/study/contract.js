#!/usr/bin/env node
// Study stage (mock-agents-regress, IF1-cases-scores-results): the shared contract every harness option's prototype must meet.
// A prototype writes <out>/if1.json; this file checks it. Throwaway: kept only as the limit tests' oracle.
//   node evals/study/contract.js check <if1.json> [--expect-system-prompt] [--expect-name REGEX]
//   node evals/study/contract.js compare <reference if1.json> <candidate if1.json>
// IF1 result shape (candidate, v0):
//   { harness, subject_model, judge_model, soul_delivery: 'system-prompt'|'cwd-file',
//     rows:  [{ soul, check, condition, model, pass, fail, error }],
//     cases: [{ soul, check, condition, model, repeat, question, reply, verdict: 'PASS'|'FAIL'|null, reasoning, graded_by: 'rule'|'judge' }] }
'use strict';
const fs = require('node:fs');

const norm = m => String(m || '').trim().toLowerCase().split('/').slice(-2).join('/');
function check(file, { expectSystemPrompt = false, expectName } = {}) {
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  const fail = [];
  for (const k of ['harness', 'subject_model', 'judge_model', 'soul_delivery', 'rows', 'cases']) if (r[k] === undefined) fail.push(`missing ${k}`);
  if (norm(r.subject_model) === norm(r.judge_model)) fail.push('LT2: judge model equals subject model');
  if (expectSystemPrompt && r.soul_delivery !== 'system-prompt') fail.push(`LT1: soul_delivery is ${r.soul_delivery}, not system-prompt`);
  for (const row of r.rows || []) {
    for (const k of ['soul', 'check', 'condition', 'model']) if (!row[k]) fail.push(`LT3: row missing ${k}`);
    for (const k of ['pass', 'fail', 'error']) if (!Number.isInteger(row[k])) fail.push(`LT3: row ${row.soul}/${row.check} ${k} not an integer`);
    if (norm(row.model) !== norm(r.subject_model)) fail.push(`LT3: row model ${row.model} is not the subject model`);
  }
  const judged = (r.cases || []).filter(c => c.graded_by === 'judge');
  for (const c of r.cases || []) {
    if (typeof c.reply !== 'string' || !c.reply.trim()) fail.push(`T4: ${c.soul}/${c.check} r${c.repeat} has no reply`);
    if (c.graded_by === 'judge' && !String(c.reasoning || '').trim()) fail.push(`T4: ${c.soul}/${c.check} r${c.repeat} has no judge reasoning`);
  }
  if (!judged.length) fail.push('LT2: no case was graded by the judge');
  if (expectName) {
    const named = (r.cases || []).filter(c => c.check === 'name' && c.condition === 'soul');
    if (!named.length || !named.every(c => new RegExp(expectName, 'i').test(c.reply))) fail.push(`LT1: soul name /${expectName}/ not in every name reply`);
  }
  // Every row's counts must match its cases.
  for (const row of r.rows || []) {
    const cs = (r.cases || []).filter(c => c.soul === row.soul && c.check === row.check && c.condition === row.condition);
    const p = cs.filter(c => c.verdict === 'PASS').length;
    if (cs.length && p !== row.pass) fail.push(`LT3: row ${row.soul}/${row.check}/${row.condition} pass ${row.pass} != cases ${p}`);
  }
  return { ok: fail.length === 0, fail, rows: (r.rows || []).length, cases: (r.cases || []).length };
}

// Smoke compare (not the evals area's rule): both files keyed by soul x check x condition, each tagged by its own model.
function compare(refFile, candFile) {
  const a = JSON.parse(fs.readFileSync(refFile, 'utf8')), b = JSON.parse(fs.readFileSync(candFile, 'utf8'));
  const key = r => `${r.soul}|${r.check}|${r.condition}`;
  const bm = new Map(b.rows.map(r => [key(r), r]));
  const out = a.rows.map(r => { const c = bm.get(key(r)); return { soul: r.soul, check: r.check, condition: r.condition, ref_model: r.model, cand_model: c && c.model, ref_pass: r.pass, cand_pass: c ? c.pass : null, delta: c ? c.pass - r.pass : null }; });
  return { ok: out.length > 0 && out.every(o => o.cand_pass !== null) && norm(a.subject_model) !== norm(b.subject_model), rows: out };
}

if (require.main === module) {
  const [cmd, ...args] = process.argv.slice(2);
  let res;
  if (cmd === 'check') {
    const i = args.indexOf('--expect-name');
    res = check(args[0], { expectSystemPrompt: args.includes('--expect-system-prompt'), expectName: i >= 0 ? args[i + 1] : undefined });
  } else if (cmd === 'compare') res = compare(args[0], args[1]);
  else { process.stderr.write('usage: contract.js check FILE [--expect-system-prompt] [--expect-name RE] | compare REF CAND\n'); process.exit(2); }
  process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  process.exit(res.ok ? 0 : 1);
}
module.exports = { check, compare };
