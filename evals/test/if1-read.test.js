// Shape tests for the IF1 reader (both harness shapes, counting, refusals). Offline, built-in fixtures only.
// Run:  node --test evals/test/if1-read.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readIF1 } = require('../if1-read.js');

const reply = (repeat, verdict, extra = {}) => ({ repeat, question: 'q', reply: verdict ? 'r' : null, verdict, reasoning: null, by: 'rule', ...extra });
const ROW = { soul: 's', check: 'tone', condition: 'soul', model: 'A' };
const withReplies = () => [{ ...ROW, pass: 1, fail: 1, error: 1, n: 3, replies: [reply(1, 'PASS'), reply(2, 'FAIL'), reply(3, null, { error: 'judge pi exited 1' })] }];
const withCases = () => ({ rows: [{ ...ROW, pass: 1, fail: 1, error: 1 }], cases: [1, 2, 3].map((i) => ({ ...ROW, repeat: i, reply: 'r', verdict: [null, 'PASS', 'FAIL', null][i], graded_by: 'rule' })) });

test('row-replies shape (harness from ed5a220): n and replies are taken from the row; an errored call stays in n', () => {
  const [r] = readIF1({ rows: withReplies() });
  assert.equal(r.n, 3);
  assert.equal(r.replies[2].error, 'judge pi exited 1');
});

test('cases[] shape (round 1) still reads: replies are joined from cases[], n = pass+fail+error', () => {
  const [r] = readIF1(withCases());
  assert.equal(r.n, 3);
  assert.deepEqual(r.replies.map((x) => x.verdict), ['PASS', 'FAIL', null]);
});

test('a row with its own replies ignores cases[] (the row wins)', () => {
  const f = { rows: withReplies(), cases: [{ ...ROW, repeat: 9, verdict: 'PASS' }] };
  assert.equal(readIF1(f)[0].replies.length, 3);
});

test('refused, not guessed: n disagreeing with the counts, replies missing, wrong pass or error count, no rows', () => {
  const bad = (mut) => { const rows = withReplies(); mut(rows[0]); return { rows }; };
  assert.throws(() => readIF1(bad((r) => { r.n = 4; })), /n 4 but pass\+fail\+error = 3/);
  assert.throws(() => readIF1(bad((r) => { r.replies.pop(); })), /3 calls counted but 2 replies/);
  assert.throws(() => readIF1(bad((r) => { r.pass = 2; r.fail = 0; })), /pass 2 but 1 replies with verdict PASS/);
  assert.throws(() => readIF1(bad((r) => { r.replies[0].verdict = null; })), /pass 1 but 0 replies with verdict PASS/);
  assert.throws(() => readIF1(bad((r) => { r.replies[1].verdict = null; r.fail = 0; r.error = 2; r.n = 3; r.replies[1].verdict = 'FAIL'; })), /error 2 but 1 replies without a verdict/);
  assert.throws(() => readIF1({ rows: [{ ...ROW, pass: 1, fail: 0, error: 0 }] }), /1 calls counted but 0 replies/, 'rows-only, no replies and no cases[]');
  assert.throws(() => readIF1({}), /needs rows/);
});
