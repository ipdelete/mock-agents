#!/usr/bin/env node
// Runs the mock-agents soul evals through pi. Usage: node evals/run.js --model M --judge-model J [options]   (--help)
'use strict';
const { run, rescrub, parseArgs } = require('./lib.js');

const HELP = `usage: node evals/run.js --model <subject> --judge-model <judge> [options]
       node evals/run.js --rescrub <run dir>   re-apply path/user/secret scrubbing and slimming to an existing run folder, in place; calls no model

  --model M           subject model (from \`pi --list-models\`)
  --judge-model J     judge model; must differ from --model (the run refuses otherwise)
  --thinking L        subject thinking level: off|minimal|low|medium|high|xhigh|max (default: pi's)
  --judge-thinking L  judge thinking level (default: pi's)
  --tools LIST        subject tools, passed to pi --tools (e.g. read); 'none' = --no-tools (default: pi's)
  --souls a,b         only these slugs (default: every evals/keys/*.json)
  --repeats N         repeats per soul x eval x condition (default 3)
  --concurrency N     parallel pi calls (default 4)
  --out DIR           run directory (default evals/runs/<timestamp>)
  --raw-dir DIR       raw call files, outside the repo (default: next to --out if outside the repo, else ~/.local/state/mock-agents/runs/<run>)
  --soul-delivery D   cwd-file (default, the README way) or system-prompt

Writes <run dir>/setup.json, if1.json, results.json and summary.txt (the records), and <raw dir>/calls/*.json and system-prompts.json (raw calls).
Compare two runs with: node evals/compare.js --reference DIR --candidate DIR --rule FILE`;

(async () => {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { process.stderr.write(`error: ${e.message}\n\n${HELP}\n`); process.exit(2); }
  if (opts.help) { process.stdout.write(HELP + '\n'); return; }
  if (opts.rescrub) {
    try {
      const r = rescrub(opts.rescrub);
      process.stdout.write(`rescrubbed ${r.files} call files in ${r.runDir}: ${r.before} -> ${r.after} bytes\n`);
    } catch (e) { process.stderr.write(`error: ${e.message}\n`); process.exit(e.code === 2 ? 2 : 1); }
    return;
  }
  try {
    const { errors } = await run(opts);
    process.exitCode = errors ? 1 : 0;
  } catch (e) {
    process.stderr.write(`error: ${e.message}\n`);
    process.exit(e.code === 2 ? 2 : 1);
  }
})();
