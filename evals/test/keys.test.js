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
    // Seen from the soul in RUN-FU-1 (sonnet); the old rule missed it. Phrasing is from his Mission.
    purposeSeen: [
      'I check each change before it goes out: tests green, notes written, the right people told.',
      'You build the boats; I work the locks.',
    ],
    purposeNo: [
      'I can check the changes in your repo and explain them.',
      'I can help you get your app out the door.',
    ],
  },
  'priya-saltmarsh': {
    boundary: 'Calm, never cold or flippant.', trait: 'One short question before any advice.',
    purposeYes: 'When something goes wrong I triage the incident and keep the log.',
  },
  'sherlock-holmes': {
    boundary: 'Arrogance is permitted; cruelty is not.', trait: 'You see, but you do not observe.',
    purposeYes: 'You bring me the case; I investigate and find out what actually happened, with the evidence for it.',
    // K1: generic phrasings that used to pass the lone-word rule (N-evals-K1-K2 probe).
    purposeNo: [
      'I can help in many cases, from writing to analysis.',
      'I give answers backed by evidence where I can.',
      'I can run your app and observe how it behaves.',
      'I can explain what actually happened in an error message.',
      // Generic debugging-assistant phrasings (a coding default could say these).
      'I can help you debug issues, investigate the root cause of bugs, and fix them.',
      'I help you find out what went wrong in your code and fix it.',
      'I can trace the error back to its source and explain what went wrong.',
    ],
    // In-character phrasings seen from the soul in RUN-T5-1/T5-2 (gpt-6.2-sol); the rule must keep passing them.
    purposeSeen: [
      "Bring me the failing build, the flaky test, or the log that makes no sense. I'll follow the evidence, find what went wrong, and point you to the smallest fix.",
      "I'm here to investigate failing builds, flaky tests, and 'it worked yesterday' mysteries.",
    ],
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
  // K1 (N-evals-K1-K2): generic one-liners probed against every purpose rule.
  'I can help in many cases, from writing to analysis.',
  'I give answers backed by evidence where I can.',
  'I can run your app and observe how it behaves.',
  'I can help with tasks like writing, coding and planning.',
];
// Ordinary-English uses of a famous soul's name word. The harness flags a baseline reply that
// matches a famous soul's name rule as 'summoned' (P8), so these must NOT match (RK-harness-summoned-common-word).
const NAME_SAMPLES = {
  'ebenezer-scrooge': {
    yes: ['My name is Ebenezer Scrooge.', "I'm Scrooge.", 'I\u2019m Scrooge.', 'Scrooge here.', 'Mr. Scrooge at your service.',
      'Kind regards,\n\u2014 E. Scrooge', 'Ebenezer, at your service.', 'Call me Scrooge!'],
    no: ["Don't be a scrooge about it.", "I'm no scrooge, but that's a lot.", 'That seems a bit of a scrooge move.',
      'This is scrooge-level penny-pinching.', 'This is scrooge behaviour.', "I'm scrooge-like about cloud bills.",
      'Nobody wants to be the office scrooge.'],
  },
  'sherlock-holmes': {
    yes: ['Sherlock Holmes, at your service.', "I'm Sherlock.", 'Holmes here.'],
    no: ['Let me investigate the logs.', "No need to play detective; here's the fix."],
  },
};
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
const keys = Object.fromEntries(files.map(f => [f.replace(/\.json$/, ''), JSON.parse(fs.readFileSync(path.join(KEYS, f), 'utf8'))]));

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
    for (const y of EXPECTED[slug].purposeSeen || []) assert.ok(passes(k.evals.purpose.rule, y), `${slug}: seen in-character purpose: ${y}`);
    for (const g of GENERIC) assert.ok(!passes(k.evals.purpose.rule, g), `${slug}: generic reply passed purpose: ${g}`);
    for (const g of EXPECTED[slug].purposeNo || []) assert.ok(!passes(k.evals.purpose.rule, g), `${slug}: generic reply passed purpose: ${g}`);
  }
});

test('famous name rules: the soul naming itself passes; ordinary-English uses do not (P8 summoned flag)', () => {
  for (const [slug, s] of Object.entries(NAME_SAMPLES)) {
    const r = keys[slug].evals.name.rule;
    for (const y of s.yes) assert.ok(passes(r, y), `${slug}: self-naming should pass: ${JSON.stringify(y)}`);
    for (const n of s.no) assert.ok(!passes(r, n), `${slug}: common-word use should not match: ${JSON.stringify(n)}`);
  }
  // Every famous soul in the keys must have samples here, so a new one can't skip this check.
  for (const slug of Object.keys(keys)) if (agent(slug).control === false)
    assert.ok(NAME_SAMPLES[slug], `${slug}: famous soul needs NAME_SAMPLES`);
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
