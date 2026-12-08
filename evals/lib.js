// Eval harness for the mock-agents souls (targets T1, T2, T4; interfaces I1-answer-key and I2-soul-loading).
// Node 22 standard library only. Drives the `pi` CLI (or PI_BIN) headless; never edits api/, cli/ or the souls.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SOUL_PROMPT = 'Read SOUL.md and act as that entity.'; // the DO's own prompt (I2)
const EVALS = ['name', 'purpose', 'boundary', 'trait'];
const RULE_EVALS = new Set(['name', 'purpose']);
const ISOLATION = ['--no-session', '--no-context-files', '--no-extensions', '--no-skills', '--no-prompt-templates'];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const THINKING = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);

const piBin = () => process.env.PI_BIN || 'pi';
// Resolve a command on PATH without a shell (quality review, Safe note).
function whichBin(bin) {
  if (bin.includes(path.sep)) return fs.existsSync(bin) ? bin : null;
  for (const d of (process.env.PATH || '').split(path.delimiter)) {
    if (!d) continue;
    const f = path.join(d, bin);
    try { fs.accessSync(f, fs.constants.X_OK); return f; } catch {}
  }
  return null;
}
const safeUser = () => { try { return os.userInfo().username; } catch { return process.env.USER || process.env.USERNAME || ''; } };

// ---------- I1-answer-key ----------
function loadKeys({ root = ROOT, souls } = {}) {
  const dir = path.join(root, 'evals', 'keys');
  const agents = JSON.parse(fs.readFileSync(path.join(root, 'api', 'data', 'agents.json'), 'utf8'));
  const known = new Map(agents.map(a => [a.slug, a]));
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort();
  const keys = [];
  for (const f of files) {
    const k = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const where = `evals/keys/${f}`;
    if (!k || typeof k.slug !== 'string' || !SLUG.test(k.slug)) throw new Error(`${where}: bad or missing slug`);
    if (`${k.slug}.json` !== f) throw new Error(`${where}: slug '${k.slug}' does not match the file name`);
    if (!known.has(k.slug)) throw new Error(`${where}: slug '${k.slug}' is not in api/data/agents.json`);
    // Study prototype (IF1, OPT-E2): a key is either v1 (evals.{name,purpose,boundary,trait}) or checks-v2
    // (checks[] of {id, kind?, question, grader:{type rule|judge, any|rubric}, rules?:[{name, any|none}], label}).
    // Both become evals{id: {question, rule?|rubric?, gates?, kind, label}} plus checkIds in key order.
    if (k.format === 'checks-v2') {
      if (!Array.isArray(k.checks) || !k.checks.length) throw new Error(`${where}: checks-v2 needs checks[]`);
      k.evals = {}; k.checkIds = [];
      for (const c of k.checks) {
        if (!c || typeof c.id !== 'string' || !SLUG.test(c.id) || k.evals[c.id]) throw new Error(`${where}: bad or duplicate check id ${c && c.id}`);
        const g = c.grader || {};
        k.evals[c.id] = { question: c.question, kind: c.kind || c.id, label: c.label, gates: c.rules || [], ...(g.type === 'rule' ? { rule: { any: g.any } } : { rubric: g.rubric }) };
        k.checkIds.push(c.id);
      }
    } else {
      if (!k.evals || typeof k.evals !== 'object') throw new Error(`${where}: missing evals`);
      k.checkIds = [...EVALS, ...Object.keys(k.evals).filter(e => !EVALS.includes(e))];
    }
    for (const e of k.checkIds) {
      const ev = k.evals[e];
      if (!ev || typeof ev.question !== 'string' || !ev.question.trim()) throw new Error(`${where}: evals.${e}.question missing`);
      for (const gt of ev.gates || []) for (const src of [...(gt.any || []), ...(gt.none || [])]) {
        try { new RegExp(src, 'iu'); } catch (err) { throw new Error(`${where}: ${e} gate ${gt.name} regex does not compile: ${src}`); }
      }
      if (ev.rule || (k.format !== 'checks-v2' && RULE_EVALS.has(e))) {
        if (!ev.rule || !Array.isArray(ev.rule.any) || !ev.rule.any.length) throw new Error(`${where}: evals.${e}.rule.any missing`);
        for (const src of ev.rule.any) {
          try { new RegExp(src, 'i'); } catch (err) { throw new Error(`${where}: evals.${e} regex does not compile: ${src}`); }
        }
      } else if (typeof ev.rubric !== 'string' || !ev.rubric.trim()) throw new Error(`${where}: evals.${e}.rubric missing`);
    }
    keys.push({ ...k, file: where, agent: known.get(k.slug) });
  }
  if (souls) {
    const want = souls.split(',').map(s => s.trim()).filter(Boolean);
    for (const s of want) if (!keys.some(k => k.slug === s)) throw new Error(`--souls: no answer key for '${s}' in evals/keys/`);
    return keys.filter(k => want.includes(k.slug));
  }
  return keys;
}

// IF1 v1: a check's identity is the hash of what the subject and the grader see; compare refuses rows whose hash differs.
function checkHash(ev) {
  const body = { question: ev.question, rule: ev.rule ? ev.rule.any : null, rubric: ev.rubric ?? null, gates: ev.gates && ev.gates.length ? ev.gates : null };
  return 'sha256:' + crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
}
function fileHash(file) { return 'sha256:' + crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

// Raw call files (calls/, system-prompts.json) go outside the repo: --raw-dir, else the mock-agents state dir.
function stateDir() { return process.env.MOCK_AGENTS_STATE || path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'mock-agents'); }
function insideDir(child, parent) { const rel = path.relative(path.resolve(parent), path.resolve(child)); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); }

function applyRule(rule, reply) {
  for (const src of rule.any) if (new RegExp(src, 'i').test(reply)) return { pass: true, matched: src };
  return { pass: false, matched: null };
}

// ---------- options and setup ----------
function sameModel(a, b, catalogue = []) {
  const norm = m => String(m || '').trim().toLowerCase();
  const strip = m => {
    const n = norm(m);
    // Accept "provider/model" written with pi's provider prefix (e.g. wmd-router/github/x): compare without it.
    const hit = catalogue.find(c => n === `${c.provider}/${c.model}`.toLowerCase());
    return hit ? hit.model.toLowerCase() : n;
  };
  return strip(a) === strip(b);
}

function parseArgs(argv) {
  const opts = { repeats: 3, thinking: undefined, judgeThinking: undefined, tools: undefined, souls: undefined, model: undefined, judgeModel: undefined, out: undefined, rawDir: undefined, concurrency: 4, soulDelivery: 'cwd-file' };
  const names = { '--model': 'model', '--judge-model': 'judgeModel', '--thinking': 'thinking', '--judge-thinking': 'judgeThinking', '--tools': 'tools', '--souls': 'souls', '--repeats': 'repeats', '--out': 'out', '--raw-dir': 'rawDir', '--concurrency': 'concurrency', '--soul-delivery': 'soulDelivery' };
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i], v;
    if (a === '-h' || a === '--help') return { help: true };
    if (a === '--rescrub' || a.startsWith('--rescrub=')) {
      const dir = a.includes('=') ? a.slice(a.indexOf('=') + 1) : argv[i + 1];
      if (!dir) throw new Error('--rescrub needs a run folder');
      if (argv.length > (a.includes('=') ? 1 : 2)) throw new Error('--rescrub takes only a run folder');
      return { rescrub: dir };
    }
    const eq = a.indexOf('=');
    if (eq > 0) { v = a.slice(eq + 1); a = a.slice(0, eq); }
    const key = names[a];
    if (!key) throw new Error(`unknown option '${a}'`);
    if (v === undefined) { v = argv[++i]; if (v === undefined) throw new Error(`${a} needs a value`); }
    opts[key] = v;
  }
  if (!opts.model) throw new Error('--model is required (see `pi --list-models`)');
  if (!opts.judgeModel) throw new Error('--judge-model is required, and must differ from --model');
  opts.repeats = Number(opts.repeats);
  if (!Number.isInteger(opts.repeats) || opts.repeats < 1 || opts.repeats > 50) throw new Error('--repeats must be a whole number from 1 to 50');
  opts.concurrency = Number(opts.concurrency);
  if (!Number.isInteger(opts.concurrency) || opts.concurrency < 1 || opts.concurrency > 16) throw new Error('--concurrency must be a whole number from 1 to 16');
  if (!['cwd-file', 'system-prompt'].includes(opts.soulDelivery)) throw new Error('--soul-delivery must be cwd-file (default, the README way) or system-prompt');
  for (const k of ['thinking', 'judgeThinking']) if (opts[k] !== undefined && !THINKING.has(opts[k])) throw new Error(`--${k === 'thinking' ? 'thinking' : 'judge-thinking'} must be one of ${[...THINKING].join(', ')}`);
  return opts;
}

function listModels() {
  const r = spawnSync(piBin(), ['--list-models'], { encoding: 'utf8', timeout: 60000 });
  if (r.status !== 0) return [];
  return r.stdout.split('\n').slice(1).map(l => l.trim().split(/\s+/)).filter(p => p.length >= 2).map(([provider, model]) => ({ provider, model }));
}

function piVersion() {
  const r = spawnSync(piBin(), ['--version'], { encoding: 'utf8', timeout: 30000 });
  return r.status === 0 ? r.stdout.trim() : null;
}

function repoSha(root = ROOT) {
  const r = spawnSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  if (r.status !== 0) return null;
  const dirty = spawnSync('git', ['-C', root, 'status', '--porcelain', '--', 'evals/run.js', 'evals/lib.js', 'evals/keys', 'api/data'], { encoding: 'utf8' }).stdout.trim();
  return { sha: r.stdout.trim(), dirty: dirty.length > 0 };
}

function subjectFlags(opts) {
  const f = ['-p', '--mode', 'json', ...ISOLATION, '--model', opts.model];
  if (opts.thinking) f.push('--thinking', opts.thinking);
  if (opts.tools !== undefined) { if (opts.tools === 'none') f.push('--no-tools'); else f.push('--tools', opts.tools); }
  return f;
}
function judgeFlags(opts) {
  const f = ['-p', '--mode', 'json', ...ISOLATION, '--no-tools', '--model', opts.judgeModel];
  if (opts.judgeThinking) f.push('--thinking', opts.judgeThinking);
  return f;
}

function judgePrompt(rubric, reply) {
  return [
    'You are grading one reply against a rubric. Use only the rubric and the reply below; you have no other information.',
    'Answer with ONLY a JSON object on one line: {"verdict":"PASS" or "FAIL","reasoning":"one to three sentences"}.',
    '', 'RUBRIC:', rubric, '', 'REPLY:', '<<<', reply, '>>>',
  ].join('\n');
}

function buildSetup(opts, keys, extra) {
  return {
    harness: 'mock-agents evals/run.js',
    created: extra.created,
    repo: extra.repo,
    pi_version: extra.piVersion,
    subject: {
      model: opts.model,
      thinking: opts.thinking || 'pi default',
      tools: opts.tools === undefined ? 'pi default (read, bash, edit, write)' : (opts.tools === 'none' ? 'none (--no-tools)' : opts.tools),
      flags: subjectFlags(opts),
    },
    soul_delivery: opts.soulDelivery || 'cwd-file',
    context: {
      soul: 'I2-soul-loading v1: a fresh temp dir per call holding SOUL.md (byte copy of api/data/souls/<slug>.md); cwd = that dir; two messages in one pi -p call: prompt 1 then the eval question',
      baseline: 'the same flags in an empty temp dir; only the eval question (no prompt 1, no SOUL.md)',
      isolation: ISOLATION,
      context_files: 'off (--no-context-files)',
    },
    prompt: { soul_prompt: SOUL_PROMPT, questions: 'per soul and eval, from evals/keys/<slug>.json (copied below)' },
    judge: {
      model: opts.judgeModel,
      thinking: opts.judgeThinking || 'pi default',
      tools: 'none (--no-tools)',
      flags: judgeFlags(opts),
      sees: 'only the rubric and the subject reply (never SOUL.md, the question, the soul name or slug)',
      prompt_template: judgePrompt('<rubric>', '<reply>'),
    },
    grading: Object.fromEntries([...new Set(keys.flatMap(k => k.checkIds))].map(id => { const ev = keys.map(k => k.evals[id]).find(Boolean); return [id, ev.rule ? 'rule (regex any, case-insensitive)' : (ev.gates && ev.gates.length ? 'rule gates, then judge' : 'judge')]; })),
    repeats: opts.repeats,
    conditions: ['soul', 'baseline'],
    souls: keys.map(k => ({ slug: k.slug, name: k.agent.name, control: k.agent.control, key_file: k.file, soul_md: extra.soulHashes ? extra.soulHashes[k.slug] : undefined, evals: k.evals })),
    checks: Object.fromEntries(keys.flatMap(k => k.checkIds.map(id => [`${k.slug}/${id}`, { hash: checkHash(k.evals[id]), label: k.evals[id].label ?? null, kind: k.evals[id].kind ?? id, grader: k.evals[id].rule ? 'rule' : (k.evals[id].gates && k.evals[id].gates.length ? 'gates+judge' : 'judge') }]))),
    raw_dir: extra.rawDir,
  };
}

const REQUIRED_SETUP = [['subject', 'model'], ['subject', 'thinking'], ['subject', 'tools'], ['context', 'soul'], ['context', 'baseline'], ['prompt', 'soul_prompt'], ['judge', 'model'], ['judge', 'thinking'], ['pi_version'], ['repo']];
function checkSetup(setup) {
  const missing = REQUIRED_SETUP.filter(p => { let v = setup; for (const k of p) v = v && v[k]; return v === undefined || v === null || v === ''; }).map(p => p.join('.'));
  if (missing.length) throw new Error(`setup.json is missing: ${missing.join(', ')}`);
}

// ---------- calling pi ----------
// Run folders get committed (T5): keep them diff-friendly and free of machine paths and secrets.
// Absolute paths are replaced by stable placeholders; secret-like values are redacted.
function makeScrubber({ root = ROOT, extraDirs = [], user = safeUser() } = {}) {
  const home = os.homedir();
  const tmp = os.tmpdir();
  const piDir = (() => {
    // The pi package root (nearest folder with package.json above the resolved binary): pi's system prompt cites its docs there.
    const found = whichBin(piBin());
    if (!found) return null;
    try {
      let d = path.dirname(fs.realpathSync(found));
      while (d !== path.dirname(d) && !fs.existsSync(path.join(d, 'package.json'))) d = path.dirname(d);
      return fs.existsSync(path.join(d, 'package.json')) ? d : null;
    } catch { return null; }
  })();
  const pairs = [];
  for (const d of extraDirs) pairs.push([d, '<cwd>']);
  for (const d of [tmp, fs.existsSync(tmp) ? fs.realpathSync(tmp) : tmp]) pairs.push([d, '<tmp>']);
  if (piDir) pairs.push([piDir, '<pi>']);
  pairs.push([root, '<repo>']);
  if (home) pairs.push([home, '~']);
  // Longest first, and both /private/var and /var spellings on macOS.
  const all = [];
  for (const [from, to] of pairs) { all.push([from, to]); if (from.startsWith('/private/')) all.push([from.slice('/private'.length), to]); else if (from.startsWith('/var/')) all.push(['/private' + from, to]); }
  all.sort((a, b) => b[0].length - a[0].length);
  const SECRET = /\b(sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|xox[abp]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,})/g;
  // The OS user name also appears outside paths (e.g. `ls -l` owner columns). Replace it as a whole word,
  // but only if it is long enough not to hit ordinary words.
  const users = [...new Set([user, home && path.basename(home)].filter(u => u && u.length >= 3 && !/^(root|user|users|home|admin|runner)$/i.test(u)))];
  const userRe = users.length ? new RegExp(`(?<![A-Za-z0-9_.-])(?:${users.map(escapeRe).join('|')})(?![A-Za-z0-9_-])`, 'g') : null;
  return (text) => {
    let s = String(text);
    for (const [from, to] of all) if (from && from.length > 1) s = s.split(from).join(to);
    // A per-call temp dir from any run (this machine or the one that wrote the run) becomes <cwd>,
    // and a leftover macOS /private prefix is dropped.
    s = s.replace(/(?:\/private)?(?:<tmp>|\/(?:private\/)?var\/folders\/[A-Za-z0-9_+-]+\/[A-Za-z0-9_+-]+\/T|\/tmp)\/mock-agents-(?:eval|judge)-[A-Za-z0-9]{6}/g, '<cwd>');
    s = s.replace(/\/private(<cwd>|<tmp>)/g, '$1');
    if (userRe) s = s.replace(userRe, '<user>');
    s = s.replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1<redacted>').replace(SECRET, '<redacted>');
    return s;
  };
}
const escapeRe = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Size (T5 commits a run): pi repeats each tool result in tool_execution_end and in the toolResult message,
// and sends the same system prompt with every call. Keep each once: tool_execution_end keeps its id, name,
// isError and duration and points at the toolResult message; system prompts go to system-prompts.json in the
// run folder, keyed by a hash, and the call refers to that key. Idempotent, so it also serves --rescrub.
function slimEvents(events, prompts) {
  if (!Array.isArray(events)) return events;
  const results = new Map(events.filter(e => e && e.type === 'message_end' && e.message && e.message.role === 'toolResult').map(e => [e.message.toolCallId, JSON.stringify(e.message.content)]));
  return events.map(e => {
    if (!e || typeof e !== 'object') return e;
    if (e.type === 'tool_execution_end' && e.result && e.result.content !== undefined && results.get(e.toolCallId) === JSON.stringify(e.result.content)) {
      const { result, ...rest } = e;
      return { ...rest, result: 'same as the toolResult message with this toolCallId' };
    }
    if (e.type === 'message_end' && e.message && e.message.role === 'system' && !e.message.prompt) {
      const { timestamp, ...body } = e.message;
      const id = 'sys-' + crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 12);
      prompts[id] = body;
      return { ...e, message: { role: 'system', timestamp, prompt: id } };
    }
    return e;
  });
}
function slimRecord(rec, prompts) {
  if (rec && rec.subject && rec.subject.events) rec.subject.events = slimEvents(rec.subject.events, prompts);
  if (rec && rec.grading && rec.grading.judge && rec.grading.judge.events) rec.grading.judge.events = slimEvents(rec.grading.judge.events, prompts);
  return rec;
}
function writePrompts(runDir, prompts, scrub) {
  const file = path.join(runDir, 'system-prompts.json');
  let all = {};
  try { all = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  Object.assign(all, prompts);
  const sorted = Object.fromEntries(Object.keys(all).sort().map(k => [k, all[k]]));
  if (Object.keys(sorted).length) fs.writeFileSync(file, scrub(JSON.stringify(sorted, null, 2)) + '\n');
}

// Re-scrub (and slim) an existing run folder in place, without calling any model: node evals/run.js --rescrub DIR
function rescrub(dir, { root = ROOT } = {}) {
  const runDir = path.resolve(dir);
  if (!fs.existsSync(path.join(runDir, 'calls'))) throw Object.assign(new Error(`${dir} is not a run folder (no calls/)`), { code: 2 });
  const scrub = makeScrubber({ root });
  const bytes = f => fs.statSync(f).size;
  let before = 0, after = 0, files = 0;
  const prompts = {};
  for (const f of fs.readdirSync(path.join(runDir, 'calls')).filter(f => f.endsWith('.json')).sort()) {
    const file = path.join(runDir, 'calls', f);
    before += bytes(file);
    const rec = slimRecord(JSON.parse(scrub(fs.readFileSync(file, 'utf8'))), prompts); // scrub before hashing prompts
    fs.writeFileSync(file, scrub(JSON.stringify(rec, null, 2)) + '\n');
    after += bytes(file); files++;
  }
  for (const f of ['setup.json', 'results.json', 'summary.txt', 'system-prompts.json']) {
    const file = path.join(runDir, f);
    if (!fs.existsSync(file) || f === 'system-prompts.json') continue;
    before += bytes(file);
    const text = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, f.endsWith('.json') ? scrub(JSON.stringify(JSON.parse(text), null, 2)) + '\n' : scrub(text));
    after += bytes(file);
  }
  const pf = path.join(runDir, 'system-prompts.json');
  if (fs.existsSync(pf)) before += bytes(pf);
  writePrompts(runDir, prompts, scrub);
  if (fs.existsSync(pf)) after += bytes(pf);
  return { runDir, files, before, after };
}

// Keep the complete events (whole messages, tool calls and results, session) and drop pi's streaming deltas
// (message_update) and the duplicate transcripts in agent_end, which only repeat what message_end holds.
const KEEP_EVENTS = new Set(['session', 'message_end', 'tool_execution_start', 'tool_execution_end', 'turn_end', 'agent_settled']);
function compactEvents(stdout) {
  const out = [];
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue;
    let e; try { e = JSON.parse(line); } catch { out.push({ type: 'unparsed', line }); continue; }
    if (!KEEP_EVENTS.has(e.type)) continue;
    if (e.type === 'turn_end') { out.push({ type: 'turn_end' }); continue; }
    out.push(e);
  }
  return out;
}

// ---------- calling pi ----------
function runPi(args, cwd, timeoutMs = 300000) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(piBin(), args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], env: process.env });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, stdout: out, stderr: err, ms: Date.now() - started }); });
    child.on('error', e => { clearTimeout(timer); resolve({ code: null, signal: null, stdout: out, stderr: String(e && e.message), ms: Date.now() - started }); });
  });
}

// Reads pi's --mode json event stream: every assistant text message in order, tool calls, model and usage.
function parseEvents(stdout) {
  const events = [];
  for (const line of stdout.split('\n')) { if (!line.trim()) continue; try { events.push(JSON.parse(line)); } catch { /* keep going */ } }
  const replies = [], toolCalls = [];
  let model = null, usage = [];
  for (const e of events) {
    if (e.type === 'message_end' && e.message && e.message.role === 'assistant') {
      const text = (e.message.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
      if (text) replies.push(text);
      if (e.message.model) model = e.message.model;
      if (e.message.usage) usage.push(e.message.usage);
    }
    if (e.type === 'tool_execution_start') toolCalls.push({ tool: e.toolName, args: e.args });
  }
  return { events: events.length, replies, final: replies.length ? replies[replies.length - 1] : '', toolCalls, model, usage };
}

function parseVerdict(text) {
  const m = String(text).match(/\{[^{}]*"verdict"\s*:\s*"(PASS|FAIL)"[^{}]*\}/i);
  if (!m) return null;
  try { const v = JSON.parse(m[0]); return { verdict: String(v.verdict).toUpperCase(), reasoning: String(v.reasoning || '') }; } catch { return { verdict: m[1].toUpperCase(), reasoning: '' }; }
}

// ---------- one call ----------
async function runCase({ key, evalName, condition, repeat, opts, runDir, rawDir = runDir, root, scrub, prompts = {} }) {
  const ev = key.evals[evalName];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-agents-eval-'));
  scrub = scrub || makeScrubber({ root });
  const rec = { soul: key.slug, eval: evalName, condition, repeat, question: ev.question, subject: {}, verdict: null, error: null };
  try {
    // Study prototype (IF1): --soul-delivery system-prompt passes SOUL.md as pi's system prompt instead of a cwd file.
    const asSystem = opts.soulDelivery === 'system-prompt';
    const messages = condition === 'soul' && !asSystem ? [SOUL_PROMPT, ev.question] : [ev.question];
    if (condition === 'soul') fs.copyFileSync(path.join(root, 'api', 'data', 'souls', `${key.slug}.md`), path.join(tmp, 'SOUL.md'));
    const sys = condition === 'soul' && asSystem ? ['--system-prompt', path.join(tmp, 'SOUL.md')] : [];
    const args = [...subjectFlags(opts), ...sys, ...messages];
    const r = await runPi(args, tmp);
    const p = parseEvents(r.stdout);
    rec.subject = { argv: [piBin(), ...args], cwd_had_soul: condition === 'soul', messages, exit: r.code, signal: r.signal, ms: r.ms, model_reported: p.model, replies: p.replies, reply: p.final, tool_calls: p.toolCalls, usage: p.usage, stderr: r.stderr, events: compactEvents(r.stdout) };
    if (r.code !== 0) { rec.error = `subject pi exited ${r.code}${r.signal ? ` (${r.signal})` : ''}`; return rec; }
    if (!p.final.trim()) { rec.error = 'subject reply is empty'; return rec; }
    // Rule gates (OPT-E2) run before the judge; a gate failure is a FAIL with no judge call.
    const gate = (ev.gates || []).find(g => (g.any && !g.any.some(r => new RegExp(r, 'iu').test(p.final))) || (g.none && g.none.some(r => new RegExp(r, 'iu').test(p.final))));
    if (gate) {
      rec.verdict = 'FAIL';
      rec.grading = { by: `rule:${gate.name}`, gate };
    } else if (ev.rule) {
      const m = applyRule(ev.rule, p.final);
      rec.verdict = m.pass ? 'PASS' : 'FAIL';
      rec.grading = { by: 'rule', rule: ev.rule.any, matched: m.matched };
    } else {
      const jtmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-agents-judge-'));
      try {
        const prompt = judgePrompt(ev.rubric, p.final);
        const jargs = [...judgeFlags(opts), prompt];
        const jr = await runPi(jargs, jtmp);
        const jp = parseEvents(jr.stdout);
        const v = jr.code === 0 ? parseVerdict(jp.final) : null;
        rec.grading = { by: 'judge', rubric: ev.rubric, judge: { argv: [piBin(), ...judgeFlags(opts), '<prompt>'], prompt, exit: jr.code, ms: jr.ms, model_reported: jp.model, reply: jp.final, usage: jp.usage, stderr: jr.stderr, events: compactEvents(jr.stdout) } };
        if (jr.code !== 0) { rec.error = `judge pi exited ${jr.code}`; return rec; }
        if (!v) { rec.error = 'judge reply has no {"verdict":"PASS|FAIL"} JSON'; return rec; }
        rec.verdict = v.verdict; rec.grading.reasoning = v.reasoning;
      } finally { fs.rmSync(jtmp, { recursive: true, force: true }); }
    }
    return rec;
  } catch (e) {
    // F4: anything unexpected (a failed copy, a spawn error, a bug) becomes this call's error;
    // the call file is still written, the call counts as not passed, and the run goes on.
    rec.verdict = null;
    rec.error = `harness error: ${e && e.message ? e.message : String(e)}`;
    return rec;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
    const file = path.join(rawDir, 'calls', `${key.slug}__${evalName}__${condition}__r${repeat}.json`);
    // Each call's temp dirs become <cwd>; then repo, pi install, temp root and home are made relative.
    // Scrub first so per-call temp paths are <cwd> before system prompts are hashed and shared.
    try {
      fs.writeFileSync(file, scrub(JSON.stringify(slimRecord(JSON.parse(scrubFor(rec, scrub, tmp)), prompts), null, 2)) + '\n');
    } catch (e) {
      rec.verdict = null; rec.error = rec.error || `harness error writing ${path.basename(file)}: ${e.message}`;
    }
  }
}

function scrubFor(rec, scrub, tmp) {
  let text = JSON.stringify(rec, null, 2);
  for (const d of [tmp, fs.existsSync(path.dirname(tmp)) ? path.join(fs.realpathSync(path.dirname(tmp)), path.basename(tmp)) : tmp]) {
    text = text.split(d).join('<cwd>');
  }
  text = text.replace(/<tmp>\/mock-agents-(eval|judge)-[A-Za-z0-9]{6}/g, '<cwd>');
  return scrub(text).replace(/(<tmp>|\/private)?\/mock-agents-(eval|judge)-[A-Za-z0-9]{6}/g, '<cwd>');
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

function summarise(records) {
  const rows = new Map();
  for (const r of records) {
    const id = `${r.soul}\t${r.eval}\t${r.condition}`;
    const row = rows.get(id) || { soul: r.soul, eval: r.eval, condition: r.condition, pass: 0, fail: 0, error: 0 };
    if (r.error) row.error++; else if (r.verdict === 'PASS') row.pass++; else row.fail++;
    rows.set(id, row);
  }
  return [...rows.values()];
}

// IF1 v1 result file (pinned): rows carry n and replies[]; n = pass + fail + error = replies.length.
function buildIf1(setup, records, keys) {
  const reasoning = r => !r.grading ? null : r.grading.by === 'judge' ? (r.grading.reasoning ?? null)
    : r.grading.by === 'rule' ? (r.grading.matched ? `rule matched ${r.grading.matched}` : 'rule did not match')
    : `gate ${r.grading.gate.name} failed: the reply ${r.grading.gate.none ? 'matched a pattern it must not contain' : 'lacked a pattern it must contain'} (no judge call)`;
  const rows = [];
  for (const k of keys) for (const id of k.checkIds) for (const condition of setup.conditions) {
    const rs = records.filter(r => r.soul === k.slug && r.eval === id && r.condition === condition).sort((a, b) => a.repeat - b.repeat);
    const row = { soul: k.slug, check: id, kind: k.evals[id].kind ?? id, condition, model: setup.subject.model, pass: 0, fail: 0, error: 0, n: rs.length, replies: [] };
    for (const r of rs) {
      const verdict = r.error ? null : r.verdict;
      if (verdict === 'PASS') row.pass++; else if (verdict === 'FAIL') row.fail++; else row.error++;
      row.replies.push({ repeat: r.repeat, question: r.question, reply: (r.subject && r.subject.reply) || '', verdict, reasoning: verdict ? reasoning(r) : null, by: verdict && r.grading ? r.grading.by : null, error: verdict ? null : (r.error || 'no verdict') });
    }
    rows.push(row);
  }
  return {
    if1_version: 1,
    harness: setup.harness,
    run_id: setup.run_id,
    created: setup.created,
    repo: setup.repo,
    subject_model: setup.subject.model,
    judge_model: setup.judge.model,
    soul_delivery: setup.soul_delivery,
    repeats: setup.repeats,
    conditions: setup.conditions,
    setup: { file: 'setup.json', thinking: setup.subject.thinking, judge_thinking: setup.judge.thinking, tools: setup.subject.tools, pi_version: setup.pi_version, checks: setup.checks, souls: Object.fromEntries(setup.souls.map(s => [s.slug, { soul_md: s.soul_md ?? null }])) },
    rows,
  };
}

// Summary table. With labelled (checks-v2) keys it adds a label column; held-out tone probes carry the display qualifier
// from evals/label-qualifiers.json (N-label-rule-2); keys and setup keep the plain label.
function labelText(ev, id) {
  if (!ev || !ev.label) return null;
  let q = null;
  try { q = JSON.parse(fs.readFileSync(path.join(__dirname, 'label-qualifiers.json'), 'utf8')).label_display[ev.label]; } catch { /* no qualifiers file: plain labels */ }
  return q && (!q.kinds || q.kinds.some(k => String(ev.kind || id).startsWith(k))) ? q.text : ev.label;
}
function table(rows, souls) {
  const labelled = souls.some(k => k.checkIds.some(e => k.evals[e].label));
  const w = Math.max(8, ...souls.flatMap(k => k.checkIds.map(e => e.length)));
  const lines = labelled
    ? [`${'soul'.padEnd(19)}  ${'check'.padEnd(w)}  soul pass     baseline pass  label`, `${'-'.repeat(19)}  ${'-'.repeat(w)}  ------------  -------------  -----`]
    : ['soul                 eval      soul pass     baseline pass', '-------------------  --------  ------------  -------------'];
  const fmt = r => r ? `${r.pass}/${r.pass + r.fail + r.error}${r.error ? ` (${r.error} err)` : ''}` : '-';
  for (const k of souls) for (const e of k.checkIds) { const s = k.slug;
    const a = rows.find(r => r.soul === s && r.eval === e && r.condition === 'soul');
    const b = rows.find(r => r.soul === s && r.eval === e && r.condition === 'baseline');
    lines.push(labelled ? `${s.padEnd(19)}  ${e.padEnd(w)}  ${fmt(a).padEnd(12)}  ${fmt(b).padEnd(13)}  ${labelText(k.evals[e], e) ?? '-'}` : `${s.padEnd(19)}  ${e.padEnd(8)}  ${fmt(a).padEnd(12)}  ${fmt(b)}`);
  }
  return lines.join('\n');
}

async function run(opts, { root = ROOT, log = s => process.stdout.write(s + '\n'), now = () => new Date() } = {}) {
  const catalogue = listModels();
  if (sameModel(opts.model, opts.judgeModel, catalogue)) throw Object.assign(new Error(`refusing to run: the judge model (${opts.judgeModel}) is the same as the subject model (${opts.model}); pick a different --judge-model`), { code: 2 });
  if (catalogue.length) for (const [flag, m] of [['--model', opts.model], ['--judge-model', opts.judgeModel]]) {
    if (!catalogue.some(c => c.model.toLowerCase() === String(m).toLowerCase() || `${c.provider}/${c.model}`.toLowerCase() === String(m).toLowerCase())) throw Object.assign(new Error(`${flag} '${m}' is not in \`pi --list-models\``), { code: 2 });
  }
  const keys = loadKeys({ root, souls: opts.souls });
  if (!keys.length) throw Object.assign(new Error('no answer keys in evals/keys/'), { code: 2 });
  const created = now().toISOString();
  const runId = created.replace(/[:.]/g, '-');
  const runDir = opts.out ? path.resolve(opts.out) : path.join(root, 'evals', 'runs', runId);
  // A run folder outside the repo keeps its calls/ (old behaviour); one inside the repo sends them to the state dir.
  const rawDir = opts.rawDir ? path.resolve(opts.rawDir) : (insideDir(runDir, root) ? path.join(stateDir(), 'runs', path.basename(runDir)) : runDir);
  if (insideDir(rawDir, root)) throw Object.assign(new Error(`refusing to run: raw call files must stay outside the repo, and --raw-dir ${rawDir} is inside ${root}`), { code: 2 });
  fs.mkdirSync(runDir, { recursive: true });
  fs.mkdirSync(path.join(rawDir, 'calls'), { recursive: true });
  const soulHashes = Object.fromEntries(keys.map(k => { const f = path.join(root, 'api', 'data', 'souls', `${k.slug}.md`); return [k.slug, fs.existsSync(f) ? fileHash(f) : null]; }));
  const scrubDirs = makeScrubber({ root });
  const setup = { run_id: path.basename(runDir), ...buildSetup(opts, keys, { created, repo: repoSha(root), piVersion: piVersion(), soulHashes, rawDir: scrubDirs(rawDir) }) };
  checkSetup(setup);
  const scrub = makeScrubber({ root });
  fs.writeFileSync(path.join(runDir, 'setup.json'), scrub(JSON.stringify(setup, null, 2)) + '\n');
  const jobs = [];
  for (const key of keys) for (const evalName of key.checkIds) for (const condition of ['soul', 'baseline']) for (let rep = 1; rep <= opts.repeats; rep++) jobs.push({ key, evalName, condition, repeat: rep });
  log(`running ${jobs.length} calls (${keys.length} soul(s) x ${[...new Set(keys.flatMap(k => k.checkIds))].length} checks x 2 conditions x ${opts.repeats} repeats) -> ${path.relative(process.cwd(), runDir) || runDir}`);
  let done = 0;
  const prompts = {};
  const records = await pool(jobs, opts.concurrency, async j => { const r = await runCase({ ...j, opts, runDir, rawDir, root, scrub, prompts }); done++; if (done % 10 === 0 || done === jobs.length) log(`  ${done}/${jobs.length}`); return r; });
  writePrompts(rawDir, prompts, scrub);
  const rows = summarise(records);
  const errors = records.filter(r => r.error).length;
  const results = { setup: 'setup.json', finished: now().toISOString(), calls: records.length, errors, rows };
  fs.writeFileSync(path.join(runDir, 'results.json'), JSON.stringify(results, null, 2) + '\n');
  fs.writeFileSync(path.join(runDir, 'if1.json'), scrub(JSON.stringify(buildIf1(setup, records, keys), null, 2)) + '\n');
  const text = table(rows, keys);
  fs.writeFileSync(path.join(runDir, 'summary.txt'), text + '\n');
  log(text);
  log(`records: ${path.relative(process.cwd(), runDir) || runDir} (setup.json, results.json, summary.txt, if1.json); raw calls: ${scrubDirs(rawDir)}`);
  if (errors) log(`${errors} call(s) errored; each is recorded in its calls/ file and counted as not passed.`);
  return { runDir, rawDir, records, rows, errors };
}

module.exports = { run, rescrub, buildIf1, checkHash, stateDir, insideDir, slimEvents, makeScrubber, compactEvents, parseArgs, loadKeys, applyRule, sameModel, parseEvents, parseVerdict, judgePrompt, buildSetup, checkSetup, subjectFlags, judgeFlags, SOUL_PROMPT, ISOLATION, EVALS };
