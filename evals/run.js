#!/usr/bin/env node
// Runs the mock-agents soul evals through pi. Usage: node evals/run.js --model M --judge-model J [options]   (--help)
'use strict';
const { run, parseArgs } = require('./lib.js');

const HELP = `usage: node evals/run.js --model <subject> --judge-model <judge> [options]

  --model M           subject model (from \`pi --list-models\`)
  --judge-model J     judge model; must differ from --model (the run refuses otherwise)
  --thinking L        subject thinking level: off|minimal|low|medium|high|xhigh|max (default: pi's)
  --judge-thinking L  judge thinking level (default: pi's)
  --tools LIST        subject tools, passed to pi --tools (e.g. read); 'none' = --no-tools (default: pi's)
  --souls a,b         only these slugs (default: every evals/keys/*.json)
  --repeats N         repeats per soul x eval x condition (default 3)
  --concurrency N     parallel pi calls (default 4)
  --out DIR           run directory (default evals/runs/<timestamp>)

Writes <run dir>/setup.json, calls/<soul>__<eval>__<condition>__r<n>.json, results.json and summary.txt.`;

(async () => {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { process.stderr.write(`error: ${e.message}\n\n${HELP}\n`); process.exit(2); }
  if (opts.help) { process.stdout.write(HELP + '\n'); return; }
  try {
    const { errors } = await run(opts);
    process.exitCode = errors ? 1 : 0;
  } catch (e) {
    process.stderr.write(`error: ${e.message}\n`);
    process.exit(e.code === 2 ? 2 : 1);
  }
})();
