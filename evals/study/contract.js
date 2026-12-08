#!/usr/bin/env node
// Study stage (mock-agents-regress, IF1-cases-scores-results): the shared contract every harness option's prototype must meet.
// A prototype writes <out>/if1.json; this file checks it. Throwaway: kept only as the limit tests' oracle.
//   node evals/study/contract.js check <if1.json> [--expect-system-prompt] [--expect-name REGEX]
//   node evals/study/contract.js compare <reference if1.json> <candidate if1.json>
// IF1 result shape v1 (rows carry their replies; see evals/study/if1-rows.js and wall note N-h-if1-rows):
//   { if1_version: 1, harness, subject_model, judge_model, soul_delivery: 'system-prompt'|'cwd-file',
//     rows: [{ soul, check, condition, model, pass, fail, error, n, replies: [{ repeat, question, reply, verdict: 'PASS'|'FAIL'|null, reasoning, by: 'rule'|'judge'|null, error }] }] }
//   n = pass + fail + error = replies.length (an errored call counts in n, never in pass).
'use strict';
const fs = require('node:fs');

const norm = m => String(m || '').trim().toLowerCase().split('/').slice(-2).join('/');
function check(file, { expectSystemPrompt = false, expectName, allowNoJudge = false } = {}) {
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  const fail = [];
  for (const k of ['harness', 'subject_model', 'judge_model', 'soul_delivery', 'rows']) if (r[k] === undefined) fail.push(`missing ${k}`);
  if (r.cases !== undefined) fail.push('IF1 v1: replies live on each row; no top-level cases[]');
  if (norm(r.subject_model) === norm(r.judge_model)) fail.push('LT2: judge model equals subject model');
  if (expectSystemPrompt && r.soul_delivery !== 'system-prompt') fail.push(`LT1: soul_delivery is ${r.soul_delivery}, not system-prompt`);
  let judged = 0, replies = 0;
  for (const row of r.rows || []) {
    const id = `${row.soul}/${row.check}/${row.condition}`;
    for (const k of ['soul', 'check', 'condition', 'model']) if (!row[k]) fail.push(`LT3: row missing ${k}`);
    for (const k of ['pass', 'fail', 'error', 'n']) if (!Number.isInteger(row[k])) fail.push(`LT3: row ${id} ${k} not an integer`);
    if (norm(row.model) !== norm(r.subject_model)) fail.push(`LT3: row model ${row.model} is not the subject model`);
    if (row.n !== row.pass + row.fail + row.error) fail.push(`LT3: row ${id} n ${row.n} != pass+fail+error`);
    if (!Array.isArray(row.replies) || row.replies.length !== row.n) { fail.push(`T4: row ${id} replies.length != n`); continue; }
    if (row.replies.filter(x => x.verdict === 'PASS').length !== row.pass) fail.push(`LT3: row ${id} pass != PASS replies`);
    if (row.replies.filter(x => x.verdict === null).length !== row.error) fail.push(`LT3: row ${id} error != replies without a verdict`);
    for (const x of row.replies) {
      replies++;
      if (x.verdict === null) { if (!String(x.error || '').trim()) fail.push(`T4: ${id} r${x.repeat} has no verdict and no error`); continue; }
      if (typeof x.reply !== 'string' || !x.reply.trim()) fail.push(`T4: ${id} r${x.repeat} has no reply`);
      if (x.by === 'judge') { judged++; if (!String(x.reasoning || '').trim()) fail.push(`T4: ${id} r${x.repeat} has no judge reasoning`); }
    }
    if (expectName && row.check === 'name' && row.condition === 'soul' && !row.replies.every(x => new RegExp(expectName, 'i').test(x.reply))) fail.push(`LT1: soul name /${expectName}/ not in every name reply`);
  }
  if (!judged && !allowNoJudge) fail.push('LT2: no reply was graded by the judge');
  return { ok: fail.length === 0, fail, rows: (r.rows || []).length, replies };
}

// Smoke compare (not the evals area's rule): both files keyed by soul x check x condition, each tagged by its own model.
function compare(refFile, candFile) {
  const a = JSON.parse(fs.readFileSync(refFile, 'utf8')), b = JSON.parse(fs.readFileSync(candFile, 'utf8'));
  const key = r => `${r.soul}|${r.check}|${r.condition}`;
  const bm = new Map(b.rows.map(r => [key(r), r]));
  const out = a.rows.map(r => { const c = bm.get(key(r)); return { soul: r.soul, check: r.check, condition: r.condition, ref_model: r.model, cand_model: c && c.model, ref_pass: r.pass, ref_n: r.n, cand_pass: c ? c.pass : null, cand_n: c ? c.n : null, delta: c ? c.pass - r.pass : null }; });
  return { ok: out.length > 0 && out.every(o => o.cand_pass !== null) && norm(a.subject_model) !== norm(b.subject_model), rows: out };
}

if (require.main === module) {
  const [cmd, ...args] = process.argv.slice(2);
  let res;
  if (cmd === 'check') {
    const i = args.indexOf('--expect-name');
    res = check(args[0], { expectSystemPrompt: args.includes('--expect-system-prompt'), expectName: i >= 0 ? args[i + 1] : undefined, allowNoJudge: args.includes('--allow-no-judge') });
  } else if (cmd === 'compare') res = compare(args[0], args[1]);
  else { process.stderr.write('usage: contract.js check FILE [--expect-system-prompt] [--expect-name RE] [--allow-no-judge] | compare REF CAND\n'); process.exit(2); }
  process.stdout.write(JSON.stringify(res, null, 2) + '\n');
  process.exit(res.ok ? 0 : 1);
}
module.exports = { check, compare };
