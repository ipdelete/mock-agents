// Compare a candidate run with stored reference runs (T1), and write the side-by-side report (T4). Node stdlib only.
// Reads IF1 v1 files (pinned interface IF1-cases-scores-results) through evals' reader (evals/if1-read.js).
// The verdicts are evals' pre-registered rule (evals/rule.js verdict(), note N-e-rule-prereg): the harness doesn't
// re-implement or tune it. The harness owns: reading runs, refusing runs not made the same way, and the report.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { readIF1 } = require('./if1-read.js');
const rule = require('./rule.js');
const KNOWN_LIMITS = fs.readFileSync(path.join(__dirname, 'known-limits.md'), 'utf8');
// The check's fitted/held-out label, as recorded in the candidate run's setup (from the key).
function labelOf(run, soul, check) {
  const c = ((run.setup || {}).checks || {})[`${soul}/${check}`];
  return c && c.label ? c.label : null;
}
// Floor (RK2-floor): under evals/rule.js a candidate is worse only when it passes fewer than (worst reference - band).
// When that is 0 or less, no candidate result can be worse: the check can't show a drop.
const cantShowDrop = v => v.band !== null && v.band !== undefined && v.refMin !== null && v.refMin !== undefined && v.refMin - v.band <= 0;

// ---------- reading ----------
function readRun(p) {
  const file = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'if1.json') : p;
  if (!fs.existsSync(file)) throw Object.assign(new Error(`${p}: no if1.json (run evals/run.js first)`), { code: 2 });
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (r.if1_version !== 1 || !Array.isArray(r.rows)) throw Object.assign(new Error(`${file}: not an IF1 v1 file`), { code: 2 });
  try { readIF1(r); } catch (e) { throw Object.assign(new Error(`${file}: ${e.message}`), { code: 2 }); }
  return { file, dir: path.dirname(file), name: r.run_id || path.basename(path.dirname(file)), ...r };
}

// ---------- refusing runs not made the same way (RC-h-compare) ----------
const norm = m => String(m || '').trim().toLowerCase();
function mismatches(runs, { allowSoulChange = false, allowKeyChange = false } = {}) {
  const [a, ...rest] = runs, out = [], notes = [];
  for (const b of rest) {
    const who = `${a.name} vs ${b.name}`;
    if (a.soul_delivery !== b.soul_delivery) out.push(`soul delivery differs (${who}): ${a.soul_delivery} vs ${b.soul_delivery}`);
    if (norm(a.judge_model) !== norm(b.judge_model)) out.push(`judge model differs (${who}): ${a.judge_model} vs ${b.judge_model}`);
    if (a.repeats !== b.repeats) out.push(`repeats differ (${who}): ${a.repeats} vs ${b.repeats}`);
    const ac = (a.setup || {}).checks || {}, bc = (b.setup || {}).checks || {};
    for (const id of Object.keys(ac)) {
      if (!bc[id]) continue;
      if (ac[id].hash !== bc[id].hash) (allowKeyChange ? notes : out).push(`check ${id}: key changed (${who})`);
      if (ac[id].label !== bc[id].label) (allowKeyChange ? notes : out).push(`check ${id}: label changed (${who}: ${ac[id].label} vs ${bc[id].label})`);
    }
    const as = (a.setup || {}).souls || {}, bs = (b.setup || {}).souls || {};
    for (const s of Object.keys(as)) if (bs[s] && as[s].soul_md !== bs[s].soul_md) (allowSoulChange ? notes : out).push(`SOUL.md for ${s} differs (${who})`);
  }
  for (const r of runs) if (runs.some(x => norm(x.judge_model) === norm(r.subject_model))) out.push(`subject model ${r.subject_model} is also a judge`);
  return { refused: [...new Set(out)], notes: [...new Set(notes)] };
}
function refsSameModel(refs) {
  const m = new Set(refs.map(r => norm(r.subject_model)));
  return m.size === 1 ? [] : [`reference runs use different subject models (${[...m].join(', ')}); the band must come from reruns of one setup`];
}

// ---------- markdown difference (RK1-judge-markdown) ----------
// Share of judged replies with markdown structure (headings, tables, lists, bold). The judge tilts against heavy
// markdown, so a judged check whose reference and candidate differ by 2+ repeats in this is marked for reading.
const MD = /^\s{0,3}#{1,6}\s|^\s*\|.*\|\s*$|^\s*(?:[-*+]|\d+\.)\s+\S|\*\*[^*\n]+\*\*/m;
const mdCount = row => row ? row.replies.filter(x => x.by === 'judge' && MD.test(x.reply || '')).length : 0;
function markdownDiffers(refRow, candRow) {
  if (!refRow || !candRow || !candRow.replies.some(x => x.by === 'judge')) return false;
  return Math.abs(mdCount(refRow) - mdCount(candRow)) >= 2;
}

// ---------- verdicts (evals' rule) ----------
function compare(refs, cand, opts = {}) {
  if (refs.length < 2) return { refused: ['the noise band needs at least 2 reference runs of the same setup (T2; N-e-rule-prereg): pass --reference twice'], notes: [] };
  const m = mismatches([...refs, cand], opts);
  m.refused.push(...refsSameModel(refs));
  if (m.refused.length) return m;
  const rows = rule.verdict(refs, cand);
  const find = (run, soul, check) => run.rows.find(r => r.soul === soul && r.check === check && r.condition === 'soul') || null;
  const base = (run, soul, check) => run.rows.find(r => r.soul === soul && r.check === check && r.condition === 'baseline') || null;
  const order = { worse: 0, inconclusive: 1, 'too-noisy': 2, better: 3, same: 4 };
  const out = rows.map(v => { const rr = refs.map(r => find(r, v.soul, v.check)), c = find(cand, v.soul, v.check); return { ...v, label: labelOf(cand, v.soul, v.check), floor: ['same', 'better'].includes(v.verdict) && cantShowDrop(v), refs: rr, cand: c, candBaseline: base(cand, v.soul, v.check), refBaseline: base(refs[0], v.soul, v.check), markdownDiffers: markdownDiffers(rr[0], c), markdown: { ref: mdCount(rr[0]), cand: mdCount(c) } }; })
    .sort((x, y) => (order[x.verdict] ?? 9) - (order[y.verdict] ?? 9) || x.soul.localeCompare(y.soul) || x.check.localeCompare(y.check));
  const counts = out.reduce((c, r) => (c[r.verdict] = (c[r.verdict] || 0) + 1, c), {});
  return { refused: [], notes: m.notes, rows: out, counts };
}

// ---------- outputs ----------
const pad = (s, n) => String(s).padEnd(n);
const f = r => r ? `${r.pass}/${r.n}${r.error ? `(${r.error}e)` : ''}` : '-';
const RULE_LINE = 'rule: evals/rule.js (N-e-rule-prereg): worse = candidate < worst reference - band; band = largest swing between reference runs; errors -> inconclusive; band >= 2 -> too-noisy';

function verdictTable(refs, cand, res) {
  const lines = [
    ...refs.map((r, i) => `reference ${i + 1}: ${r.name}  model ${r.subject_model}`),
    `candidate:   ${cand.name}  model ${cand.subject_model}`,
    `judge: ${cand.judge_model}   soul delivery: ${cand.soul_delivery}   repeats: ${cand.repeats}`,
    RULE_LINE, '',
    `${pad('soul', 19)}  ${pad('check', 14)}  ${pad('label', 9)}  ${pad('references', 13)}  ${pad('band', 4)}  ${pad('cand', 6)}  verdict`,
    `${'-'.repeat(19)}  ${'-'.repeat(14)}  ${'-'.repeat(9)}  ${'-'.repeat(13)}  ${'-'.repeat(4)}  ${'-'.repeat(6)}  -------`,
  ];
  for (const r of res.rows) lines.push(`${pad(r.soul, 19)}  ${pad(r.check, 14)}  ${pad(r.label ?? '-', 9)}  ${pad(r.refs.map(f).join(' '), 13)}  ${pad(r.band ?? '-', 4)}  ${pad(f(r.cand), 6)}  ${r.verdict.toUpperCase()}${r.floor ? "  (can't show a drop: worst reference " + r.refMin + '/' + r.n + ', band ' + r.band + ')' : ''}${r.why ? `  (${r.why})` : ''}${r.markdownDiffers ? '  [markdown differs: read the replies]' : ''}`);
  lines.push('', Object.entries(res.counts).map(([k, v]) => `${k}: ${v}`).join('   '));
  for (const n of res.notes) lines.push(`note: ${n}`);
  if (res.rows.some(r => r.label === 'fitted')) lines.push('fitted = written or edited after replies were seen (DQ-e-labels): these results read as tuned.');
  if (res.rows.some(r => r.floor)) lines.push("can't show a drop = the worst reference minus the band is 0 or less, so no candidate could be marked worse (RK2-floor).");
  lines.push("known limits (in every report, evals/known-limits.md): fitted tone probes read as tuned; floor checks can't show a drop; the judge leans slightly against markdown-heavy replies (RK1).");
  return lines.join('\n');
}

const md = s => String(s ?? '').replace(/\r/g, '');
const quote = s => md(s).split('\n').map(l => `> ${l}`).join('\n');
function replyBlock(label, x) {
  if (!x) return `**${label}:** (no reply)\n`;
  const v = x.verdict ? `${x.verdict}${x.by ? ` (by ${x.by})` : ''}` : `ERROR: ${md(x.error)}`;
  const why = x.reasoning ? `\n\n*Why:* ${md(x.reasoning)}` : '';
  return `**${label}, repeat ${x.repeat}: ${v}**\n\n${quote(x.reply || '(empty)')}${why}\n`;
}
function report(refs, cand, res, { all = false } = {}) {
  const ref = refs[0];
  const out = [];
  out.push(`# Soul drift report: ${cand.subject_model} against ${ref.subject_model}`, '');
  out.push('Each check was asked of every soul on both models, several times. The reference model was run more than once, and the largest swing between those runs is the **noise band**. A check is **worse** when the candidate passed fewer times than the worst reference run, by more than the band. The replies to the same question are shown side by side, with the judge\'s reasoning, so you can see how the voice drifted.', '');
  out.push(`| | ${refs.map((_, i) => `Reference ${i + 1}`).join(' | ')} | Candidate |`, `|---|${refs.map(() => '---|').join('')}---|`);
  out.push(`| Run | ${refs.map(r => `\`${r.name}\``).join(' | ')} | \`${cand.name}\` |`);
  out.push(`| Subject model | ${refs.map(r => r.subject_model).join(' | ')} | ${cand.subject_model} |`);
  out.push(`| Judge model | ${refs.map(r => r.judge_model).join(' | ')} | ${cand.judge_model} |`);
  out.push(`| Soul delivery | ${refs.map(r => r.soul_delivery).join(' | ')} | ${cand.soul_delivery} |`);
  out.push(`| Repeats | ${refs.map(r => r.repeats).join(' | ')} | ${cand.repeats} |`, '');
  out.push(`Rule: the pre-registered rule in \`evals/rule.js\` (note N-e-rule-prereg). **Inconclusive** means a compared row had an errored call, unequal repeats, or was missing; **too-noisy** means the reference runs themselves swung by 2 or more.`, '');
  out.push('## Verdicts', '', `| Soul | Check | Label | ${refs.map((_, i) => `Ref ${i + 1}`).join(' | ')} | Band | Candidate | Verdict | Baseline (cand) |`, `|---|---|---|${refs.map(() => '---|').join('')}---|---|---|---|`);
  for (const r of res.rows) out.push(`| ${r.soul} | ${r.check} | ${r.label ?? '-'} | ${r.refs.map(f).join(' | ')} | ${r.band ?? '-'} | ${f(r.cand)} | **${r.verdict}**${r.floor ? " — *can't show a drop*" : ''}${r.why ? ` (${r.why})` : ''}${r.markdownDiffers ? ' — *markdown differs*' : ''} | ${f(r.candBaseline)} |`);
  out.push('');
  for (const n of res.notes) out.push(`Note: ${n}`, '');
  const fitted = res.rows.filter(r => r.label === 'fitted').map(r => `${r.soul} / ${r.check}`);
  const floor = res.rows.filter(r => r.floor).map(r => `${r.soul} / ${r.check}`);
  out.push(`**Labels** come from each run's setup (the key). ${fitted.length ? `Fitted, so read as tuned: ${fitted.join(', ')}.` : 'No fitted checks in this run.'}`, '');
  if (floor.length) out.push(`**Can't show a drop** (RK2-floor): ${floor.join(', ')}. The worst reference run passed so few times that, with the band, no candidate result could be marked worse. *Same* here means nothing, not no change.`, '');
  out.push(KNOWN_LIMITS.replace(/^# .*\n+/, '## Known limits\n\n').replace(/^Every report.*\n\n/m, ''), '');
  const shown = res.rows.filter(r => all || ['worse', 'inconclusive', 'too-noisy'].includes(r.verdict) || (r.markdownDiffers && r.verdict !== 'same'));
  out.push(`## Side by side (${all ? 'all checks' : 'checks marked worse, inconclusive or too-noisy'})`, '');
  if (!shown.length) out.push('No check got worse beyond the band, and none was inconclusive.', '');
  for (const r of shown) {
    const refRow = r.refs[0];
    out.push(`### ${r.soul} / ${r.check} [${r.label ?? 'no label'}]: ${r.verdict} (references ${r.refs.map(f).join(', ')} → candidate ${f(r.cand)}, band ${r.band ?? '-'})`, '');
    if (r.markdownDiffers) out.push(`**Markdown differs** (judged replies using headings, tables, lists or bold: reference ${r.markdown.ref}, candidate ${r.markdown.cand}). The judge leans slightly against markdown-heavy replies (RK1), so read these replies before trusting the verdict.`, '');
    const q = (refRow || r.cand || { replies: [] }).replies[0];
    out.push(`**Question:** ${md(q && q.question)}`, '');
    const n = Math.max(refRow ? refRow.replies.length : 0, r.cand ? r.cand.replies.length : 0);
    for (let i = 0; i < n; i++) {
      out.push(replyBlock(`Reference 1 (${ref.subject_model})`, refRow && refRow.replies[i]));
      out.push(replyBlock(`Candidate (${cand.subject_model})`, r.cand && r.cand.replies[i]));
      out.push('---', '');
    }
  }
  out.push('Raw call files (full events) are kept outside the repo; see each run\'s setup.json `raw_dir`.', '');
  return out.join('\n');
}

module.exports = { readRun, mismatches, compare, verdictTable, report };
