// IF1 result rows v1 (study, agreed shape proposal in N-h-if1-rows): every option's adapter ends with finalize().
// Row: { soul, check, kind?, condition, model, pass, fail, error, n, replies: [{ repeat, reply, verdict, reasoning, by, error }] }
//   n = attempted repeats = pass + fail + error. An errored call is in n and in replies (verdict null, error text), never in pass.
//   fail and error are kept so a reader (and the rule) can tell a judged FAIL from a call that never got a verdict.
'use strict';
function finalize(if1) {
  const rows = new Map();
  const key = (o) => `${o.soul}|${o.check}|${o.condition}|${o.model}`;
  for (const r of if1.rows || []) rows.set(key(r), { ...r, pass: 0, fail: 0, error: 0, n: 0, replies: [] });
  for (const c of if1.cases || []) {
    const row = rows.get(key(c)) || { soul: c.soul, check: c.check, condition: c.condition, model: c.model, pass: 0, fail: 0, error: 0, n: 0, replies: [] };
    rows.set(key(c), row);
    row.n++;
    if (c.verdict === 'PASS') row.pass++; else if (c.verdict === 'FAIL') row.fail++; else row.error++;
    row.replies.push({ repeat: c.repeat, question: c.question, reply: c.reply ?? '', verdict: c.verdict ?? null, reasoning: c.reasoning ?? null, by: c.graded_by ?? null, error: c.verdict ? null : (c.error || 'no verdict') });
  }
  for (const r of rows.values()) r.replies.sort((a, b) => a.repeat - b.repeat);
  const { cases, ...rest } = if1;
  return { ...rest, if1_version: 1, rows: [...rows.values()] };
}
module.exports = { finalize };
