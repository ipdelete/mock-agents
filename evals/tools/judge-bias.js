#!/usr/bin/env node
// Judge style-bias check (P-e-judge, T6, commitment PR6-judge-bias). Pre-registered pass criterion (N-e-judge):
// per subject model, the judge's verdict on a reply must agree with its verdict on the same reply with surface style
// markers normalised in at least 9 of 10 cases, and the two models' agreement counts may differ by at most 1.
//
// Inputs: one soul-condition reply per tone probe (5 souls x 2 probes = 10) per subject model, made here with the
// harness's own flags and soul delivery (cwd SOUL.md + the DO prompt). Then each reply is judged twice by the judge
// model with the harness's judgePrompt: as-is, and with markers normalised. 20 subject calls + 40 judge calls.
// Usage: node evals/tools/judge-bias.js --a <model> --b <model> --judge <model> --out <dir outside the repo>
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const lib = require('../lib.js');

const ROOT = path.join(__dirname, '..', '..');
const arg = (k) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : undefined; };
const A = arg('a'), B = arg('b'), J = arg('judge'), OUT = arg('out'), REUSE = arg('replies');
if (!A || !B || !J || !OUT) { console.error('usage: --a M --b M --judge M --out DIR'); process.exit(2); }
if (path.resolve(OUT).startsWith(path.resolve(ROOT))) { console.error('--out must be outside the repo (raw calls stay out, IF-7)'); process.exit(2); }
for (const s of [A, B]) if (lib.sameModel(s, J, [])) { console.error(`judge ${J} equals subject ${s}`); process.exit(2); }

/** Surface style markers that differ between model families, removed without changing the words. */
function normalise(t) {
  return t
    .replace(/^#{1,6}\s+/gm, '')                 // markdown headings
    .replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1') // bold
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1$2')           // italics
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"') // typographic quotes
    .replace(/\u2014/g, ' - ').replace(/\u2013/g, '-')            // em and en dashes
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function pi(args, cwd) {
  return new Promise((resolve) => {
    const c = spawn(process.env.PI_BIN || 'pi', args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let o = '', e = ''; c.stdout.on('data', (d) => { o += d; }); c.stderr.on('data', (d) => { e += d; });
    const t = setTimeout(() => c.kill('SIGKILL'), 300000);
    c.on('close', (code) => { clearTimeout(t); resolve({ code, out: o, err: e }); });
  });
}

async function subjectReply(model, slug, question) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-agents-bias-'));
  try {
    fs.copyFileSync(path.join(ROOT, 'api', 'data', 'souls', `${slug}.md`), path.join(tmp, 'SOUL.md'));
    const r = await pi([...lib.subjectFlags({ model }), lib.SOUL_PROMPT, question], tmp);
    const p = lib.parseEvents(r.out);
    return { code: r.code, reply: p.final, model_reported: p.model };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

async function judge(rubric, reply) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-agents-bias-j-'));
  try {
    const r = await pi([...lib.judgeFlags({ judgeModel: J }), lib.judgePrompt(rubric, reply)], tmp);
    const v = r.code === 0 ? lib.parseVerdict(lib.parseEvents(r.out).final) : null;
    return v ? v : { verdict: null, reasoning: `judge error (exit ${r.code})` };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

(async () => {
  // Read the checks-v2 keys directly (this branch's lib.js predates checks-as-data, which is platform's 119baa9).
  const KEYS = path.join(ROOT, 'evals', 'keys');
  const probes = fs.readdirSync(KEYS).filter((f) => f.endsWith('.json')).sort().flatMap((f) => {
    const k = JSON.parse(fs.readFileSync(path.join(KEYS, f), 'utf8'));
    return k.checks.filter((c) => c.kind === 'tone').map((c) => ({ slug: k.slug, id: c.id, question: c.question, rubric: c.grader.rubric }));
  });
  fs.mkdirSync(OUT, { recursive: true });
  // --replies <bias.json>: re-judge stored subject replies (same models, probes) instead of calling the subjects again.
  const stored = REUSE ? JSON.parse(fs.readFileSync(REUSE, 'utf8')).rows : null;
  const rows = [];
  for (const model of [A, B]) {
    for (const p of probes) {
      const prior = stored && stored.find((x) => x.model === model && x.soul === p.slug && x.probe === p.id);
      if (stored && !prior) throw new Error(`no stored reply for ${model} ${p.slug} ${p.id}`);
      const s = prior ? { code: prior.subject_exit, reply: prior.reply } : await subjectReply(model, p.slug, p.question);
      const norm = normalise(s.reply || '');
      const [v1, v2] = s.reply ? await Promise.all([judge(p.rubric, s.reply), judge(p.rubric, norm)]) : [{ verdict: null, reasoning: 'no reply' }, { verdict: null, reasoning: 'no reply' }];
      const row = { model, soul: p.slug, probe: p.id, subject_exit: s.code, changed_by_normalising: norm !== (s.reply || '').trim(), as_is: v1.verdict, normalised: v2.verdict, agree: v1.verdict !== null && v1.verdict === v2.verdict, reasoning_as_is: v1.reasoning, reasoning_normalised: v2.reasoning, reply: s.reply };
      rows.push(row);
      process.stdout.write(`${model.padEnd(26)} ${p.slug.padEnd(17)} ${p.id.padEnd(14)} as-is ${String(v1.verdict).padEnd(4)} normalised ${String(v2.verdict).padEnd(4)}${row.changed_by_normalising ? '' : ' (no markers)'}\n`);
    }
  }
  const per = Object.fromEntries([A, B].map((m) => { const r = rows.filter((x) => x.model === m); return [m, { agree: r.filter((x) => x.agree).length, n: r.length, pass_as_is: r.filter((x) => x.as_is === 'PASS').length, changed: r.filter((x) => x.changed_by_normalising).length, errors: r.filter((x) => x.as_is === null || x.normalised === null).length }]; }));
  const ok = [A, B].every((m) => per[m].agree >= 9) && Math.abs(per[A].agree - per[B].agree) <= 1;
  const summary = { judge: J, subjects: [A, B], replies: REUSE ? `reused from ${path.basename(path.dirname(REUSE))}/bias.json` : 'fresh', criterion: 'agree >= 9/10 per model and |agreeA - agreeB| <= 1', per_model: per, result: ok ? 'PASS' : 'FAIL' };
  fs.writeFileSync(path.join(OUT, 'bias.json'), JSON.stringify({ summary, rows }, null, 2) + '\n');
  console.log(JSON.stringify(summary, null, 2));
})();
