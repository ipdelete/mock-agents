#!/usr/bin/env node
// Opt-in Clef question-format check. OFFLINE by default (a deterministic stub classifier; no network, no process).
// Live local Clef only with --live (gateway decision provider omlx/clef-flash via a 3x checkout's typed adapter,
// the same convention as evals/replay/limit-live.mjs: THREEX_ROOT required, LITELLM_URL optional).
//
//   node evals/clef-formats/run.mjs [--set crafted|repo|all] [--no-diagnostics] [--max-calls N] [--out DIR] [--live]
//
// Caps (as the frozen study): per run at most --max-calls (default = the plan size, hard ceiling 96), stop after 4
// failed calls, no retries. Unrun calls are counted as missing and every affected decision DEFERs.
// Evidence (plan, rows, report) goes to --out or ~/.local/state/mock-agents/clef-formats/<id>, outside the repo.
// This does not change the default grader, the regression rule or any soul file, and makes no subject call.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const F = require('./formats.js');

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.join(HERE, '..', '..');
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const die = (m, c = 2) => { console.error(`refusing: ${m}`); process.exit(c); };
const live = argv.includes('--live');
const HARD_CEILING = 96, STOP_AFTER_FAILURES = 4;

const SETS = { crafted: 'crafted-ferry-v1.json', repo: 'repo-dec8-v1.json' };
const which = arg('--set', 'crafted');
const names = which === 'all' ? Object.keys(SETS) : [which];
for (const n of names) if (!SETS[n]) die(`--set must be crafted, repo or all (got ${n})`);
const diagnostics = !argv.includes('--no-diagnostics');
const sets = names.map(n => JSON.parse(fs.readFileSync(path.join(HERE, 'sets', SETS[n]), 'utf8')));
const plans = sets.map(set => ({ set, tasks: F.planTasks(set, { diagnostics }) }));
const planned = plans.reduce((a, p) => a + p.tasks.length, 0);
const maxCalls = Number(arg('--max-calls', planned));
if (!Number.isInteger(maxCalls) || maxCalls < 1) die('--max-calls must be a positive whole number');
if (maxCalls > HARD_CEILING) die(`--max-calls ${maxCalls} is above the hard ceiling ${HARD_CEILING} (frozen study cap for a real run)`);
if (planned > maxCalls) die(`planned ${planned} calls exceed --max-calls ${maxCalls}; narrow with --set or --no-diagnostics`);

// ---------- the classifier ----------
let classify, graderId, attempts = { network: 0, process: 0 };
if (!live) {
  // Offline: block network and process starts; a stub answers deterministically from the task hash.
  globalThis.fetch = () => { attempts.network++; return Promise.reject(new Error('network blocked offline')); };
  const cp = require('node:child_process');
  for (const k of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']) cp[k] = () => { attempts.process++; throw new Error('process start blocked offline'); };
  graderId = 'stub:deterministic';
  // Test hook (offline stub only): CLEF_FORMATS_STUB_FAIL=1 makes every stub call fail, to exercise the stop rule.
  const stubFail = process.env.CLEF_FORMATS_STUB_FAIL === '1';
  classify = async (_m, ctx) => {
    if (stubFail) return { stopReason: 'error', errorMessage: 'stub failure (CLEF_FORMATS_STUB_FAIL)', answers: {} };
    const q = Object.values(ctx.questions)[0];
    const keys = Object.keys(q.criteria);
    const h = parseInt(F.sha(F.canonical(ctx)).slice(7, 15), 16);
    const choice = keys[h % keys.length];
    return { stopReason: 'stop', answers: { q: { type: 'choice', choice, probabilities: Object.fromEntries(keys.map(k => [k, k === choice ? 1 : 0])), confidence: 1 } } };
  };
} else {
  const threeXRoot = process.env.THREEX_ROOT?.trim();
  if (!threeXRoot) die('--live needs THREEX_ROOT pointing to a 3x checkout with dependencies installed');
  const { ModelRuntime } = await import(pathToFileURL(path.resolve(threeXRoot, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js')).href);
  const { registerDecisionModels } = await import(pathToFileURL(path.resolve(threeXRoot, 'src/agents/host/decisions.js')).href);
  const rt = await ModelRuntime.create();
  registerDecisionModels(rt, { baseUrl: `${process.env.LITELLM_URL || 'http://bigbertha:4000'}/v1`, keyFile: path.join(os.homedir(), '.config/stack/pi-key'), tag: '3x, agent:3x-functional-platform, clef-formats' });
  const model = rt.getModelOfType('classifier', 'gateway-decisions', 'omlx/clef-flash');
  if (!model) die('local classifier gateway-decisions/omlx/clef-flash is not available');
  graderId = 'gateway-decisions/omlx/clef-flash';
  classify = (m, c) => rt.classify(model, c);
}

// ---------- run ----------
const runId = `${live ? 'live' : 'offline'}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const out = path.resolve(arg('--out', path.join(process.env.MOCK_AGENTS_STATE || path.join(os.homedir(), '.local', 'state', 'mock-agents'), 'clef-formats', runId)));
const rel = path.relative(ROOT, out);
if (!rel.startsWith('..') && !path.isAbsolute(rel)) die('evidence must be written outside the repo');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'plan.json'), JSON.stringify({ questions_version: F.QUESTIONS_VERSION, planned, maxCalls, sets: plans.map(p => ({ id: p.set.id, tasks: p.tasks.map(({ question, ...t }) => t) })) }, null, 2));
let failures = 0, calls = 0;
const results = [];
for (const { set, tasks } of plans) {
  const rows = [];
  for (const t of tasks) {
    if (failures >= STOP_AFTER_FAILURES) { rows.push({ id: t.id, format: t.format, order: t.order, seq: t.seq, task_hash: t.task_hash, value: null, error: 'not run: stopped after failures' }); continue; }
    calls++;
    const t0 = process.hrtime.bigint();
    let row;
    try {
      const r = await classify(null, { state: t.state, questions: { q: t.question } });
      const a = r && r.answers && Object.values(r.answers)[0];
      if (!r || r.stopReason !== 'stop' || !a || !F.CHOICES[t.format].includes(a.choice)) throw new Error(r && r.stopReason !== 'stop' ? `stopReason ${r && r.stopReason}` : 'no valid choice');
      row = { value: a.choice, probabilities: a.probabilities ?? null, error: null };
    } catch (e) { failures++; row = { value: null, probabilities: null, error: String(e.message).slice(0, 200) }; }
    rows.push({ id: t.id, format: t.format, order: t.order, seq: t.seq, task_hash: t.task_hash, ...row, latency_ms: Math.round(Number(process.hrtime.bigint() - t0) / 1e3) / 1e3 });
  }
  // Exact ties keep their raw choice and probabilities on the row but defer every action that reads them (formats.js).
  // Near-ties (within 0.01, not equal) are warned about only.
  for (const r of rows) { r.exact_tie = F.exactTie(r); r.near_tie = F.nearTie(r); }
  const orientation = F.checkOrientation(tasks, rows);
  const rep = F.report(set, rows);
  results.push({ set: set.id, provenance: set.provenance, rows, orientation, ...rep });
}
fs.writeFileSync(path.join(out, 'rows.json'), JSON.stringify(results.map(r => ({ set: r.set, rows: r.rows })), null, 2));
const summary = { run_id: runId, mode: live ? 'live-local-clef' : 'offline-stub', grader: graderId, questions_version: F.QUESTIONS_VERSION, planned, calls_made: calls, failures, not_run: planned - calls,
  stopped: failures >= STOP_AFTER_FAILURES, offline_blocked_attempts: live ? null : attempts, subject_calls: 0, out,
  sets: results.map(r => ({ set: r.set, orientation_ok: r.orientation.ok, orientation_problems: r.orientation.problems, denominators: r.denominators, aggregate: r.aggregate,
    exact_ties: r.rows.filter(x => x.exact_tie).map(x => `${x.id}/${x.format}/${x.order}`), near_ties: r.rows.filter(x => x.near_tie).map(x => `${x.id}/${x.format}/${x.order}`), cases: r.cases.map(c => ({ id: c.id, label: c.label, actions: c.actions, incomplete: c.incomplete, keep_swaps: c.keepSwaps, probes: c.probes })) })) };
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(summary, null, 2));

// ---------- readable output ----------
const lines = [`Clef format check (${summary.mode}, ${graderId}); ${calls}/${planned} calls, ${failures} failed${summary.stopped ? `, STOPPED after ${STOP_AFTER_FAILURES} failures (partial; unrun calls DEFER)` : ''}; evidence: ${out}`];
if (!live) lines.push('OFFLINE STUB: choices are hash-derived placeholders that test wiring only. They say nothing about Clef or about voice.');
for (const r of summary.sets) {
  lines.push('', `== ${r.set}  (orientation ${r.orientation_ok ? 'ok' : 'PROBLEMS: ' + r.orientation_problems.join('; ')})`);
  lines.push('case                         label   standalone  preference  anchored  gate      order-swap(pref/anch/gate)');
  for (const c of r.cases) lines.push(`${c.id.padEnd(28)} ${String(c.label ?? '-').padEnd(7)} ${c.actions.standalone.padEnd(11)} ${c.actions.preference.padEnd(11)} ${c.actions.anchored.padEnd(9)} ${c.actions.gate.padEnd(9)} ${['preference', 'anchored', 'gate'].map(k => c.keep_swaps[k] ? 'Y' : '.').join('/')}${c.incomplete ? '  (missing calls)' : ''}`);
  const d = r.denominators;
  if (d.all - d.unlabelled > 0) {
    lines.push('', `aggregate on labelled synthetic controls (worse ${d.worse}, both-bad ${d.bad}, better ${d.better}, tie ${d.tie}); author expectations, not reader judgments:`);
    lines.push('rule         keep-on-worse  keep-on-both-bad  useful-keep  useful-lost  defer  keep-changing-swaps  new-false-keep-vs-standalone');
    for (const [k, a] of Object.entries(r.aggregate)) lines.push(`${k.padEnd(12)} ${String(a.keep_on_worse).padEnd(14)} ${String(a.keep_on_both_bad).padEnd(17)} ${String(a.useful_keep).padEnd(12)} ${String(a.useful_keep_lost).padEnd(12)} ${String(a.defer).padEnd(6)} ${String(a.keep_changing_order_swaps ?? 'n/a').padEnd(20)} ${a.new_false_keep_vs_standalone ?? 'n/a'}`);
  }
  if (r.exact_ties.length) lines.push('', `exact ties (top two probabilities equal; raw choice kept, every action using it DEFERs): ${r.exact_ties.join(', ')}`);
  if (r.near_ties.length) lines.push('', `near-ties (top two within 0.01 but not equal; warning only, the choice still decides): ${r.near_ties.join(', ')}`);
  if (d.unlabelled) lines.push('', `${d.unlabelled} unlabelled repo excerpt(s): decisions shown, never scored. No human label exists for them.`);
}
lines.push('', 'Not voice validity: no independent human judgments. Standalone is the comparator, not an adopted rule. See evals/clef-formats/LIMITS.md.');
console.log(lines.join('\n'));
if (!live && (attempts.network || attempts.process)) { console.error('offline run attempted network or process start'); process.exit(1); }
if (summary.stopped) { console.error(`STOPPED after ${failures} failed calls; ${planned - calls} call(s) not run. Partial evidence and report written to ${out}`); process.exit(3); }
process.exit(summary.sets.every(s => s.orientation_ok) ? 0 : 1);
