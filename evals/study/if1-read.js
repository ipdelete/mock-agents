// IF1 result reader for the evals limit tests (study stage). Accepts the harness IF1 file in either shape agreed in
// N-e-if1-shape / N-h-if1-rows:
//   - rows carry their own replies:  rows: [{soul, check, condition, model, pass, fail, error, n, replies:[{repeat,
//     question, reply, verdict, reasoning, by, error?}]}]   (the harness shape from ed5a220 on), or
//   - rows without replies plus a top-level cases[] of one entry per call (the round-1 harness shape),
//   or a bare array of rows that already carry n and replies (the evals prototypes' own output).
// A row's own replies win; cases[] is used only for a row that has none.
//
// Counting (agreed): n = pass + fail + error = replies.length. An errored call stays in n with verdict null (and its
// error text), never counts as a pass, and stays visible as `error`. Inconsistent files are refused, never guessed at.
'use strict';

const KEY = (r) => [r.soul, r.check, r.condition, r.model].join('\t');

function checkRow(r, replies) {
  const where = `row ${KEY(r)}`;
  for (const k of ['pass', 'fail', 'error']) if (!Number.isInteger(r[k])) throw new Error(`${where}: ${k} must be an integer`);
  const n = r.pass + r.fail + r.error;
  if (r.n !== undefined && r.n !== n) throw new Error(`${where}: n ${r.n} but pass+fail+error = ${n}`);
  if (replies.length !== n) throw new Error(`${where}: ${n} calls counted but ${replies.length} replies`);
  const passes = replies.filter((x) => x.verdict === 'PASS').length;
  if (passes !== r.pass) throw new Error(`${where}: pass ${r.pass} but ${passes} replies with verdict PASS`);
  const errored = replies.filter((x) => x.verdict === null || x.verdict === undefined).length;
  if (errored !== r.error) throw new Error(`${where}: error ${r.error} but ${errored} replies without a verdict`);
  return { ...r, n, replies };
}

function readIF1(input) {
  const rows = Array.isArray(input) ? input : input?.rows;
  if (!Array.isArray(rows)) throw new Error('IF1 file needs rows[]');
  const cases = !Array.isArray(input) && Array.isArray(input.cases) ? input.cases : [];
  const byRow = new Map();
  for (const c of cases) {
    if (!byRow.has(KEY(c))) byRow.set(KEY(c), []);
    byRow.get(KEY(c)).push({ repeat: c.repeat, question: c.question, reply: c.reply ?? null, verdict: c.verdict ?? null, reasoning: c.reasoning ?? null, by: c.graded_by ?? c.by ?? null, ...(c.error && { error: c.error }) });
  }
  return rows.map((r) => {
    const own = Array.isArray(r.replies) && (r.replies.length > 0 || r.pass + r.fail + r.error === 0);
    const replies = own ? r.replies : (byRow.get(KEY(r)) ?? []).sort((a, b) => (a.repeat ?? 0) - (b.repeat ?? 0));
    return checkRow(r, replies);
  });
}

module.exports = { readIF1 };
