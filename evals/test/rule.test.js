// Tests for the pre-registered regression rule (evals/rule.js, note N-e-rule-prereg). Own fixtures, built here.
// Run:  node --test evals/test/rule.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { verdict, band, REPEATS } = require('../rule.js');

const row = (check, pass, n = 5, error = 0, condition = 'soul') => ({
  soul: 's', check, condition, model: 'A', pass, fail: n - pass - error, error, n,
  replies: Array.from({ length: n }, (_, i) => ({ repeat: i + 1, reply: 'r', verdict: i < pass ? 'PASS' : i < n - error ? 'FAIL' : null, reasoning: null, by: 'judge', ...(i >= n - error && { error: 'x' }) })),
});
const file = (...rows) => ({ rows });
const one = (refs, cand, check) => verdict(refs, cand).find((x) => x.check === check);

test('the repeat count is 5', () => assert.equal(REPEATS, 5));

test('band is measured from 2+ reference runs; one run is refused', () => {
  assert.throws(() => band([file(row('tone', 5))]), /at least 2 reference runs/);
  assert.equal(band([file(row('tone', 5)), file(row('tone', 4))]).get('s\ttone').band, 1);
});

test('planted drop beyond the band is worse; a drop inside the band is same (T1 fixture)', () => {
  const refs = [file(row('tone', 5), row('name', 5)), file(row('tone', 4), row('name', 5))];
  assert.equal(one(refs, file(row('tone', 2), row('name', 5)), 'tone').verdict, 'worse', 'ref min 4, band 1: 2 < 3');
  assert.equal(one(refs, file(row('tone', 3), row('name', 5)), 'tone').verdict, 'same', '3 is not below 4 - 1');
  assert.equal(one(refs, file(row('tone', 5), row('name', 3)), 'name').verdict, 'worse', 'band 0: any drop of 2 shows');
  assert.equal(one(refs, file(row('tone', 5), row('name', 4)), 'name').verdict, 'worse', 'band 0: a 1-pass drop also shows');
});

test('a reference rerun compared with its own runs is never worse (control)', () => {
  const r1 = file(row('tone', 5), row('trait', 3)), r2 = file(row('tone', 4), row('trait', 3));
  for (const c of [r1, r2]) assert.ok(verdict([r1, r2], c).every((x) => x.verdict === 'same'));
});

test('better is symmetric; a noisy check (band >= 2) gets no verdict', () => {
  const refs = [file(row('tone', 1)), file(row('tone', 1))];
  assert.equal(one(refs, file(row('tone', 3)), 'tone').verdict, 'better');
  const noisy = [file(row('tone', 5)), file(row('tone', 3))];
  assert.equal(one(noisy, file(row('tone', 0)), 'tone').verdict, 'too-noisy');
});

test('errors never count: errored candidate or reference rows, unequal n, or missing rows are inconclusive', () => {
  const refs = [file(row('tone', 5)), file(row('tone', 5))];
  assert.equal(one(refs, file(row('tone', 2, 5, 2)), 'tone').verdict, 'inconclusive');
  assert.equal(one(refs, file(row('tone', 3, 3)), 'tone').verdict, 'inconclusive');
  assert.equal(one(refs, file(row('name', 5)), 'tone').verdict, 'inconclusive');
  assert.equal(one([file(row('tone', 5)), file(row('tone', 4, 5, 1))], file(row('tone', 0)), 'tone').verdict, 'inconclusive');
});

test('only soul-condition rows are judged; the baseline is ignored by the verdict', () => {
  const refs = [file(row('tone', 5), row('tone', 0, 5, 0, 'baseline')), file(row('tone', 5), row('tone', 0, 5, 0, 'baseline'))];
  const v = verdict(refs, file(row('tone', 5), row('tone', 5, 5, 0, 'baseline')));
  assert.equal(v.length, 1);
  assert.equal(v[0].verdict, 'same');
});

test('make-rule writes a measured per-row band in the compare rule shape, with no assumed default', () => {
  const { makeRule } = require('../tools/make-rule.js');
  const r = makeRule([file(row('tone', 5), row('name', 5)), file(row('tone', 4), row('name', 5))]);
  assert.equal(r.statistic, 'pass_drop');
  assert.equal(r.source, 'N-e-rule-prereg');
  assert.equal(r.band.default, null, 'never an assumed band');
  assert.deepEqual(r.band.by_row, { 's/tone': 1, 's/name': 0 });
  assert.equal(r.reference, 'min');
  assert.equal(r.errors, 'inconclusive');
  assert.deepEqual(r.conditions, ['soul']);
  const err = makeRule([file(row('tone', 5)), file(row('tone', 4, 5, 1))]);
  assert.deepEqual(err.band.by_row, {});
  assert.match(err.unmeasured[0], /errored calls/);
});
