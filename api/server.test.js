// Tests for interface I1 v2 (api side). Node stdlib only: node --test api/server.test.js
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createServer, createStore, loadSeed, DEFAULT_PORT } = require('./server.js');

const KEYS = ['id', 'firstName', 'lastName', 'maidenName', 'age', 'gender', 'email', 'phone', 'username', 'birthDate', 'image'];

async function withServer(fn) {
  const server = createServer(createStore(loadSeed()));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { return await fn(base, server); } finally { await new Promise(resolve => server.close(resolve)); }
}
const get = async (url) => { const r = await fetch(url); return { status: r.status, body: await r.json() }; };
const post = async (url, body, type = 'application/json') => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': type }, body });
  return { status: r.status, body: await r.json() };
};
function assertUser(u) {
  assert.deepEqual(Object.keys(u), KEYS);
  assert.ok(Number.isInteger(u.id) && Number.isInteger(u.age));
  for (const k of KEYS.filter(k => k !== 'id' && k !== 'age')) assert.equal(typeof u[k], 'string', k);
}

test('seed: at least 10 users, ids 1..n, I1 shape', () => {
  const seed = loadSeed();
  assert.ok(seed.length >= 10);
  seed.forEach((u, i) => { assert.equal(u.id, i + 1); assertUser(u); });
  seed.forEach(u => assert.match(u.birthDate, /^\d{4}-\d{1,2}-\d{1,2}$/));
});

test('GET /users: envelope and defaults', () => withServer(async base => {
  const { status, body } = await get(`${base}/users`);
  assert.equal(status, 200);
  assert.deepEqual(Object.keys(body), ['users', 'total', 'skip', 'limit']);
  assert.equal(body.skip, 0); assert.equal(body.limit, 30); assert.equal(body.total, loadSeed().length);
  assert.equal(body.users.length, Math.min(30, body.total));
  body.users.forEach(assertUser);
}));

test('GET /users: limit and skip; limit=0 means all', () => withServer(async base => {
  const page = await get(`${base}/users?limit=3&skip=2`);
  assert.deepEqual(page.body.users.map(u => u.id), [3, 4, 5]);
  assert.equal(page.body.limit, 3); assert.equal(page.body.skip, 2);
  const all = await get(`${base}/users?limit=0`);
  assert.equal(all.body.users.length, all.body.total);
  assert.equal(all.body.limit, 0);
}));

test('GET /users/{id}: known, unknown and non-integer ids', () => withServer(async base => {
  const one = await get(`${base}/users/1`);
  assert.equal(one.status, 200); assertUser(one.body); assert.equal(one.body.id, 1);
  assert.deepEqual(await get(`${base}/users/9999`), { status: 404, body: { message: "User with id '9999' not found" } });
  assert.deepEqual(await get(`${base}/users/abc`), { status: 404, body: { message: "User with id 'abc' not found" } });
  assert.deepEqual(await get(`${base}/users/1.5`), { status: 404, body: { message: "User with id '1.5' not found" } });
}));

test('POST /users/add: 201 with next id, readable by GET, total grows', () => withServer(async base => {
  const before = (await get(`${base}/users`)).body.total;
  const max = Math.max(...loadSeed().map(u => u.id));
  const created = await post(`${base}/users/add`, JSON.stringify({ firstName: 'Ada', lastName: 'Lovelace', age: 36, email: 'ada@example.com' }));
  assert.equal(created.status, 201); assertUser(created.body);
  assert.equal(created.body.id, max + 1);
  assert.equal(created.body.firstName, 'Ada'); assert.equal(created.body.age, 36);
  assert.deepEqual(await get(`${base}/users/${max + 1}`), { status: 200, body: created.body });
  assert.equal((await get(`${base}/users`)).body.total, before + 1);
  const second = await post(`${base}/users/add`, JSON.stringify({ firstName: 'Grace' }));
  assert.equal(second.body.id, max + 2);
  const ignoredId = await post(`${base}/users/add`, JSON.stringify({ id: 1, firstName: 'NotOne' }));
  assert.equal(ignoredId.body.id, max + 3);
}));

test('POST /users/add: invalid JSON -> 400 {message}; nothing stored', () => withServer(async base => {
  const before = (await get(`${base}/users`)).body.total;
  const bad = await post(`${base}/users/add`, '{not json');
  assert.equal(bad.status, 400); assert.equal(typeof bad.body.message, 'string');
  const arr = await post(`${base}/users/add`, '[1,2]');
  assert.equal(arr.status, 400);
  assert.equal((await get(`${base}/users`)).body.total, before);
}));

test('memory only: a new process starts from the seed again', async () => {
  await withServer(base => post(`${base}/users/add`, JSON.stringify({ firstName: 'Temp' })));
  await withServer(async base => assert.equal((await get(`${base}/users`)).body.total, loadSeed().length));
});

test('routes outside I1 -> 404 or 405', () => withServer(async base => {
  assert.equal((await fetch(`${base}/`)).status, 404);
  assert.equal((await fetch(`${base}/products`)).status, 404);
  assert.equal((await fetch(`${base}/users/1/posts`)).status, 404);
  assert.equal((await fetch(`${base}/users/1`, { method: 'DELETE' })).status, 405);
  assert.equal((await fetch(`${base}/users`, { method: 'POST' })).status, 405);
  assert.equal((await fetch(`${base}/users/add`)).status, 405);
}));

test('L-api: stdlib only, no outbound network modules, loopback bind', () => {
  const src = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
  const requires = [...src.matchAll(/require\('([^']+)'\)/g)].map(m => m[1]);
  assert.deepEqual(requires.filter(r => !r.startsWith('node:') && !r.startsWith('./')), []);
  assert.ok(!/node:(https|net|dgram|dns|tls)'|fetch\(|http\.request|http\.get/.test(src));
  assert.match(src, /const HOST = '127\.0\.0\.1'/);
  assert.ok(!fs.existsSync(path.join(__dirname, 'package.json')));
});

test('I1 v2: default port is 3999 when PORT is unset', async (t) => {
  assert.equal(DEFAULT_PORT, 3999);
  const free = await new Promise(resolve => {
    const probe = require('node:net').createServer().once('error', () => resolve(false)).listen(3999, '127.0.0.1', () => probe.close(() => resolve(true)));
  });
  if (!free) { t.skip('port 3999 in use on this machine; constant checked only'); return; }
  const env = { ...process.env }; delete env.PORT;
  const child = spawn(process.execPath, [path.join(__dirname, 'server.js')], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const line = await new Promise((resolve, reject) => {
      child.stdout.once('data', d => resolve(String(d).trim()));
      child.once('exit', code => reject(new Error(`server exited ${code}`)));
    });
    assert.equal(line, 'mock-users API listening on http://127.0.0.1:3999');
    const r = await fetch('http://127.0.0.1:3999/users/1');
    assert.equal(r.status, 200);
  } finally { child.kill(); }
});
