#!/usr/bin/env node
// Runs the mock-agents soul evals through pi. Usage: node evals/run.js --model M --judge-model J [options]   (--help)
'use strict';
const { run, rescrub, recountSummoned, parseArgs } = require('./lib.js');

const HELP = `usage: node evals/run.js --model <subject> --judge-model <judge> [options]
       node evals/run.js --recount-summoned <run dir>   add the 'summoned' flag and counts to an existing run folder from its recorded replies; calls no model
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

Writes <run dir>/setup.json, calls/<soul>__<eval>__<condition>__r<n>.json, system-prompts.json, results.json and summary.txt.`;

(async () => {
  let opts;
  try { opts = parseArgs(process.argv.slice(2)); } catch (e) { process.stderr.write(`error: ${e.message}\n\n${HELP}\n`); process.exit(2); }
  if (opts.help) { process.stdout.write(HELP + '\n'); return; }
  if (opts.recountSummoned) {
    try {
      const r = recountSummoned(opts.recountSummoned);
      process.stdout.write(`recounted ${r.calls} calls in ${r.runDir}: ${r.flagged.length} baseline replies summoned\n`);
      for (const f of r.flagged) process.stdout.write(`  ${f.file}  ${f.verdict}  "${f.matched.text}" in: …${f.matched.context}…\n`);
    } catch (e) { process.stderr.write(`error: ${e.message}\n`); process.exit(e.code === 2 ? 2 : 1); }
    return;
  }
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
