// Offline tests for the IF1 v1 row shape (study). Run: node --test evals/study/if1-rows.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { finalize } = require('./if1-rows.js');
const { check } = require('./contract.js');

const base = { harness: 'fixture', subject_model: 'stub/subject-a', judge_model: 'stub/judge', soul_delivery: 'system-prompt' };
const c = (o) => ({ soul: 's', check: 'trait', condition: 'soul', model: 'stub/subject-a', question: 'q', graded_by: 'judge', ...o });

test('n counts every attempted repeat; an errored call is in n and replies, never in pass', () => {
  const out = finalize({ ...base, rows: [], cases: [
    c({ repeat: 1, reply: 'a', verdict: 'PASS', reasoning: 'ok' }),
    c({ repeat: 2, reply: 'b', verdict: 'FAIL', reasoning: 'no' }),
    c({ repeat: 3, reply: '', verdict: null, error: 'judge pi exited 1' }),
  ] });
  const [row] = out.rows;
  assert.deepEqual([row.pass, row.fail, row.error, row.n, row.replies.length], [1, 1, 1, 3, 3]);
  assert.equal(row.replies[2].verdict, null);
  assert.equal(row.replies[2].error, 'judge pi exited 1');
  assert.equal(out.cases, undefined);
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'if1-')), 'if1.json');
  fs.writeFileSync(f, JSON.stringify(out));
  assert.deepEqual(check(f).fail, []);
});

test('contract refuses rows whose n, replies or error counts disagree', () => {
  const out = finalize({ ...base, rows: [], cases: [c({ repeat: 1, reply: 'a', verdict: 'PASS', reasoning: 'ok' })] });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'if1-'));
  for (const [name, mut] of [['n', r => { r.n = 2; }], ['replies', r => { r.replies = []; }], ['pass', r => { r.pass = 0; r.fail = 1; }]]) {
    const bad = JSON.parse(JSON.stringify(out)); mut(bad.rows[0]);
    const f = path.join(dir, `${name}.json`); fs.writeFileSync(f, JSON.stringify(bad));
    assert.equal(check(f).ok, false, name);
  }
});
