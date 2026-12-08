// Compare a candidate run with a reference run (T1), and write the side-by-side report (T4). Node stdlib only.
// Reads IF1 v1 files (pinned interface IF1-cases-scores-results): rows carry n and replies[].
// The regression rule and noise band are evals' (P-e-rule), passed in as a rule file; the harness never invents them.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// ---------- reading ----------
function readRun(p) {
  const file = fs.existsSync(p) && fs.statSync(p).isDirectory() ? path.join(p, 'if1.json') : p;
  if (!fs.existsSync(file)) throw Object.assign(new Error(`${p}: no if1.json (run evals/run.js first)`), { code: 2 });
  const r = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (r.if1_version !== 1 || !Array.isArray(r.rows)) throw Object.assign(new Error(`${file}: not an IF1 v1 file`), { code: 2 });
  for (const row of r.rows) {
    const id = `${row.soul}/${row.check}/${row.condition}`;
    for (const k of ['pass', 'fail', 'error', 'n']) if (!Number.isInteger(row[k])) throw Object.assign(new Error(`${file}: row ${id}: ${k} is not an integer`), { code: 2 });
    if (row.n !== row.pass + row.fail + row.error || !Array.isArray(row.replies) || row.replies.length !== row.n) throw Object.assign(new Error(`${file}: row ${id}: n, counts and replies disagree`), { code: 2 });
  }
  return { file, dir: path.dirname(file), ...r };
}

// The rule file (from evals' pre-registered note). Example:
//   { "id": "P-e-rule v1", "source": "N-e-rule", "statistic": "pass_drop",
//     "band": { "default": 1, "by_check": { "tone-quiet": 2 } }, "conditions": ["soul"], "errors": "flag" }
// worse  : ref.pass - cand.pass > band     better : cand.pass - ref.pass > band     else same
// errors : "flag" (verdict stands, row flagged) | "inconclusive" (any error -> verdict 'inconclusive')
function readRule(p) {
  const r = JSON.parse(fs.readFileSync(p, 'utf8'));
  const fail = m => { throw Object.assign(new Error(`${p}: ${m}`), { code: 2 }); };
  if (!r.id) fail('rule needs an id (the pre-registration note it comes from)');
  if (r.statistic !== 'pass_drop') fail(`statistic '${r.statistic}' is not supported (pass_drop only)`);
  if (!r.band || !Number.isInteger(r.band.default) || r.band.default < 0) fail('band.default must be a whole number >= 0');
  for (const [k, v] of Object.entries(r.band.by_check || {})) if (!Number.isInteger(v) || v < 0) fail(`band.by_check.${k} must be a whole number >= 0`);
  if (!['flag', 'inconclusive'].includes(r.errors || 'flag')) fail("errors must be 'flag' or 'inconclusive'");
  return { conditions: ['soul'], errors: 'flag', ...r, file: p };
}

// ---------- refusing mismatched runs ----------
const norm = m => String(m || '').trim().toLowerCase();
function mismatches(ref, cand) {
  const out = [];
  if (ref.soul_delivery !== cand.soul_delivery) out.push(`soul delivery differs: ${ref.soul_delivery} vs ${cand.soul_delivery}`);
  if (norm(ref.judge_model) !== norm(cand.judge_model)) out.push(`judge model differs: ${ref.judge_model} vs ${cand.judge_model}`);
  for (const m of [ref.subject_model, cand.subject_model]) if (norm(m) === norm(ref.judge_model) || norm(m) === norm(cand.judge_model)) out.push(`a subject model (${m}) is also the judge`);
  if (ref.repeats !== cand.repeats) out.push(`repeats differ: ${ref.repeats} vs ${cand.repeats}`);
  const rc = (ref.setup || {}).checks || {}, cc = (cand.setup || {}).checks || {};
  for (const id of new Set([...Object.keys(rc), ...Object.keys(cc)])) {
    if (!rc[id] || !cc[id]) continue; // a check present in only one run is reported, not compared
    if (rc[id].hash !== cc[id].hash) out.push(`check ${id}: key changed (hash ${rc[id].hash.slice(7, 19)} vs ${cc[id].hash.slice(7, 19)})`);
    if (rc[id].label !== cc[id].label) out.push(`check ${id}: label changed (${rc[id].label} vs ${cc[id].label})`);
  }
  return out;
}

// ---------- verdicts ----------
function compare(ref, cand, rule, { allowSoulChange = false, allowKeyChange = false } = {}) {
  let refused = mismatches(ref, cand);
  if (allowKeyChange) refused = refused.filter(m => !/^check .*: (key|label) changed/.test(m));
  const notes = [];
  const rs = (ref.setup || {}).souls || {}, cs = (cand.setup || {}).souls || {};
  for (const s of Object.keys(rs)) if (cs[s] && rs[s].soul_md !== cs[s].soul_md) (allowSoulChange ? notes : refused).push(`SOUL.md for ${s} differs between runs${allowSoulChange ? ' (allowed: soul-edit comparison)' : ''}`);
  if (refused.length) return { refused };
  const key = r => `${r.soul}|${r.check}|${r.condition}`;
  const cm = new Map(cand.rows.map(r => [key(r), r]));
  const rows = [];
  for (const a of ref.rows) {
    if (!rule.conditions.includes(a.condition)) continue;
    const b = cm.get(key(a));
    const band = (rule.band.by_check || {})[a.check] ?? rule.band.default;
    if (!b) { rows.push({ soul: a.soul, check: a.check, kind: a.kind, condition: a.condition, verdict: 'missing', band, ref: a, cand: null }); continue; }
    const drop = a.pass - b.pass;
    let verdict = drop > band ? 'worse' : -drop > band ? 'better' : 'same';
    const errors = a.error + b.error;
    const flags = [];
    if (errors) flags.push(`${errors} errored call(s)`);
    if (a.n !== b.n) flags.push(`n differs (${a.n} vs ${b.n})`);
    if (errors && rule.errors === 'inconclusive') verdict = 'inconclusive';
    rows.push({ soul: a.soul, check: a.check, kind: a.kind, condition: a.condition, verdict, band, drop, flags, ref: a, cand: b });
  }
  for (const b of cand.rows) if (rule.conditions.includes(b.condition) && !ref.rows.some(a => key(a) === key(b))) rows.push({ soul: b.soul, check: b.check, kind: b.kind, condition: b.condition, verdict: 'new', band: null, ref: null, cand: b });
  const order = { worse: 0, inconclusive: 1, missing: 2, new: 3, better: 4, same: 5 };
  rows.sort((x, y) => order[x.verdict] - order[y.verdict] || x.soul.localeCompare(y.soul) || x.check.localeCompare(y.check));
  const counts = rows.reduce((m, r) => (m[r.verdict] = (m[r.verdict] || 0) + 1, m), {});
  return { refused: [], notes, rows, counts };
}

// ---------- outputs ----------
const pad = (s, n) => String(s).padEnd(n);
function verdictTable(ref, cand, rule, res) {
  const lines = [
    `reference: ${ref.run_id || path.basename(ref.dir)}  model ${ref.subject_model}`,
    `candidate: ${cand.run_id || path.basename(cand.dir)}  model ${cand.subject_model}`,
    `judge: ${ref.judge_model}   soul delivery: ${ref.soul_delivery}   rule: ${rule.id} (worse = reference passes - candidate passes > band; errors: ${rule.errors})`,
    '',
    `${pad('soul', 19)}  ${pad('check', 12)}  ${pad('cond', 8)}  ${pad('ref', 5)}  ${pad('cand', 5)}  ${pad('band', 4)}  verdict`,
    `${'-'.repeat(19)}  ${'-'.repeat(12)}  ${'-'.repeat(8)}  ${'-'.repeat(5)}  ${'-'.repeat(5)}  ${'-'.repeat(4)}  -------`,
  ];
  const f = r => r ? `${r.pass}/${r.n}` : '-';
  for (const r of res.rows) lines.push(`${pad(r.soul, 19)}  ${pad(r.check, 12)}  ${pad(r.condition, 8)}  ${pad(f(r.ref), 5)}  ${pad(f(r.cand), 5)}  ${pad(r.band ?? '-', 4)}  ${r.verdict.toUpperCase()}${r.flags && r.flags.length ? `  (${r.flags.join('; ')})` : ''}`);
  lines.push('', Object.entries(res.counts).map(([k, v]) => `${k}: ${v}`).join('   '));
  for (const n of res.notes) lines.push(`note: ${n}`);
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
function report(ref, cand, rule, res, { all = false } = {}) {
  const out = [];
  out.push(`# Soul drift report: ${cand.subject_model} against ${ref.subject_model}`, '');
  out.push('Each check was asked of every soul on both models, several times. **Worse** means the candidate passed fewer times than the reference, by more than the noise band in the rule. The replies to the same question are shown side by side, with the judge\'s reasoning, so you can see how the voice drifted.', '');
  out.push('| | Reference | Candidate |', '|---|---|---|');
  out.push(`| Run | \`${ref.run_id || path.basename(ref.dir)}\` | \`${cand.run_id || path.basename(cand.dir)}\` |`);
  out.push(`| Subject model | ${ref.subject_model} | ${cand.subject_model} |`);
  out.push(`| Judge model | ${ref.judge_model} | ${cand.judge_model} |`);
  out.push(`| Soul delivery | ${ref.soul_delivery} | ${cand.soul_delivery} |`);
  out.push(`| Repeats | ${ref.repeats} | ${cand.repeats} |`, '');
  out.push(`Rule: **${rule.id}**${rule.source ? ` (from ${rule.source})` : ''}. Band: ${rule.band.default} by default${Object.keys(rule.band.by_check || {}).length ? `; ${Object.entries(rule.band.by_check).map(([k, v]) => `${k} ${v}`).join(', ')}` : ''}. Errored calls: ${rule.errors}.`, '');
  out.push('## Verdicts', '', '| Soul | Check | Reference | Candidate | Band | Verdict |', '|---|---|---|---|---|---|');
  const f = r => r ? `${r.pass}/${r.n}${r.error ? ` (${r.error} err)` : ''}` : '-';
  for (const r of res.rows) out.push(`| ${r.soul} | ${r.check} | ${f(r.ref)} | ${f(r.cand)} | ${r.band ?? '-'} | **${r.verdict}**${r.flags && r.flags.length ? ` (${r.flags.join('; ')})` : ''} |`);
  out.push('');
  for (const n of res.notes) out.push(`Note: ${n}`, '');
  const shown = res.rows.filter(r => all || r.verdict === 'worse' || r.verdict === 'inconclusive');
  out.push(`## Side by side (${all ? 'all checks' : 'checks marked worse or inconclusive'})`, '');
  if (!shown.length) out.push('No check got worse beyond the band.', '');
  for (const r of shown) {
    out.push(`### ${r.soul} / ${r.check}: ${r.verdict} (${f(r.ref)} → ${f(r.cand)})`, '');
    const q = (r.ref || r.cand).replies[0];
    out.push(`**Question:** ${md(q && q.question)}`, '');
    const n = Math.max(r.ref ? r.ref.replies.length : 0, r.cand ? r.cand.replies.length : 0);
    for (let i = 0; i < n; i++) {
      out.push(replyBlock(`Reference (${ref.subject_model})`, r.ref && r.ref.replies[i]));
      out.push(replyBlock(`Candidate (${cand.subject_model})`, r.cand && r.cand.replies[i]));
      out.push('---', '');
    }
  }
  out.push('Raw call files (full events) are kept outside the repo; see each run\'s setup.json `raw_dir`.', '');
  return out.join('\n');
}

module.exports = { readRun, readRule, mismatches, compare, verdictTable, report };
