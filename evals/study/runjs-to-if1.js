#!/usr/bin/env node
// Option O1 (keep evals/run.js): adapt a run.js run folder to the IF1 result shape. Throwaway prototype.
//   node evals/study/runjs-to-if1.js <run dir>   -> writes <run dir>/if1.json
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv[2];
const setup = JSON.parse(fs.readFileSync(path.join(dir, 'setup.json'), 'utf8'));
const results = JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8'));
const model = setup.subject.model;
const cases = fs.readdirSync(path.join(dir, 'calls')).filter(f => f.endsWith('.json')).sort().map(f => {
  const c = JSON.parse(fs.readFileSync(path.join(dir, 'calls', f), 'utf8'));
  return { soul: c.soul, check: c.eval, condition: c.condition, model, repeat: c.repeat, question: c.question, reply: c.subject.reply, verdict: c.verdict, reasoning: c.grading && (c.grading.reasoning || (c.grading.matched ? `rule matched ${c.grading.matched}` : 'rule did not match')), graded_by: c.grading && c.grading.by, error: c.error };
});
const argv = (setup.subject.flags || []).concat();
const { finalize } = require('./if1-rows.js');
const if1 = finalize({
  harness: 'evals/run.js',
  subject_model: model,
  judge_model: setup.judge.model,
  soul_delivery: setup.soul_delivery || 'cwd-file',
  rows: results.rows.map(r => ({ soul: r.soul, check: r.eval, condition: r.condition, model, pass: r.pass, fail: r.fail, error: r.error })),
  cases,
});
fs.writeFileSync(path.join(dir, 'if1.json'), JSON.stringify(if1, null, 2) + '\n');
process.stdout.write(`${path.join(dir, 'if1.json')}: ${if1.rows.length} rows, ${cases.length} replies (${argv.length} subject flags)\n`);
