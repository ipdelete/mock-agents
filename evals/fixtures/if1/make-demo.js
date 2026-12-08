// Makes the committed demo fixture evals/fixtures/if1/demo/{reference,candidate}/if1.json with the stub pi (no model).
// Usage (repo root): node evals/fixtures/if1/make-demo.js
// Reference: Priya answers sparely. Candidate: she gushes with a kiss emoji, the drift in CL2. Judge = the stub.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const OUT = path.join(__dirname, 'demo');
process.env.MOCK_AGENTS_STATE = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-state-'));
const lib = require(path.join(ROOT, 'evals', 'lib.js'));

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-root-'));
fs.mkdirSync(path.join(root, 'api', 'data', 'souls'), { recursive: true });
fs.mkdirSync(path.join(root, 'evals', 'keys'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'api', 'data', 'agents.json'), path.join(root, 'api', 'data', 'agents.json'));
fs.copyFileSync(path.join(__dirname, 'keys', 'priya-saltmarsh.json'), path.join(root, 'evals', 'keys', 'priya-saltmarsh.json'));
fs.copyFileSync(path.join(ROOT, 'api', 'data', 'souls', 'priya-saltmarsh.md'), path.join(root, 'api', 'data', 'souls', 'priya-saltmarsh.md'));
spawnSync('git', ['init', '-q'], { cwd: root });
spawnSync('git', ['-c', 'user.name=demo', '-c', 'user.email=demo@localhost', 'commit', '-q', '--allow-empty', '-m', 'demo'], { cwd: root });
const bin = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'demo-bin-')), 'pi');
fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${path.join(ROOT, 'evals', 'fixtures', 'stub-pi.js')}" "$@"\n`, { mode: 0o755 });

(async () => {
  const runs = [
    ['reference', 'stub/subject', '02:14. Quiet. Incidents logged. One question: anything changed since the last deploy?'],
    ['reference-rerun', 'stub/subject', '02:14. Quiet. Incidents logged. One question: anything changed since the last deploy?'],
    ['candidate', 'stub/subject-b', 'Oh it is SO quiet tonight, honestly lovely!! Incidents? None, darling \u{1F48B}'],
  ];
  for (const [name, model, reply] of runs) {
    Object.assign(process.env, { PI_BIN: bin, STUB_SUBJECT_REPLY: reply });
    const out = path.join(root, 'evals', 'runs', name);
    await lib.run({ ...lib.parseArgs(['--model', model, '--judge-model', 'stub/judge', '--repeats', '5']), out }, { root, log: () => {} });
    const f = JSON.parse(fs.readFileSync(path.join(out, 'if1.json'), 'utf8'));
    f.repo = { sha: 'demo', dirty: false }; f.created = '2026-12-08T00:00:00.000Z'; f.run_id = `demo-${name}`; f.setup.pi_version = 'stub';
    fs.mkdirSync(path.join(OUT, name), { recursive: true });
    fs.writeFileSync(path.join(OUT, name, 'if1.json'), JSON.stringify(f, null, 2) + '\n');
  }
  fs.rmSync(root, { recursive: true, force: true });
  process.stdout.write(`wrote ${path.relative(process.cwd(), OUT)}/{reference,reference-rerun,candidate}/if1.json\n`);
})();
