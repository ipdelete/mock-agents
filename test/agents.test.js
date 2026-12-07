// Tests for mock-agents (interface I1-seed-data): API, CLI and the data contract.
// Node stdlib only:  node --test test/agents.test.js
// They read whatever api/data holds (no fixed counts or names), so they pass on the fixture and on the real seed data.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { createServer, loadAgents, DEFAULT_PORT } = require('../api/server.js');

const ROOT = path.join(__dirname, '..');
const DATA = path.join(ROOT, 'api', 'data');
const CLI = path.join(ROOT, 'cli', 'cli.js');
const FIELDS = ['id', 'slug', 'name', 'cornerstone', 'source', 'public_domain_basis', 'control', 'purpose', 'summary'];
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function withServer(fn, opts = {}) {
  const server = createServer(opts);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { return await fn(base); } finally { await new Promise(r => server.close(r)); }
}
const json = async (url) => { const r = await fetch(url); return { status: r.status, type: r.headers.get('content-type'), body: await r.json() }; };
function cli(args, env = {}) {
  return new Promise(resolve => {
    execFile(process.execPath, [CLI, ...args], { env: { ...process.env, ...env }, encoding: 'buffer' }, (err, stdout, stderr) =>
      resolve({ code: err ? err.code : 0, stdout, stderr: stderr.toString('utf8') }));
  });
}

test('data contract (I1-seed-data): agents.json fields, unique ids from 1 and slugs, one soul file per agent, no extra files', () => {
  const agents = loadAgents();
  assert.ok(agents.length >= 1);
  agents.forEach(a => {
    assert.deepEqual(Object.keys(a).sort(), [...FIELDS].sort(), `fields of ${a.slug}`);
    assert.ok(Number.isInteger(a.id) && a.id >= 1);
    assert.equal(typeof a.control, 'boolean');
    for (const k of FIELDS.filter(k => k !== 'id' && k !== 'control')) assert.equal(typeof a[k], 'string', `${a.slug}.${k}`);
    assert.ok(fs.statSync(path.join(DATA, 'souls', `${a.slug}.md`)).isFile(), `soul for ${a.slug}`);
  });
  assert.deepEqual(agents.map(a => a.id).sort((x, y) => x - y), agents.map((_, i) => i + 1));
  const files = fs.readdirSync(path.join(DATA, 'souls')).sort();
  assert.deepEqual(files, agents.map(a => `${a.slug}.md`).sort(), 'exactly one souls file per agent');
});

test('GET /agents: envelope, defaults, paging, limit=0 = all', () => withServer(async base => {
  const all = loadAgents();
  const r = await json(`${base}/agents`);
  assert.equal(r.status, 200); assert.match(r.type, /^application\/json/);
  assert.deepEqual(Object.keys(r.body), ['agents', 'total', 'skip', 'limit']);
  assert.equal(r.body.total, all.length); assert.equal(r.body.skip, 0); assert.equal(r.body.limit, 30);
  assert.deepEqual(r.body.agents, all.slice(0, 30));
  const p = await json(`${base}/agents?limit=1&skip=1`);
  assert.deepEqual(p.body.agents, all.slice(1, 2));
  const z = await json(`${base}/agents?limit=0`);
  assert.equal(z.body.agents.length, all.length);
  const bad = await json(`${base}/agents?limit=x&skip=-1`);
  assert.equal(bad.body.limit, 30); assert.equal(bad.body.skip, 0);
}));

test('GET /agents/{id}: every agent, and 404 {message} for unknown or non-integer ids', () => withServer(async base => {
  for (const a of loadAgents()) assert.deepEqual(await json(`${base}/agents/${a.id}`), { status: 200, type: 'application/json; charset=utf-8', body: a });
  for (const id of ['9999', 'abc', '1.5', '0']) {
    const r = await json(`${base}/agents/${id}`);
    assert.equal(r.status, 404); assert.deepEqual(r.body, { message: `Agent with id '${id}' not found` });
  }
}));

test('GET /agents/{id}/soul: text/markdown, byte-identical to the file, for every agent', () => withServer(async base => {
  for (const a of loadAgents()) {
    const r = await fetch(`${base}/agents/${a.id}/soul`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'text/markdown; charset=utf-8');
    const got = Buffer.from(await r.arrayBuffer());
    assert.equal(sha(got), sha(fs.readFileSync(path.join(DATA, 'souls', `${a.slug}.md`))), `bytes of ${a.slug}`);
  }
  const miss = await json(`${base}/agents/9999/soul`);
  assert.equal(miss.status, 404); assert.equal(typeof miss.body.message, 'string');
}));

test('missing soul file -> 404 {message}; slugs cannot escape api/data/souls', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mock-agents-'));
  try {
    fs.mkdirSync(path.join(dir, 'souls'));
    fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify([{ id: 1, slug: 'no-file', name: 'X', cornerstone: '', source: '', public_domain_basis: '', control: true, purpose: '', summary: '' }]));
    await withServer(async base => {
      const r = await json(`${base}/agents/1/soul`);
      assert.equal(r.status, 404); assert.deepEqual(r.body, { message: "Soul for agent '1' not found" });
    }, { dataDir: dir });
    fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify([{ id: 1, slug: '../agents', name: 'X' }]));
    assert.throws(() => loadAgents(dir), /bad slug/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('routes outside I1 -> 404; non-GET -> 405; nothing from mock-users remains', () => withServer(async base => {
  for (const p of ['/', '/users', '/users/1', '/agents/1/soul/x', '/agents/1/other', '/agents/..%2F..%2Fpackage.json/soul']) {
    assert.equal((await fetch(base + p)).status, 404, p);
  }
  assert.equal((await fetch(`${base}/agents`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${base}/agents/add`, { method: 'POST', body: '{}' })).status, 405);
  assert.ok(!fs.existsSync(path.join(DATA, 'users.json')));
}));

test('L-api: stdlib only, no outbound network, 127.0.0.1, default port 3999, no package.json', () => {
  for (const f of ['api/server.js', 'cli/cli.js']) {
    const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const requires = [...src.matchAll(/require\('([^']+)'\)/g)].map(m => m[1]);
    assert.deepEqual(requires.filter(r => !r.startsWith('node:') && !r.startsWith('./')), [], f);
  }
  const server = fs.readFileSync(path.join(ROOT, 'api/server.js'), 'utf8');
  assert.ok(!/node:(https|net|dgram|dns|tls)'|fetch\(|http\.request|http\.get/.test(server));
  assert.match(server, /const HOST = '127\.0\.0\.1'/);
  assert.equal(DEFAULT_PORT, 3999);
  assert.match(fs.readFileSync(CLI, 'utf8'), /'http:\/\/127\.0\.0\.1:3999'/);
  assert.ok(!fs.existsSync(path.join(ROOT, 'package.json')));
});

test('CLI against the real API: list, get, soul (id and slug) byte-identical, errors on stderr with exit 1', () => withServer(async base => {
  const env = { MOCK_AGENTS_URL: base };
  const agents = loadAgents();
  const list = await cli(['list'], env);
  assert.equal(list.code, 0); assert.equal(JSON.parse(list.stdout).total, agents.length);
  const page = await cli(['list', '--limit', '1', '--skip', '1'], env);
  assert.deepEqual(JSON.parse(page.stdout).agents, agents.slice(1, 2));
  const one = await cli(['get', String(agents[0].id)], env);
  assert.equal(one.code, 0); assert.deepEqual(JSON.parse(one.stdout), agents[0]);
  for (const a of agents) {
    const file = fs.readFileSync(path.join(DATA, 'souls', `${a.slug}.md`));
    const byId = await cli(['soul', String(a.id)], env);
    assert.equal(byId.code, 0); assert.equal(sha(byId.stdout), sha(file), `cli soul ${a.id}`);
    const bySlug = await cli(['soul', a.slug], env);
    assert.equal(sha(bySlug.stdout), sha(file), `cli soul ${a.slug}`);
  }
  for (const args of [['get', '9999'], ['soul', '9999'], ['soul', 'no-such-slug'], ['bogus'], ['get'], ['list', '--limit', 'x']]) {
    const r = await cli(args, env);
    assert.equal(r.code, 1, args.join(' ')); assert.equal(r.stdout.length, 0, args.join(' ')); assert.match(r.stderr, /^error: /);
  }
}));

test('CLI: API down, or a non-mock-agents server on the URL -> one-line error, exit 1, empty stdout', async () => {
  const down = await cli(['soul', '1'], { MOCK_AGENTS_URL: 'http://127.0.0.1:1' });
  assert.equal(down.code, 1); assert.equal(down.stdout.length, 0); assert.match(down.stderr, /cannot reach API/);
  const http = require('node:http');
  const foreign = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html>grafana</html>'); });
  await new Promise(r => foreign.listen(0, '127.0.0.1', r));
  try {
    const url = `http://127.0.0.1:${foreign.address().port}`;
    for (const args of [['list'], ['soul', '1']]) {
      const r = await cli(args, { MOCK_AGENTS_URL: url });
      assert.equal(r.code, 1, args.join(' ')); assert.equal(r.stdout.length, 0); assert.ok(!r.stderr.includes('<html>'));
    }
  } finally { foreign.close(); }
});

test('defaults: server with PORT unset listens on 127.0.0.1:3999 and the CLI with MOCK_AGENTS_URL unset uses it', async (t) => {
  const free = await new Promise(r => { const p = require('node:net').createServer().once('error', () => r(false)).listen(3999, '127.0.0.1', () => p.close(() => r(true))); });
  if (!free) { t.skip('port 3999 in use on this machine'); return; }
  const env = { ...process.env }; delete env.PORT; delete env.MOCK_AGENTS_URL;
  const child = spawn(process.execPath, [path.join(ROOT, 'api', 'server.js')], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const line = await new Promise((resolve, reject) => { child.stdout.once('data', d => resolve(String(d).trim())); child.once('exit', c => reject(new Error(`exit ${c}`))); });
    assert.equal(line, 'mock-agents API listening on http://127.0.0.1:3999');
    const r = await new Promise(resolve => execFile(process.execPath, [CLI, 'get', '1'], { env }, (err, stdout) => resolve({ code: err ? err.code : 0, stdout })));
    assert.equal(r.code, 0); assert.equal(JSON.parse(r.stdout).id, 1);
  } finally { child.kill(); }
});

test("souls area's data check (api/data/check-souls.js) passes on the data the API serves", () => {
  const checker = path.join(DATA, 'check-souls.js');
  if (!fs.existsSync(checker)) return; // only present once the souls area's data is merged
  const r = require('node:child_process').spawnSync(process.execPath, [checker], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout.split('\n').filter(l => l.startsWith('FAIL')).join('\n'));
  assert.match(r.stdout, /RESULT ALL PASS/);
});
