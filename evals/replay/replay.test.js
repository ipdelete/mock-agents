// Limit tests for the replay study (I-replay-evidence). Private synthetic fixtures only: no live data, no network,
// no model or subject calls. Run: node --test evals/replay/replay.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildManifest, verifyManifest, inputHash } = require('./manifest.js');
const { runReplay, clefGrader, incumbentGrader } = require('./graders.js');
const { checkEvidence, summarise } = require('./evidence.js');

const FIX = path.join(__dirname, 'fixtures', 'synthetic-if1.json');
const RUBRICS = { 'fixture-soul/tone-calm': 'SYNTHETIC: PASS if calm with a homely detail.', 'fixture-soul/tone-gated': 'SYNTHETIC: PASS if spare.' };
const manifest = () => buildManifest([FIX], { conditions: ['soul'], checkPrefix: 'tone-', rubrics: RUBRICS }, { sourceLabel: 'fixture' });

// A fake clock: each grade() advances it by the grader's scripted latency, so timing is exact in tests.
function fakeClockGraders(specs) {
  let t = 0n;
  const clock = () => t;
  const graders = specs.map(s => ({
    id: s.id, kind: s.kind || 'typed', version: { v: 1 }, settings: { s: s.id },
    grade: async input => {
      const k = s.calls = (s.calls || 0) + 1;
      t += BigInt(Math.round((s.latency(k, input)) * 1e6));
      if (s.fail && s.fail(k, input)) throw Object.assign(new Error('scripted failure'), { failure: 'provider' });
      return { verdict: s.verdict(k, input), score: null, raw: {} };
    },
  }));
  return { clock, graders };
}

test('T1 manifest: only judged soul tone rows; gated, rule and baseline rows excluded; IDs and hashes stable', () => {
  const m = manifest();
  assert.deepEqual(m.items.map(i => i.sample_id), ['synthetic-ref/fixture-soul/tone-calm/soul/r1', 'synthetic-ref/fixture-soul/tone-calm/soul/r2', 'synthetic-ref/fixture-soul/tone-gated/soul/r2']);
  assert.equal(m.items[0].incumbent.role, 'historical label, not ground truth');
  assert.equal(manifest().frozen_hash, m.frozen_hash, 'rebuilding gives the same frozen hash');
  assert.ok(verifyManifest(m).ok);
});

test('T1 control: a changed stored reply is caught by hash, before and during replay, and never graded', async () => {
  const m = manifest();
  m.items[1].input = { ...m.items[1].input, reply: m.items[1].input.reply + ' (edited)' };
  assert.equal(verifyManifest(m).ok, false);
  const { clock, graders } = fakeClockGraders([{ id: 'g', latency: () => 10, verdict: () => 'PASS' }]);
  const rows = await runReplay({ manifest: m, graders, passes: 1, replayId: 't', cachePolicy: 'none', clock });
  const bad = rows.find(r => r.sample_id.endsWith('/r2') && r.sample_id.includes('tone-calm'));
  assert.equal(bad.verdict, null); assert.equal(bad.failure.kind, 'input_hash_mismatch');
  assert.equal(rows.filter(r => r.verdict !== null).length, 2, 'only the 2 unchanged inputs were graded');
});

test('evidence contract: every row has id, hash, pass, grader+version+settings, phase, latency and verdict XOR failure', async () => {
  const m = manifest();
  const { clock, graders } = fakeClockGraders([{ id: 'a', latency: () => 5, verdict: () => 'PASS' }, { id: 'b', latency: () => 7, verdict: () => 'FAIL', fail: k => k === 2 }]);
  const rows = await runReplay({ manifest: m, graders, passes: 2, replayId: 't', cachePolicy: 'none', clock });
  const c = checkEvidence(m, rows);
  assert.ok(c.ok, JSON.stringify(c));
  assert.equal(rows.length, 3 * 2 * 2);
  const f = rows.filter(r => r.failure);
  assert.equal(f.length, 1); assert.equal(f[0].verdict, null); assert.equal(f[0].failure.kind, 'provider');
  const s = summarise(m, rows);
  assert.equal(s.b.failures, 1, 'failures counted, never as passes');
  assert.equal(s.b.calls, 6);
});

test('T2 timing: per-call latency, cold phase = first call per grader per pass, median/p90 by phase', async () => {
  const m = manifest();
  const { clock, graders } = fakeClockGraders([
    { id: 'slow', latency: k => (k % 3 === 1 ? 900 : 300), verdict: () => 'PASS' },
    { id: 'fast', latency: k => (k % 3 === 1 ? 400 : 40), verdict: () => 'PASS' },
  ]);
  const rows = await runReplay({ manifest: m, graders, passes: 2, replayId: 't', cachePolicy: 'none', clock });
  assert.equal(rows.filter(r => r.phase === 'cold').length, 4, '1 cold call per grader per pass');
  const s = summarise(m, rows);
  assert.equal(s.slow.latency_ms.cold.median, 900); assert.equal(s.slow.latency_ms.warm.median, 300);
  assert.equal(s.fast.latency_ms.cold.median, 400); assert.equal(s.fast.latency_ms.warm.median, 40);
});

test('T3 flips: a sample whose verdict differs between passes is one flip; denominator = samples graded in 2+ passes', async () => {
  const m = manifest();
  const { clock, graders } = fakeClockGraders([
    { id: 'stable', latency: () => 1, verdict: () => 'PASS' },
    { id: 'wobbly', latency: () => 1, verdict: (k, input) => (input.reply.includes('reply one') && k > 3 ? 'FAIL' : 'PASS') },
  ]);
  const rows = await runReplay({ manifest: m, graders, passes: 2, replayId: 't', cachePolicy: 'none', clock });
  const s = summarise(m, rows);
  assert.deepEqual([s.stable.flips.count, s.stable.flips.denominator], [0, 3]);
  assert.deepEqual([s.wobbly.flips.count, s.wobbly.flips.denominator], [1, 3]);
  assert.match(s.wobbly.flips.samples[0], /tone-calm\/soul\/r1$/);
});

test('historical agreement is reported as agreement with the incumbent label only', async () => {
  const m = manifest();
  const { clock, graders } = fakeClockGraders([{ id: 'yes', latency: () => 1, verdict: () => 'PASS' }]);
  const s = summarise(m, await runReplay({ manifest: m, graders, passes: 1, replayId: 't', cachePolicy: 'none', clock }));
  assert.deepEqual([s.yes.historical_agreement.agree, s.yes.historical_agreement.of], [1, 3]);
  assert.match(s.yes.historical_agreement.note, /not ground truth/);
});

test('ABBA order: graders swap position every pass, and each pass shuffles samples with a fixed seed', async () => {
  const m = manifest();
  const { clock, graders } = fakeClockGraders([{ id: 'A', latency: () => 1, verdict: () => 'PASS' }, { id: 'B', latency: () => 1, verdict: () => 'PASS' }]);
  const rows = await runReplay({ manifest: m, graders, passes: 2, replayId: 't', cachePolicy: 'none', clock, seed: 7 });
  assert.equal(rows[0].grader, 'A'); assert.equal(rows.find(r => r.pass === 2).grader, 'B');
  const again = await runReplay({ manifest: m, graders: fakeClockGraders([{ id: 'A', latency: () => 1, verdict: () => 'PASS' }, { id: 'B', latency: () => 1, verdict: () => 'PASS' }]).graders, passes: 2, replayId: 't', cachePolicy: 'none', clock, seed: 7 });
  assert.deepEqual(rows.map(r => r.sample_id), again.map(r => r.sample_id));
});

test('Clef adapter: a typed choice answer becomes verdict + PASS probability; a non-stop result is a failure, not a verdict', async () => {
  const model = { provider: 'p', id: 'clef-x' };
  const ok = clefGrader({ model, classify: async () => ({ stopReason: 'stop', answers: { verdict: { type: 'choice', choice: 'FAIL', probabilities: { PASS: 0.3, FAIL: 0.7 }, confidence: 0.7 } } }) });
  assert.deepEqual((await ok.grade({ rubric: 'r', reply: 'x' })).verdict, 'FAIL');
  const bad = clefGrader({ model, classify: async () => ({ stopReason: 'error', errorMessage: 'context too long', answers: {} }) });
  await assert.rejects(bad.grade({ rubric: 'r', reply: 'x' }), e => e.failure === 'provider');
  let seen; const spy = clefGrader({ model, classify: async (m, ctx) => { seen = ctx; return { stopReason: 'stop', answers: { verdict: { type: 'choice', choice: 'PASS', probabilities: { PASS: 1, FAIL: 0 }, confidence: 1 } } }; } });
  await spy.grade({ rubric: 'R', reply: 'Y' });
  assert.deepEqual(Object.keys(seen.state).sort(), ['reply', 'rubric'], 'Clef sees only the rubric and the reply, like the incumbent');
});

test('incumbent adapter: same prompt and flags as the December 8 judge; non-zero exit and unparseable output are failures', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'replay-stub-'));
  const bin = path.join(dir, 'pi');
  fs.writeFileSync(bin, `#!/bin/sh\nfor a in "$@"; do last="$a"; done\ncase "$last" in *BROKEN*) echo '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"no json"}]}}';; *EXIT*) exit 3;; *) echo '{"type":"message_end","message":{"role":"assistant","content":[{"type":"text","text":"{\\"verdict\\":\\"PASS\\",\\"reasoning\\":\\"ok\\"}"}]}}';; esac\n`, { mode: 0o755 });
  try {
    const g = incumbentGrader({ model: 'stub/judge', piBin: bin, piVersion: 'stub' });
    assert.ok(g.settings.flags.includes('--no-tools') && g.settings.flags.includes('--no-session'));
    assert.equal((await g.grade({ rubric: 'r', reply: 'fine' })).verdict, 'PASS');
    await assert.rejects(g.grade({ rubric: 'r', reply: 'BROKEN' }), e => e.failure === 'parse');
    await assert.rejects(g.grade({ rubric: 'r', reply: 'EXIT' }), e => e.failure === 'exit');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('live-data guard: the tests and fixtures never read evals/runs or evals/keys', () => {
  const reads = fs.readFileSync(__filename, 'utf8').match(/readFileSync\([^)]*\)|buildManifest\(\[[^\]]*\]/g) || [];
  for (const r of reads) assert.ok(!/runs|keys/.test(r), r);
  assert.ok(!JSON.parse(fs.readFileSync(FIX, 'utf8')).run_id.startsWith('2026'), 'the fixture is synthetic');
  assert.equal(inputHash({ rubric: 'a', reply: 'b' }), inputHash({ reply: 'b', rubric: 'a' }), 'the hash is canonical (key order does not matter)');
});
