#!/usr/bin/env node
// I-replay-evidence v1: replay a FROZEN sample of committed stored replies through the graders.
// Gated: refuses unless given a frozen manifest (assessment's freezeSample output) AND a frozen protocol file whose
// manifest_hash matches. Inputs are rebuilt read-only from the committed IF1 runs + each run's setup.json rubric and
// must hash-match the manifest. Evidence goes outside git (default ~/.local/state/mock-agents/replay/<replay_id>).
//
//   node evals/replay/run-replay.mjs --protocol protocol-v1.json --settings replay-settings-v1.json [--dry-run]
//   --dry-run uses scripted stub graders (no model calls) to rehearse the exact batch and writer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const cp = require('node:child_process');
const execFileSync = (...a) => cp.execFileSync(...a); // looked up at call time, so the dry-run guard sees it
const { inputHash } = require('./manifest.js');
const { openWriter, canonical, sha } = require('./wire.js');
const { runBatch } = require('./batch.js');
const { incumbentGrader, clefGrader } = require('./graders.js');

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.join(HERE, '..', '..');
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const die = (m, c = 2) => { console.error(`refusing: ${m}`); process.exit(c); };

// --protocol: assessment's frozen protocol (protocol-v1.json: manifest nested, graders as names, passes, concurrency,
// stop_failure_rate, protocol_hash). --settings: replay's frozen run settings (grader models, idle gap, call budget),
// bound to the protocol hash. Both are required; neither can be edited without the hashes failing.
const protocol = arg('--protocol') ? JSON.parse(fs.readFileSync(arg('--protocol'), 'utf8')) : die('--protocol <assessment frozen protocol> is required');
const settings = arg('--settings') ? JSON.parse(fs.readFileSync(arg('--settings'), 'utf8')) : die('--settings <replay frozen settings> is required');
const dry = process.argv.includes('--dry-run');
// Dry run: count any attempt to reach the network or start a process (a grader or subject call would do one of
// these). Counted, reported in run.json, and a nonzero count fails the dry run.
const attempts = { fetch: 0, spawn: 0 };
if (dry) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (...a) => { attempts.fetch++; return Promise.reject(new Error('network blocked in --dry-run')); };
  for (const k of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']) { const orig = cp[k]; cp[k] = (...a) => { attempts.spawn++; throw new Error(`process start blocked in --dry-run (${k})`); }; }
  void realFetch;
}
const manifest = protocol.manifest || die('protocol has no frozen manifest');
const body = JSON.stringify({ seed: manifest.seed, perStratum: manifest.perStratum, samples: manifest.samples });
if (sha(body) !== manifest.frozen_hash) die('manifest frozen_hash does not verify (edited after freezing?)');
if (protocol.manifest_hash !== manifest.frozen_hash) die('protocol manifest_hash does not match its manifest');
const pbody = { manifest_hash: protocol.manifest_hash, graders: protocol.graders, passes: protocol.passes, concurrency: protocol.concurrency, stop_failure_rate: protocol.stop_failure_rate };
if (sha(JSON.stringify(pbody)) !== protocol.protocol_hash) die('protocol_hash does not verify (edited after freezing?)');
if (settings.protocol_hash !== protocol.protocol_hash) die(`settings are for protocol ${settings.protocol_hash}, not ${protocol.protocol_hash}`);
if (!settings.frozen) die('settings are not marked frozen');
for (const k of ['seed', 'idle_gap_ms', 'cache_policy', 'call_budget', 'graders']) if (settings[k] === undefined) die(`settings missing ${k}`);
const gs = protocol.graders.map(name => { const g = settings.graders[name]; if (!g) die(`settings has no grader ${name}`); return { name, ...g }; });
const planned = manifest.samples.length * gs.length * protocol.passes.length;
if (planned > settings.call_budget) die(`planned ${planned} calls exceed the frozen budget ${settings.call_budget}`);

const threeXRoot = process.env.THREEX_ROOT?.trim();
if (!dry && gs.some(g => g.kind === 'typed') && !threeXRoot) die('THREEX_ROOT must point to a 3x checkout with dependencies installed for live typed grading; use --dry-run for an offline rehearsal');

// Rebuild inputs read-only from the committed runs: reply from IF1, rubric from that run's setup.json.
const inputs = new Map();
const cache = new Map();
const runFile = (run, f) => { const k = `${run}/${f}`; if (!cache.has(k)) cache.set(k, JSON.parse(fs.readFileSync(path.join(ROOT, 'evals', 'runs', run, f), 'utf8'))); return cache.get(k); };
for (const s of manifest.samples) {
  const [run, soul, check, condition, rep] = s.sample_id.split('/');
  const if1 = runFile(run, 'if1.json'), setup = runFile(run, 'setup.json');
  const row = if1.rows.find(r => r.soul === soul && r.check === check && r.condition === condition);
  const reply = row && row.replies.find(r => `r${r.repeat}` === rep);
  const rubric = (setup.souls.find(x => x.slug === soul) || { evals: {} }).evals[check]?.rubric;
  if (!reply || !rubric || reply.by !== 'judge') die(`${s.sample_id}: not a judged stored reply with a rubric`);
  inputs.set(s.sample_id, { rubric, reply: reply.reply });
}
const drift = manifest.samples.filter(s => inputHash(inputs.get(s.sample_id)) !== s.input_hash);
if (drift.length) die(`${drift.length} stored input(s) don't match the manifest hash (provenance check failed): ${drift[0].sample_id}`);

let graders;
if (dry) {
  graders = gs.map(g => ({ id: g.name, kind: g.kind, version: { dry_run: true, model: g.model }, settings: { dry_run: true }, grade: async () => { await new Promise(r => setTimeout(r, 2)); return { verdict: 'PASS', score: g.kind === 'typed' ? 0.5 : null }; } }));
} else {
  graders = [];
  for (const g of gs) {
    if (g.kind === 'chat') graders.push(incumbentGrader({ id: g.name, model: g.model, piVersion: execFileSync(process.env.PI_BIN || 'pi', ['--version'], { encoding: 'utf8' }).trim() }));
    else if (g.kind === 'typed') {
      const { ModelRuntime } = await import(pathToFileURL(path.resolve(threeXRoot, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js')).href);
      const { registerDecisionModels } = await import(pathToFileURL(path.resolve(threeXRoot, 'src/agents/host/decisions.js')).href);
      const rt = await ModelRuntime.create();
      registerDecisionModels(rt, { baseUrl: `${process.env.LITELLM_URL || 'http://bigbertha:4000'}/v1`, keyFile: path.join(os.homedir(), '.config/stack/pi-key'), tag: '3x, agent:3x-functional-platform, replay' });
      const model = rt.getModelOfType('classifier', g.provider, g.model);
      if (!model) die(`classifier ${g.provider}/${g.model} not available`);
      graders.push(clefGrader({ id: g.name, model, classify: (m, c, o) => rt.classify(m, c, o), temperature: g.temperature }));
    } else die(`grader kind ${g.kind}`);
  }
}

const replayId = `${dry ? 'dry-' : ''}${new Date().toISOString().replace(/[:.]/g, '-')}`;
const outDir = process.env.REPLAY_OUT || path.join(process.env.MOCK_AGENTS_STATE || path.join(os.homedir(), '.local', 'state', 'mock-agents'), 'replay', replayId);
const rel = path.relative(ROOT, outDir);
if (!rel.startsWith('..') && !path.isAbsolute(rel)) die('evidence must be written outside the repo');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
fs.writeFileSync(path.join(outDir, 'protocol.json'), JSON.stringify(protocol, null, 2));
fs.writeFileSync(path.join(outDir, 'settings.json'), JSON.stringify(settings, null, 2));
const writer = openWriter(path.join(outDir, 'evidence.jsonl'), manifest);
const startUp = dry ? null : (() => { const t = []; for (let i = 0; i < 5; i++) { const a = process.hrtime.bigint(); execFileSync(process.env.PI_BIN || 'pi', ['--version']); t.push(Number(process.hrtime.bigint() - a) / 1e6); } return t.sort((a, b) => a - b)[2]; })();
const stats = await runBatch({ manifest, inputs, graders, writer, passes: protocol.passes.length, seed: settings.seed, replayId, cachePolicy: settings.cache_policy, concurrency: protocol.concurrency,
  idleGapMs: dry ? 10 : settings.idle_gap_ms, maxErrorRate: protocol.stop_failure_rate, log: l => console.error(l) });
const meta = { replay_id: replayId, dry_run_blocked_attempts: dry ? attempts : null, status: Object.values(stats).some(s => s.stopped) ? 'stopped' : 'complete', dry_run: dry, manifest_hash: manifest.frozen_hash, protocol_hash: protocol.protocol_hash, settings_hash: sha(canonical(settings)), planned_calls: planned, stats, pi_startup_median_ms: startUp, out: outDir, subject_calls: 0 };
fs.writeFileSync(path.join(outDir, 'run.json'), JSON.stringify(meta, null, 2));
console.log(JSON.stringify(meta, null, 2));
if (dry && (attempts.fetch || attempts.spawn)) { console.error('dry run attempted network or process start'); process.exit(1); }
