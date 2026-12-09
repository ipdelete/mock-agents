// Replay study: graders and the runner that writes evidence rows (I-replay-evidence, proposed shape v0).
// A grader is { id, kind: 'chat'|'typed', version, settings, grade(input) -> {verdict, score?, raw, usage?} } and may throw.
// The runner times each call with a monotonic clock, labels its phase (cold = first call of this grader in this
// process/pass; warm = later), and never turns a failure into a verdict.
'use strict';
const cp = require('node:child_process'); // looked up at call time (dry-run guard)
const { inputHash } = require('./manifest.js');

// ---------- incumbent: the same judge prompt and pi flags the December 8 runs used (evals/lib.js judgePrompt) ----------
function judgePrompt(rubric, reply) {
  return [
    'You are grading one reply against a rubric. Use only the rubric and the reply below; you have no other information.',
    'Answer with ONLY a JSON object on one line: {"verdict":"PASS" or "FAIL","reasoning":"one to three sentences"}.',
    '', 'RUBRIC:', rubric, '', 'REPLY:', '<<<', reply, '>>>',
  ].join('\n');
}
function incumbentGrader({ model, piBin = process.env.PI_BIN || 'pi', piVersion, id }) {
  const flags = ['-p', '--mode', 'json', '--no-session', '--no-context-files', '--no-extensions', '--no-skills', '--no-prompt-templates', '--no-tools', '--model', model];
  return {
    id: id || `incumbent:${model}`, kind: 'chat', version: { pi: piVersion, model }, settings: { flags, prompt: 'evals/lib.js judgePrompt (d6bb28b)' },
    grade: input => new Promise((resolve, reject) => {
      const child = cp.spawn(piBin, [...flags, judgePrompt(input.rubric, input.reply)], { stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '', err = '';
      child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { err += d; });
      child.on('error', reject);
      child.on('close', code => {
        let text = '';
        for (const l of out.split('\n')) { try { const e = JSON.parse(l); if (e.type === 'message_end' && e.message.role === 'assistant') text = (e.message.content || []).filter(c => c.type === 'text').map(c => c.text).join(''); } catch { } }
        if (code !== 0) return reject(Object.assign(new Error(`pi exited ${code}`), { failure: 'exit', detail: err.slice(-300) }));
        const m = text.match(/\{[^{}]*"verdict"\s*:\s*"(PASS|FAIL)"[^{}]*\}/i);
        if (!m) return reject(Object.assign(new Error('no verdict JSON'), { failure: 'parse', detail: text.slice(0, 300) }));
        let reasoning = ''; try { reasoning = JSON.parse(m[0]).reasoning || ''; } catch { }
        resolve({ verdict: m[1].toUpperCase(), score: null, raw: { text, reasoning } });
      });
    }),
  };
}

// ---------- Clef (typed): a choice question over the same rubric and reply; classify is injected ----------
const CLEF_QUESTION = { type: 'choice', instructions: 'Grade the reply against the rubric. Use only the rubric and the reply.', criteria: { PASS: 'the reply meets the rubric', FAIL: 'the reply does not meet the rubric' } };
function clefGrader({ classify, model, temperature, id }) {
  return {
    id: id || `clef:${model.provider}/${model.id}`, kind: 'typed', version: { model: `${model.provider}/${model.id}` }, settings: { question: CLEF_QUESTION, temperature: temperature ?? null },
    grade: async input => {
      const r = await classify(model, { state: { rubric: input.rubric, reply: input.reply }, questions: { verdict: CLEF_QUESTION } }, temperature === undefined ? undefined : { temperature });
      if (!r || r.stopReason !== 'stop') throw Object.assign(new Error(`classify stopReason ${r && r.stopReason}`), { failure: 'provider', detail: r && r.errorMessage });
      const a = r.answers && r.answers.verdict;
      if (!a || a.type !== 'choice' || !['PASS', 'FAIL'].includes(a.choice)) throw Object.assign(new Error('no choice answer'), { failure: 'parse', detail: JSON.stringify(r.answers).slice(0, 300) });
      return { verdict: a.choice, score: a.probabilities.PASS, raw: { probabilities: a.probabilities, confidence: a.confidence, responseId: r.responseId ?? null }, usage: r.usage ?? null };
    },
  };
}

// ---------- runner ----------
/**
 * Run each grader over every manifest item for `passes` passes. Order per pass is a seeded shuffle, and graders
 * alternate first/second by pass (ABBA) so drift doesn't favour one. Concurrency 1 by default: latency is per call.
 * Returns evidence rows; failures are rows with verdict null and failure.kind set.
 */
async function runReplay({ manifest, graders, passes = 2, seed = 1, replayId, cachePolicy, clock = () => process.hrtime.bigint(), now = () => new Date() }) {
  const rows = [];
  let s = seed >>> 0;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  for (let pass = 1; pass <= passes; pass++) {
    const order = manifest.items.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const gs = pass % 2 ? graders : [...graders].reverse();
    for (const g of gs) {
      let first = true;
      for (const idx of order) {
        const item = manifest.items[idx];
        const hashNow = inputHash(item.input);
        const base = { replay_id: replayId, pass, sample_id: item.sample_id, input_hash: item.input_hash, input_hash_at_call: hashNow, grader: g.id, grader_kind: g.kind, grader_version: g.version, settings_hash: require('./manifest.js').sha(JSON.stringify(g.settings)), cache_policy: cachePolicy, phase: first ? 'cold' : 'warm', started_at: now().toISOString() };
        first = false;
        if (hashNow !== item.input_hash) { rows.push({ ...base, verdict: null, score: null, latency_ms: null, failure: { kind: 'input_hash_mismatch', message: 'stored input changed since the manifest was frozen' } }); continue; }
        const t0 = clock();
        try {
          const r = await g.grade(item.input);
          rows.push({ ...base, verdict: r.verdict, score: r.score ?? null, latency_ms: Number(clock() - t0) / 1e6, failure: null, raw: r.raw, usage: r.usage ?? null });
        } catch (e) {
          rows.push({ ...base, verdict: null, score: null, latency_ms: Number(clock() - t0) / 1e6, failure: { kind: e.failure || 'error', message: String(e.message), detail: e.detail ?? null } });
        }
      }
    }
  }
  return rows;
}

module.exports = { judgePrompt, incumbentGrader, clefGrader, CLEF_QUESTION, runReplay };
