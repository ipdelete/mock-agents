// IF1 result reader for the evals limit tests (study stage). Accepts the harness's IF1 file as produced by every
// harness option (N-if1-grid-1): { rows: [{soul, check, condition, model, pass, fail, error}], cases: [{soul, check,
// condition, model, repeat, question, reply, verdict, reasoning, graded_by}], ...setup }. Also accepts a bare array of
// rows that already carry n and replies (the evals prototypes' own output).
//
// Agreed counting (N-e-if1-shape): n = pass + fail + error, i.e. every call attempted. An errored call is not a pass
// and not a fail; it stays visible as `error`. The comparison never calls a check "worse" on errors alone (that is the
// regression rule's job, P-e-rule).
'use strict';

const KEY = (r) => [r.soul, r.check, r.condition, r.model].join('\t');

function readIF1(input) {
  if (Array.isArray(input)) return input;
  if (!input || !Array.isArray(input.rows)) throw new Error('IF1 file needs rows[]');
  const cases = Array.isArray(input.cases) ? input.cases : [];
  const byRow = new Map();
  for (const c of cases) {
    if (!byRow.has(KEY(c))) byRow.set(KEY(c), []);
    byRow.get(KEY(c)).push({ repeat: c.repeat, question: c.question, reply: c.reply ?? null, verdict: c.verdict ?? null, reasoning: c.reasoning ?? null, by: c.graded_by ?? null });
  }
  return input.rows.map((r) => {
    for (const k of ['pass', 'fail', 'error']) if (!Number.isInteger(r[k])) throw new Error(`row ${KEY(r)}: ${k} must be an integer`);
    const replies = (byRow.get(KEY(r)) ?? []).sort((a, b) => (a.repeat ?? 0) - (b.repeat ?? 0));
    const n = r.pass + r.fail + r.error;
    if (replies.length !== n) throw new Error(`row ${KEY(r)}: ${n} calls counted but ${replies.length} cases[] entries`);
    const passes = replies.filter((x) => x.verdict === 'PASS').length;
    if (passes !== r.pass) throw new Error(`row ${KEY(r)}: pass ${r.pass} but ${passes} cases with verdict PASS`);
    return { ...r, n, replies };
  });
}

module.exports = { readIF1 };
