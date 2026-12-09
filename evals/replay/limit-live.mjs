#!/usr/bin/env node
// Replay study LIMIT test against real graders, on the PRIVATE SYNTHETIC fixture only (no stored replies, no subject
// calls). Answers: can each grader run headless on a replay input, does it produce evidence rows that pass the
// contract, and what does per-call latency look like cold vs warm. NOT a timing measurement of the proof.
//   node evals/replay/limit-live.mjs [--incumbent] [--clef] [--passes N]
// Clef is reached through Pi's model runtime with the gateway decision provider (3x host registerDecisionModels);
// the key is read by Pi per request (never printed). Output goes to $REPLAY_OUT (default $TMPDIR), outside git.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const { buildManifest } = require('./manifest.js');
const { runReplay, incumbentGrader, clefGrader } = require('./graders.js');
const { checkEvidence, summarise } = require('./evidence.js');

const args = process.argv.slice(2);
const threeXRoot = process.env.THREEX_ROOT?.trim();
if (args.includes('--clef') && !threeXRoot) {
  console.error('refusing: THREEX_ROOT must point to a 3x checkout with dependencies installed for --clef');
  process.exit(2);
}
const passes = Number(args[args.indexOf('--passes') + 1]) || 2;
const FIX = path.join(path.dirname(new URL(import.meta.url).pathname), 'fixtures', 'synthetic-if1.json');
const RUBRICS = { 'fixture-soul/tone-calm': 'SYNTHETIC: PASS if calm with a homely detail.', 'fixture-soul/tone-gated': 'SYNTHETIC: PASS if spare.' };
const manifest = buildManifest([FIX], { conditions: ['soul'], checkPrefix: 'tone-', rubrics: RUBRICS }, { sourceLabel: 'fixture' });

const graders = [];
if (args.includes('--incumbent')) {
  const { execFileSync } = await import('node:child_process');
  graders.push(incumbentGrader({ model: process.env.INCUMBENT_MODEL || 'ollama-cloud-kimi-k3.1-pro', piVersion: execFileSync(process.env.PI_BIN || 'pi', ['--version'], { encoding: 'utf8' }).trim() }));
}
if (args.includes('--clef')) {
  const { ModelRuntime } = await import(pathToFileURL(path.resolve(threeXRoot, 'node_modules/@earendil-works/pi-coding-agent/dist/index.js')).href);
  const { registerDecisionModels } = await import(pathToFileURL(path.resolve(threeXRoot, 'src/agents/host/decisions.js')).href);
  const rt = await ModelRuntime.create();
  registerDecisionModels(rt, { baseUrl: `${process.env.LITELLM_URL || 'http://bigbertha:4000'}/v1`, keyFile: path.join(os.homedir(), '.config/stack/pi-key'), tag: '3x, agent:3x-functional-platform, replay-study' });
  const model = rt.getModelOfType('classifier', 'gateway-decisions', 'omlx/clef-flash');
  graders.push(clefGrader({ model, classify: (m, c, o) => rt.classify(m, c, o) }));
}
if (!graders.length) { console.error('choose --incumbent and/or --clef'); process.exit(2); }

const rows = await runReplay({ manifest, graders, passes, seed: 1, replayId: `limit-${Date.now()}`, cachePolicy: 'none (no grader-side cache; provider caching not controlled)' });
const out = process.env.REPLAY_OUT || fs.mkdtempSync(path.join(os.tmpdir(), 'replay-limit-'));
fs.writeFileSync(path.join(out, 'evidence.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
const check = checkEvidence(manifest, rows);
console.log(JSON.stringify({ out, contract_ok: check.ok, contract: check.ok ? undefined : check, summary: summarise(manifest, rows) }, null, 2));
