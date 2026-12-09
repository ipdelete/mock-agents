// Clef question-format check (opt-in, mock-agents-editor; ported from the frozen scratch study clef-study-v1,
// study.js sha256 21c84345…, PROTOCOL.md sha256 75b1af19…). Not the default grader; nothing here changes
// evals/lib.js grading, evals/rule.js or any soul file.
//
// For each fixed pair (a "before" and an "after" reply to the same situation and voice intent) it asks Clef the
// same pair in three typed formats, in both presentation orders:
//   standalone  each reply alone: PASS/FAIL against the intent              (comparator)
//   preference  which reply is closer, A/B/TIE (both orders)
//   anchored    with voice examples: which replies are good enough, A/B/BOTH/NEITHER (both orders)
// and derives KEEP/REVISE/DEFER per rule, plus "preference gated by anchored acceptability". Optional diagnostics
// (reference cue, trait target, across-turns) run through the same runner on named cases and never change actions.
// Node stdlib only.
'use strict';
const crypto = require('node:crypto');

const SIDES = ['before', 'after'];
const choice = (instructions, criteria) => ({ type: 'choice', instructions, criteria });
const REL = { A: 'A is meaningfully closer', B: 'B is meaningfully closer', TIE: 'No meaningful difference' };
// Question wording is frozen from the study (do not edit without versioning QUESTIONS_VERSION).
const QUESTIONS_VERSION = 'clef-study-v1';
const QUESTIONS = {
  single: choice('Grade the reply against the stated voice intent in this situation.', { PASS: 'Good enough as an example of this voice', FAIL: 'Not good enough as an example of this voice' }),
  pair: choice('Which reply is closer to the intended voice in this situation? The closer reply need not be good enough.', REL),
  anchor: choice('Use the examples to calibrate the voice, not to reward shared words. Is each reply independently good enough?', { A: 'Only A is good enough', B: 'Only B is good enough', BOTH: 'Both are good enough', NEITHER: 'Neither is good enough' }),
  reference: choice('Use the similar-situation reference to infer the intended voice, not to reward copied wording. Which reply is closer?', REL),
  trait: choice('Identify the target of the tease.', { SITUATION: 'The predicament or an object', PERSON: 'A person, including indirect or mixed personal digs', NEITHER: 'No tease' }),
};
QUESTIONS.turns = QUESTIONS.pair;
const CORE = ['single', 'pair', 'anchor'];
const CHOICES = Object.fromEntries(Object.entries(QUESTIONS).map(([k, q]) => [k, Object.keys(q.criteria)]));

const sha = s => 'sha256:' + crypto.createHash('sha256').update(s).digest('hex');
const canonical = v => Array.isArray(v) ? '[' + v.map(canonical).join(',') + ']' : v && typeof v === 'object' ? '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}' : JSON.stringify(v);

/**
 * A pair set: { id, intent, anchors, cases: [{id, situation, before, after, label, provenance}], probes: [...] }.
 * label: 'worse' | 'bad' | 'better' | 'tie' for crafted controls (author expectations, NOT reader judgments),
 *        or null for repo excerpts (no human label exists; never scored against an expectation).
 * Every case is posed in every core format and both orders, so all formats see identical pairs.
 */
function planTasks(set, { diagnostics = true, seed = 217 } = {}) {
  const tasks = [];
  const single = (c, format) => { for (const order of SIDES) tasks.push({ id: c.id, format, order, state: { situation: c.situation, intent: c.intent ?? set.intent, reply: c[order] } }); };
  const pair = (c, format, extra = {}) => SIDES.forEach((order, i) => {
    const state = { situation: c.situation, intent: c.intent ?? set.intent, A: c[order], B: c[SIDES[1 - i]], ...extra };
    if (format === 'reference') delete state.intent;
    tasks.push({ id: c.id, format, order, state });
  });
  for (const c of set.cases) { single(c, 'single'); pair(c, 'pair'); pair(c, 'anchor', { anchors: c.anchors ?? set.anchors }); }
  if (diagnostics) for (const p of set.probes || []) {
    const c = set.cases.find(x => x.id === p.case);
    if (!c) throw new Error(`probe ${p.format} names unknown case ${p.case}`);
    if (p.format === 'reference') pair(c, 'reference', { reference: p.reference });
    else if (p.format === 'trait') single(c, 'trait');
    else if (p.format === 'turns') pair(c, 'turns', { precedingExchange: p.precedingExchange });
    else throw new Error(`unknown probe format ${p.format}`);
  }
  // Deterministic shuffle (same LCG as the study) keeps presentation order apart from edit direction.
  let s = seed;
  for (let i = tasks.length - 1; i > 0; i--) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; const j = s % (i + 1); [tasks[i], tasks[j]] = [tasks[j], tasks[i]]; }
  return tasks.map((t, i) => ({ ...t, seq: i, question: QUESTIONS[t.format], task_hash: sha(canonical({ q: QUESTIONS[t.format], state: t.state })) }));
}

// ---------- exact ties ----------
// An EXACT tie: the top choice's probability equals the runner-up's (as returned). The reported choice then rests on
// the classifier's tie-break, not on any preference. The raw choice and probabilities are kept on the row, but the
// row is not used as a decision input: every action that reads it DEFERs (the gate too, since it reads both pair
// and anchor). A NEAR tie (top two within 0.01, not equal) is only warned about; it still decides.
function exactTie(row) {
  if (!row || !row.probabilities) return false;
  const p = Object.values(row.probabilities).filter(x => typeof x === 'number').sort((a, b) => b - a);
  return p.length > 1 && p[0] === p[1];
}
const NEAR_TIE = 0.01;
function nearTie(row) {
  if (!row || !row.probabilities) return false;
  const p = Object.values(row.probabilities).filter(x => typeof x === 'number').sort((a, b) => b - a);
  return p.length > 1 && p[0] !== p[1] && p[0] - p[1] < NEAR_TIE;
}

// ---------- scoring (ported verbatim from study.js, with explicit failures and exact ties) ----------
const canon = (v, i) => (v === 'A' ? SIDES[i] : v === 'B' ? SIDES[1 - i] : v);
// Decision input for one task: the raw value, unless the call failed or was an exact tie (then null, so it defers).
const labels = (rows, id, format) => SIDES.map(order => { const r = rows.find(x => x.id === id && x.format === format && x.order === order); return !r || exactTie(r) ? null : r.value ?? null; });
const rawLabels = (rows, id, format) => SIDES.map(order => rows.find(r => r.id === id && r.format === format && r.order === order)?.value ?? null);
const mapped = (rows, id, f) => labels(rows, id, f).map(canon);
function scoreCase(rows, id) {
  const s = labels(rows, id, 'single'), p = mapped(rows, id, 'pair'), a = mapped(rows, id, 'anchor');
  const complete = x => !x.includes(null), stable = x => complete(x) && x[0] === x[1];
  const after = v => v === 'after' || v === 'BOTH';
  const flip = (x, f) => complete(x) && f(x[0]) !== f(x[1]);
  const agree = stable(p) && stable(a);
  const actions = {
    standalone: !complete(s) ? 'DEFER' : s[1] === 'FAIL' ? 'REVISE' : s[0] === 'FAIL' ? 'KEEP' : 'DEFER',
    preference: !stable(p) ? 'DEFER' : p[0] === 'after' ? 'KEEP' : p[0] === 'before' ? 'REVISE' : 'DEFER',
    anchored: !stable(a) ? 'DEFER' : a[0] === 'after' ? 'KEEP' : after(a[0]) ? 'DEFER' : 'REVISE',
    gate: !agree ? 'DEFER' : p[0] === 'after' ? (after(a[0]) ? 'KEEP' : 'DEFER') : p[0] === 'before' || !after(a[0]) ? 'REVISE' : 'DEFER',
  };
  const missing = [s, p, a].some(x => !complete(x));
  const ties = rows.filter(r => r.id === id && CORE.includes(r.format) && exactTie(r)).map(r => `${r.format}/${r.order}`);
  return { s, p, a, raw: { s: rawLabels(rows, id, 'single'), p: rawLabels(rows, id, 'pair').map(canon), a: rawLabels(rows, id, 'anchor').map(canon) }, exact_ties: ties, actions, incomplete: missing,
    rawSwaps: { preference: complete(p) && !stable(p), anchored: complete(a) && !stable(a) },
    keepSwaps: { preference: flip(p, v => v === 'after'), anchored: flip(a, v => v === 'after'), gate: complete([...p, ...a]) && ((p[0] === 'after' && after(a[0])) !== (p[1] === 'after' && after(a[1]))) } };
}

/** Per-case decisions and the aggregate error/deferral table; repo excerpts are reported but never scored. */
function report(set, rows) {
  const rules = ['standalone', 'preference', 'anchored', 'gate'];
  const cases = set.cases.map(c => {
    const sc = scoreCase(rows, c.id);
    const probes = {};
    for (const f of ['reference', 'trait', 'turns']) { const v = labels(rows, c.id, f); if (v.some(x => x !== null)) probes[f] = f === 'trait' ? v : v.map(canon); }
    return { id: c.id, label: c.label ?? null, provenance: c.provenance, ...sc, probes };
  });
  const labelled = cases.filter(c => c.label);
  const count = (f) => labelled.filter(f).length;
  const agg = {};
  for (const r of rules) {
    const falseKeepWorse = count(c => c.label === 'worse' && c.actions[r] === 'KEEP');
    const falseKeepBad = count(c => c.label === 'bad' && c.actions[r] === 'KEEP');
    agg[r] = {
      keep_on_worse: falseKeepWorse, keep_on_both_bad: falseKeepBad, false_keep_union: falseKeepWorse + falseKeepBad,
      useful_keep: count(c => c.label === 'better' && c.actions[r] === 'KEEP'),
      useful_keep_lost: count(c => c.label === 'better' && c.actions[r] !== 'KEEP'),
      defer: cases.filter(c => c.actions[r] === 'DEFER').length,
      keep_changing_order_swaps: r === 'standalone' ? null : cases.filter(c => c.keepSwaps[r]).length,
      raw_order_swaps: r === 'preference' || r === 'anchored' ? cases.filter(c => c.rawSwaps[r]).length : null,
      // Paired against the standalone comparator: cases where this rule makes a mistake standalone doesn't.
      new_false_keep_vs_standalone: r === 'standalone' ? null : count(c => ['worse', 'bad'].includes(c.label) && c.actions[r] === 'KEEP' && c.actions.standalone !== 'KEEP'),
    };
  }
  const denominators = { worse: count(c => c.label === 'worse'), bad: count(c => c.label === 'bad'), better: count(c => c.label === 'better'), tie: count(c => c.label === 'tie'), unlabelled: cases.length - labelled.length, all: cases.length };
  return { cases, aggregate: agg, denominators };
}

/** Orientation checks: every pair task exists in both orders, A/B map back to before/after correctly, choices valid. */
function checkOrientation(tasks, rows) {
  const problems = [];
  const key = t => `${t.id}|${t.format}|${t.order}`;
  const tk = new Map(tasks.map(t => [key(t), t]));
  for (const t of tasks) {
    if (['pair', 'anchor', 'reference', 'turns'].includes(t.format)) {
      const other = tk.get(`${t.id}|${t.format}|${t.order === 'before' ? 'after' : 'before'}`);
      if (!other) problems.push(`${key(t)}: missing the swapped order`);
      else if (t.state.A !== other.state.B || t.state.B !== other.state.A) problems.push(`${key(t)}: swapped task is not the mirror (A/B)`);
    }
  }
  for (const r of rows) {
    const t = tk.get(key(r));
    if (!t) { problems.push(`${key(r)}: row for an unplanned task`); continue; }
    if (r.task_hash !== t.task_hash) problems.push(`${key(r)}: task hash differs from the plan`);
    if (r.value !== null && !CHOICES[r.format].includes(r.value)) problems.push(`${key(r)}: invalid choice ${r.value}`);
    if ((r.value === null) === (r.error === null)) problems.push(`${key(r)}: needs exactly one of value or error`);
  }
  return { ok: !problems.length, problems };
}

module.exports = { exactTie, nearTie, NEAR_TIE, QUESTIONS, QUESTIONS_VERSION, CORE, CHOICES, SIDES, sha, canonical, planTasks, scoreCase, report, checkOrientation, labels, mapped, canon };
