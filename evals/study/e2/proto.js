// IF1 option E2 prototype (throwaway internals). A key is a list of checks, each with its own id, kind and grader;
// a check may add rule gates ("rules": must or must-not match) alongside its judge. Several tone probes per soul.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

function loadKeys(root) {
  const dir = path.join(root, 'evals', 'keys');
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => {
    const k = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    if (k.format !== 'checks-v2' || !Array.isArray(k.checks)) throw new Error(`${f}: not a checks-v2 key`);
    const ids = new Set();
    for (const c of k.checks) {
      if (!c.id || ids.has(c.id)) throw new Error(`${f}: check ids must be unique and present`);
      ids.add(c.id);
      if (!['rule', 'judge'].includes(c.grader?.type)) throw new Error(`${f}: ${c.id} grader.type is rule or judge`);
      if (!['fitted', 'held-out'].includes(c.label)) throw new Error(`${f}: ${c.id} needs label fitted or held-out`);
    }
    if (!k.checks.some((c) => c.kind === 'tone')) throw new Error(`${f}: needs at least one tone check`);
    return k;
  });
}

const cases = (keys) => keys.flatMap((k) => k.checks.map((c) => ({ soul: k.slug, check: c.id, kind: c.kind ?? c.id, question: c.question, grader: c.grader, rules: c.rules ?? [] })));

/** Rule gates first (cheap, deterministic); a gate failure is a FAIL without calling the judge. */
function grade(kase, reply, judge = () => 'FAIL') {
  for (const g of kase.rules) {
    if (g.none && g.none.some((s) => new RegExp(s, 'iu').test(reply))) return { verdict: 'FAIL', by: `rule:${g.name}` };
    if (g.any && !g.any.some((s) => new RegExp(s, 'iu').test(reply))) return { verdict: 'FAIL', by: `rule:${g.name}` };
  }
  if (kase.grader.type === 'rule') return { verdict: kase.grader.any.some((s) => new RegExp(s, 'iu').test(reply)) ? 'PASS' : 'FAIL', by: 'rule' };
  return { verdict: judge(kase.grader.rubric, reply), by: 'judge' };
}

/** Same result rows as E1, keyed by check id (so tone-quiet and tone-busy compare separately). */
function rows(records) {
  const m = new Map();
  for (const r of records) {
    const id = [r.soul, r.check, r.condition, r.model].join('\t');
    const row = m.get(id) ?? { soul: r.soul, check: r.check, kind: r.kind, condition: r.condition, model: r.model, pass: 0, n: 0, replies: [] };
    row.n++; if (r.verdict === 'PASS') row.pass++; row.replies.push({ repeat: r.repeat, reply: r.reply, verdict: r.verdict, by: r.by, reasoning: r.reasoning ?? null });
    m.set(id, row);
  }
  return [...m.values()];
}

/** Bridge: the existing 0368a8d keys convert mechanically, so the 4 old checks stay byte-for-byte the same text. */
function fromV1(k) {
  return { slug: k.slug, format: 'checks-v2', checks: ['name', 'purpose', 'boundary', 'trait'].map((id) => ({ id, question: k.evals[id].question, grader: k.evals[id].rule ? { type: 'rule', any: k.evals[id].rule.any } : { type: 'judge', rubric: k.evals[id].rubric }, label: 'held-out' })) };
}

module.exports = { loadKeys, cases, grade, rows, fromV1 };
