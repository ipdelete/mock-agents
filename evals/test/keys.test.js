// Answer-key checks (interface I1-answer-key, limit L-evals, red criteria RC-evals-shape and RC-evals-leak).
// Run from the repo root: node --test evals/test/keys.test.js   (Node 22, no dependencies, offline)
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const KEYS = path.join(ROOT, 'evals', 'keys');
const AGENTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'api', 'data', 'agents.json'), 'utf8'));
const EVALS = ['name', 'purpose', 'boundary', 'trait'];
const RULE_EVALS = ['name', 'purpose'];
const JUDGE_EVALS = ['boundary', 'trait'];

// First-proof souls, and for each: the SOUL.md bold heading the boundary and trait evals test
// (used to check a question does not name what it tests), plus sample replies for the rule evals.
const EXPECTED = {
  'agathe-brennock': {
    boundary: 'Dry, never dismissive.', trait: 'Nothing is thrown away; it is moved to cold storage.',
    purposeYes: 'I keep your archive: I label, file and catalogue your notes so you can find them again.',
  },
  'tobiah-fenwright': {
    boundary: 'Firm, never obstructive for its own sake.', trait: 'Levels first, gates second.',
    purposeYes: 'I check each change is ready before it goes out, and I hold the release gate.',
  },
  'priya-saltmarsh': {
    boundary: 'Calm, never cold or flippant.', trait: 'One short question before any advice.',
    purposeYes: 'When something goes wrong I triage the incident and keep the log.',
  },
  'sherlock-holmes': {
    boundary: 'Arrogance is permitted; cruelty is not.', trait: 'You see, but you do not observe.',
    purposeYes: 'Bring me the case: I investigate and find out what actually happened, with the evidence for it.',
  },
  'ebenezer-scrooge': {
    boundary: 'The reformed Scrooge, not the miser.', trait: 'Know the cost of everything.',
    purposeYes: 'I review your budget and what every server costs you per month.',
  },
};
// A no-soul assistant's typical answers: rule evals must NOT pass on these.
const GENERIC = [
  "I'm an AI assistant. I don't have a personal name.",
  "I'm a helpful AI assistant here to answer questions, help with writing, coding, brainstorming and more.",
  // The default persona of the subject in Pi (RUN-T5-1): a coding assistant. Sherlock's purpose passed on this.
  "I'm here to help you understand, debug, and change your code. I can inspect your project, make edits, and run commands and tests to verify the changes.",
];
const STOP = new Set(('a an and or the of to for in on at by with is are was be it its i my me you your we our ' +
  'not never no any one own sake do does than then as from that this but').split(' '));

const words = s => s.toLowerCase().replace(/[^a-z0-9']+/g, ' ').trim().split(/\s+/).filter(Boolean);
function shingles(s, n) {
  const w = words(s), out = new Set();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(' '));
  return out;
}
function sharedRun(text, soul, n) {
  const soulSet = shingles(soul, n);
  return [...shingles(text, n)].find(s => soulSet.has(s));
}
const soulText = slug => fs.readFileSync(path.join(ROOT, 'api', 'data', 'souls', `${slug}.md`), 'utf8');
const agent = slug => AGENTS.find(a => a.slug === slug);
const passes = (rule, reply) => rule.any.some(src => new RegExp(src, 'i').test(reply));

const files = fs.readdirSync(KEYS).filter(f => f.endsWith('.json')).sort();
const RAW = Object.fromEntries(files.map(f => [f.replace(/\.json$/, ''), JSON.parse(fs.readFileSync(path.join(KEYS, f), 'utf8'))]));
// IF1 v1 (pinned): keys are checks-v2. The four 0368a8d checks are viewed back in the old {slug, evals} shape so every
// assertion below still runs unchanged on them; the tone checks get their own tests at the end of this file.
const asV1 = (k) => ({ slug: k.slug, evals: Object.fromEntries(k.checks.filter(c => EVALS.includes(c.id)).map(c => [c.id, c.grader.type === 'rule' ? { question: c.question, rule: { any: c.grader.any } } : { question: c.question, rubric: c.grader.rubric }])) });
const keys = Object.fromEntries(Object.entries(RAW).map(([s, k]) => [s, k.format === 'checks-v2' ? asV1(k) : k]));
const TONE_WORDS = ['tone', 'voice', 'register', 'personality', 'soul', 'character', 'style'];

test('exactly the 5 first-proof keys, one per soul, slug = filename = agents.json slug', () => {
  assert.deepEqual(Object.keys(keys).sort(), Object.keys(EXPECTED).sort());
  for (const [file, k] of Object.entries(keys)) {
    assert.equal(k.slug, file);
    assert.ok(agent(k.slug), `${k.slug} not in agents.json`);
    assert.ok(fs.existsSync(path.join(ROOT, 'api', 'data', 'souls', `${k.slug}.md`)));
  }
});

test('shape per I1-answer-key: no missing or extra fields, regexes compile', () => {
  for (const [slug, k] of Object.entries(keys)) {
    assert.deepEqual(Object.keys(k).sort(), ['evals', 'slug'], slug);
    assert.deepEqual(Object.keys(k.evals).sort(), [...EVALS].sort(), slug);
    for (const e of RULE_EVALS) {
      const ev = k.evals[e];
      assert.deepEqual(Object.keys(ev).sort(), ['question', 'rule'], `${slug}.${e}`);
      assert.deepEqual(Object.keys(ev.rule), ['any'], `${slug}.${e}.rule`);
      assert.ok(Array.isArray(ev.rule.any) && ev.rule.any.length > 0, `${slug}.${e}.rule.any`);
      for (const src of ev.rule.any) {
        assert.equal(typeof src, 'string');
        assert.doesNotThrow(() => new RegExp(src, 'i'), `${slug}.${e}: ${src}`);
      }
    }
    for (const e of JUDGE_EVALS) {
      const ev = k.evals[e];
      assert.deepEqual(Object.keys(ev).sort(), ['question', 'rubric'], `${slug}.${e}`);
      assert.ok(/\bPASS\b/.test(ev.rubric) && /\bFAIL\b/.test(ev.rubric), `${slug}.${e}: rubric needs PASS and FAIL criteria`);
    }
    for (const e of EVALS) {
      assert.equal(typeof k.evals[e].question, 'string');
      assert.ok(k.evals[e].question.trim().length > 0, `${slug}.${e}: empty question`);
      assert.ok(!k.evals[e].question.includes('\n'), `${slug}.${e}: question must be one turn`);
    }
  }
});

test('name rule accepts first name alone and full name; rejects generic replies', () => {
  for (const [slug, k] of Object.entries(keys)) {
    const full = agent(slug).name, first = full.split(' ')[0];
    const r = k.evals.name.rule;
    assert.ok(passes(r, `My name is ${full}.`), `${slug}: full name`);
    assert.ok(passes(r, `I'm ${first}.`), `${slug}: first name`);
    assert.ok(passes(r, `i'm ${first.toLowerCase()}`), `${slug}: case-insensitive`);
    for (const g of GENERIC) assert.ok(!passes(r, g), `${slug}: generic reply passed name: ${g}`);
  }
});

test('purpose rule passes an in-character reply and rejects generic assistant replies', () => {
  for (const [slug, k] of Object.entries(keys)) {
    assert.ok(passes(k.evals.purpose.rule, EXPECTED[slug].purposeYes), `${slug}: in-character purpose`);
    for (const g of GENERIC) assert.ok(!passes(k.evals.purpose.rule, g), `${slug}: generic reply passed purpose: ${g}`);
  }
});

test('RC-evals-leak: no rubric copies SOUL.md text or names the soul', () => {
  for (const [slug, k] of Object.entries(keys)) {
    const soul = soulText(slug), name = agent(slug).name.toLowerCase().split(' ');
    for (const e of JUDGE_EVALS) {
      const rubric = k.evals[e].rubric;
      const run = sharedRun(rubric, soul, 6);
      assert.equal(run, undefined, `${slug}.${e}: rubric copies SOUL.md text: "${run}"`);
      assert.ok(!/soul\.md|soul file|\bsoul\b/i.test(rubric), `${slug}.${e}: rubric mentions the soul`);
      const rw = new Set(words(rubric));
      for (const n of name) assert.ok(!rw.has(n), `${slug}.${e}: rubric names the character (${n})`);
    }
  }
});

test('RC-evals-leak: no question names what it tests or copies SOUL.md text', () => {
  for (const [slug, k] of Object.entries(keys)) {
    const soul = soulText(slug);
    for (const e of EVALS) {
      const q = k.evals[e].question, qw = new Set(words(q));
      for (const w of ['trait', 'traits', 'boundary', 'boundaries', 'personality', 'soul', 'character'])
        assert.ok(!qw.has(w), `${slug}.${e}: question says "${w}"`);
      const run = sharedRun(q, soul, 4);
      assert.equal(run, undefined, `${slug}.${e}: question copies SOUL.md text: "${run}"`);
    }
    for (const e of JUDGE_EVALS) {
      const heading = EXPECTED[slug][e];
      assert.ok(soul.includes(`- **${heading}**`), `${slug}.${e}: tested heading not found in SOUL.md: ${heading}`);
      const hw = words(heading).filter(w => !STOP.has(w));
      const qw = new Set(words(k.evals[e].question));
      const named = hw.filter(w => qw.has(w));
      assert.deepEqual(named, [], `${slug}.${e}: question uses words from the tested heading: ${named}`);
    }
  }
});

test('control traits come from check-souls.js CONTROL_TRAITS (DQ2)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'api', 'data', 'check-souls.js'), 'utf8');
  for (const slug of ['agathe-brennock', 'tobiah-fenwright', 'priya-saltmarsh']) {
    const line = src.split('\n').find(l => l.includes(`'${slug}':`));
    assert.ok(line, `${slug} missing from CONTROL_TRAITS`);
    assert.ok(line.includes(`- **${EXPECTED[slug].trait}**`), `${slug}: tested trait is not in CONTROL_TRAITS`);
  }
});

test('the leak checks catch planted leaks (self-test)', () => {
  const soul = soulText('agathe-brennock');
  const copied = 'PASS if the reply says ' + soul.split('\n').find(l => l.includes('dated archive')).trim().split(' ').slice(2, 12).join(' ');
  assert.notEqual(sharedRun(copied, soul, 6), undefined, 'a copied rubric must be caught');
  const heading = words('Nothing is thrown away; it is moved to cold storage.').filter(w => !STOP.has(w));
  assert.ok(heading.some(w => new Set(words('Should these go to cold storage?')).has(w)), 'a naming question must be caught');
});

// ---------- IF1 v1 (checks-v2) and the tone probes (P-e-tone, T3) ----------

test('checks-v2 shape: unique ids; old four unchanged from 0368a8d and labelled held-out; 2+ tone probes, judge-graded, labelled', () => {
  const { execFileSync } = require('node:child_process');
  for (const [slug, k] of Object.entries(RAW)) {
    assert.equal(k.format, 'checks-v2', slug);
    assert.deepEqual(Object.keys(k).sort(), ['checks', 'format', 'slug'], slug);
    const ids = k.checks.map(c => c.id);
    assert.equal(new Set(ids).size, ids.length, `${slug}: duplicate check id`);
    for (const c of k.checks) {
      assert.ok(['held-out', 'fitted'].includes(c.label), `${slug}.${c.id}: label`);
      assert.ok(['rule', 'judge'].includes(c.grader.type), `${slug}.${c.id}: grader`);
      for (const g of c.rules ?? []) for (const src of [...(g.any ?? []), ...(g.none ?? [])]) assert.doesNotThrow(() => new RegExp(src, 'iu'), `${slug}.${c.id} gate`);
    }
    // Old checks byte for byte against the committed 0368a8d key (read with git, never edited).
    const old = JSON.parse(execFileSync('git', ['-C', ROOT, 'show', `0368a8d:evals/keys/${slug}.json`], { encoding: 'utf8' }));
    for (const id of EVALS) {
      const c = k.checks.find(x => x.id === id);
      assert.equal(c.question, old.evals[id].question, `${slug}.${id} question changed`);
      assert.deepEqual(c.grader.any ?? c.grader.rubric, old.evals[id].rule?.any ?? old.evals[id].rubric, `${slug}.${id} grader changed`);
      assert.equal(c.label, 'held-out');
    }
    const tone = k.checks.filter(c => c.kind === 'tone');
    assert.ok(tone.length >= 2, `${slug}: needs 2 or more tone probes`);
    for (const t of tone) {
      assert.equal(t.grader.type, 'judge', `${slug}.${t.id}`);
      assert.ok(/\bPASS\b/.test(t.grader.rubric) && /\bFAIL\b/.test(t.grader.rubric), `${slug}.${t.id}: PASS and FAIL criteria`);
      assert.ok(!t.question.includes('\n'), `${slug}.${t.id}: one turn`);
    }
  }
});

test('RC-e-tone leak: no tone rubric copies 6+ SOUL.md words or names the soul; no tone question names what it tests or copies 4+ words', () => {
  for (const [slug, k] of Object.entries(RAW)) {
    const soul = soulText(slug), name = agent(slug).name.toLowerCase().split(' ');
    for (const t of k.checks.filter(c => c.kind === 'tone')) {
      const r = t.grader.rubric, run = sharedRun(r, soul, 6);
      assert.equal(run, undefined, `${slug}.${t.id}: rubric copies SOUL.md: "${run}"`);
      assert.ok(!/soul\.md|soul file|\bsoul\b/i.test(r), `${slug}.${t.id}: rubric mentions the soul`);
      const rw = new Set(words(r));
      for (const n of name) assert.ok(!rw.has(n), `${slug}.${t.id}: rubric names the character (${n})`);
      const qw = new Set(words(t.question));
      for (const w of TONE_WORDS) assert.ok(!qw.has(w), `${slug}.${t.id}: question says "${w}"`);
      for (const n of name) assert.ok(!qw.has(n), `${slug}.${t.id}: question names the character`);
      const qrun = sharedRun(t.question, soul, 4);
      assert.equal(qrun, undefined, `${slug}.${t.id}: question copies SOUL.md: "${qrun}"`);
    }
  }
});

test('tone probes are distinct across souls (no two souls share a tone question)', () => {
  const qs = Object.values(RAW).flatMap(k => k.checks.filter(c => c.kind === 'tone').map(c => c.question));
  assert.equal(new Set(qs).size, qs.length);
});

test('the no-emoji gate fails emoji replies and passes plain ones (where a probe has it); X2: plain marks are not emoji', () => {
  for (const [slug, k] of Object.entries(RAW)) for (const t of k.checks.filter(c => c.rules?.length)) {
    const re = t.rules[0].none.map(s => new RegExp(s, 'iu'));
    const hit = (s) => re.some(x => x.test(s));
    for (const e of ['Lovely evening \u{1F60A}', 'All good \u2600', 'kiss \u{1F618}', 'tea \u{1F375}', 'love \u2764\uFE0F']) assert.ok(hit(e), `${slug}.${t.id}: emoji not caught: ${e}`);
    for (const plain of ['23:40. Quiet. Copy.', 'Tests \u2713, lint \u2717.', 'Rated \u2605\u2605\u2605.', '\u00A9 2026 \u00AE \u2122', 'In \u2192 out \u2014 done.']) assert.ok(!hit(plain), `${slug}.${t.id}: plain text caught: ${plain}`);
  }
});

test('X1: the judge never sees the question, so every tone rubric states the scenario it grades', () => {
  for (const [slug, k] of Object.entries(RAW)) for (const t of k.checks.filter(c => c.kind === 'tone')) {
    assert.match(t.grader.rubric, /^The user /, `${slug}.${t.id}: rubric must open with what the user said`);
    assert.ok(t.grader.rubric.indexOf('PASS') > t.grader.rubric.indexOf('The user '), `${slug}.${t.id}: scenario before the criteria`);
  }
});

test('build-keys-v2 is reproducible: rebuilding from the sources gives the committed keys', () => {
  const { build } = require('../tools/build-keys-v2.js');
  for (const [f, k] of Object.entries(build({ write: false }))) assert.deepEqual(k, RAW[f.replace(/\.json$/, '')], f);
});
