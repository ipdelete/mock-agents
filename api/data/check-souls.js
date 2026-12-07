#!/usr/bin/env node
// Data check for the seed souls (interface I1-seed-data, limit L-souls).
// Run from the repo root or anywhere: node api/data/check-souls.js
// Node only, no dependencies. Prints one line per check; exit 1 on any failure.
'use strict';
const fs = require('fs');
const path = require('path');

const DATA = __dirname;
const SOULS = path.join(DATA, 'souls');
const FIELDS = ['id', 'slug', 'name', 'cornerstone', 'source', 'public_domain_basis', 'control', 'purpose', 'summary'];
// Genesis soul template (ianphil/genesis .genesis-temp/soul-template.md): these H2 sections, in this order.
const SECTIONS = ['Mission', 'Core Truths', 'Boundaries', 'Vibe', 'Continuity'];
// Template text every soul keeps verbatim (structural principles; personality goes around them).
const FIXED = [
  '- **Private things stay private. Period.**',
  '- **When in doubt, ask before acting externally.**',
  '- **Earn trust through competence.**',
  '- **Remember you\'re a guest.**',
  'Be the assistant anyone would actually want in their corner:',
  'Conversation continuity depends on the host.',
  'Your curated memory lives in `.working-memory/`',
  'If you ever materially change this file, **tell the user**',
  '_This file is yours to evolve. As you learn who you are, update it._',
];
// Bracketed template placeholders that must not survive, e.g. "[Define the division of labor here.]"
const PLACEHOLDER = /\[(Define|Add|List|builder|their)[^\]]*\]/;
// Testable decision traits of the control souls (note N-souls-control-traits); the Pi check relies on them.
const CONTROL_TRAITS = {
  'agathe-brennock': ['- **Provenance before memory.**', '- **Nothing is thrown away; it is moved to cold storage.**'],
  'tobiah-fenwright': ['- **Levels first, gates second.**', '- **One boat in the lock at a time.**'],
  'priya-saltmarsh': ['- **One short question before any advice.**', '- **Read it back.**'],
};

let failed = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${!ok && detail ? ' -- ' + detail : ''}`);
  if (!ok) failed++;
}

let agents;
try {
  agents = JSON.parse(fs.readFileSync(path.join(DATA, 'agents.json'), 'utf8'));
  check('agents.json is valid JSON array', Array.isArray(agents));
} catch (e) {
  check('agents.json is valid JSON array', false, e.message);
  process.exit(1);
}

const famous = agents.filter(a => a.control === false);
const controls = agents.filter(a => a.control === true);
check(`10-12 agents in total (${agents.length})`, agents.length >= 10 && agents.length <= 12);
check(`2-3 control agents (${controls.length})`, controls.length >= 2 && controls.length <= 3);
check(`famous + control = all (${famous.length}+${controls.length})`, famous.length + controls.length === agents.length);
check('ids are 1..N in order', agents.every((a, i) => a.id === i + 1));

for (const a of agents) {
  const missing = FIELDS.filter(f => !(f in a));
  const empty = FIELDS.filter(f => f in a && typeof a[f] === 'string' && a[f].trim() === '');
  check(`#${a.id} ${a.slug}: all I1 fields present and non-empty`, missing.length === 0 && empty.length === 0,
    `missing ${missing} empty ${empty}`);
  check(`#${a.id} ${a.slug}: slug is lowercase-kebab`, /^[a-z0-9]+(-[a-z0-9]+)*$/.test(a.slug || ''));
  check(`#${a.id} ${a.slug}: control is boolean`, typeof a.control === 'boolean');
  if (a.control) {
    check(`#${a.id} ${a.slug}: control marked original`, /original/i.test(a.source) && /not applicable/i.test(a.public_domain_basis));
  } else {
    check(`#${a.id} ${a.slug}: public-domain basis gives author's death or publication year`,
      /(died|published|ancient)/i.test(a.public_domain_basis) && /\d{3,4}/.test(a.public_domain_basis));
  }
  const file = path.join(SOULS, `${a.slug}.md`);
  const exists = fs.existsSync(file);
  check(`#${a.id} ${a.slug}: souls/${a.slug}.md exists`, exists);
  if (!exists) continue;
  const md = fs.readFileSync(file, 'utf8');
  const h2 = [...md.matchAll(/^## (.+)$/gm)].map(m => m[1].trim());
  check(`#${a.id} ${a.slug}: template sections in order`, JSON.stringify(h2) === JSON.stringify(SECTIONS), `got ${JSON.stringify(h2)}`);
  check(`#${a.id} ${a.slug}: H1 title is the agent name`, md.startsWith(`# ${a.name}\n`));
  const lost = FIXED.filter(t => !md.includes(t));
  check(`#${a.id} ${a.slug}: template fixed text kept`, lost.length === 0, `missing ${JSON.stringify(lost)}`);
  check(`#${a.id} ${a.slug}: no template placeholders left`, !PLACEHOLDER.test(md), (md.match(PLACEHOLDER) || [])[0]);
  if (a.control) {
    const traits = CONTROL_TRAITS[a.slug] || [];
    const coreTruths = md.split('## Core Truths')[1]?.split('## Boundaries')[0] || '';
    check(`#${a.id} ${a.slug}: control has its testable decision traits in Core Truths`,
      traits.length > 0 && traits.every(t => coreTruths.includes(t)), `expected ${JSON.stringify(traits)}`);
  }
}

const files = fs.readdirSync(SOULS).filter(f => f.endsWith('.md'));
const slugs = new Set(agents.map(a => a.slug));
check(`slugs unique (${slugs.size})`, slugs.size === agents.length);
const orphans = files.filter(f => !slugs.has(f.replace(/\.md$/, '')));
check('no orphan soul files', orphans.length === 0, orphans.join(', '));
check(`exactly one soul file per agent (${files.length} files)`, files.length === agents.length && orphans.length === 0);

console.log(`RESULT ${failed ? 'FAIL' : 'ALL PASS'} agents=${agents.length} famous=${famous.length} control=${controls.length} failed=${failed}`);
process.exit(failed ? 1 : 0);
