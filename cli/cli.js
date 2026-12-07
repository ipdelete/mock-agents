#!/usr/bin/env node
'use strict';
// mock-users CLI (interface I1 v1). Node stdlib only.
// JSON to stdout; errors to stderr; exit 0 on success, 1 on any error.
const BASE = (process.env.MOCK_USERS_URL || 'http://127.0.0.1:3999').replace(/\/+$/, '');
const INT_FIELDS = new Set(['age', 'limit', 'skip']);
const USAGE = 'usage: cli.js list [--limit N --skip N] | get <id> | add --firstName X --lastName Y [--age N --email ...]';

function fail(msg) { process.stderr.write(`error: ${msg}\n`); process.exit(1); }

function parseFlags(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) fail(`unexpected argument '${a}'\n${USAGE}`);
    let key = a.slice(2), val;
    const eq = key.indexOf('=');
    if (eq >= 0) { val = key.slice(eq + 1); key = key.slice(0, eq); }
    else { val = args[++i]; if (val === undefined) fail(`--${key} needs a value`); }
    if (!key) fail(`empty flag name\n${USAGE}`);
    if (INT_FIELDS.has(key)) {
      if (!/^-?\d+$/.test(val)) fail(`--${key} must be an integer, got '${val}'`);
      val = parseInt(val, 10);
    }
    out[key] = val;
  }
  return out;
}

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(BASE + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    fail(`cannot reach API at ${BASE} (${(e.cause && e.cause.code) || e.message}); is it running? (node api/server.js)`);
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = undefined; }
  if (data === undefined || data === null || typeof data !== 'object') {
    // Not an I1 server (e.g. another service on the port): never dump its body.
    const ct = res.headers.get('content-type') || 'no content-type';
    fail(`${BASE} answered HTTP ${res.status} with a non-JSON response (${ct.split(';')[0]}); it is not the mock-users API. Start it with 'node api/server.js', or set MOCK_USERS_URL to where it runs.`);
  }
  if (!res.ok) fail(`${res.status} ${data.message || res.statusText}`);
  process.stdout.write(JSON.stringify(data, null, 2) + '\n');
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case 'list': {
      const f = parseFlags(rest);
      for (const k of Object.keys(f)) if (k !== 'limit' && k !== 'skip') fail(`list: unknown flag --${k}`);
      const q = new URLSearchParams();
      if ('limit' in f) q.set('limit', f.limit);
      if ('skip' in f) q.set('skip', f.skip);
      const qs = q.toString();
      return call('GET', '/users' + (qs ? '?' + qs : ''));
    }
    case 'get': {
      if (rest.length !== 1) fail(`get needs exactly one <id>\n${USAGE}`);
      return call('GET', '/users/' + encodeURIComponent(rest[0]));
    }
    case 'add': {
      const f = parseFlags(rest);
      if ('id' in f) fail('add: id is assigned by the API; do not pass --id');
      if (!f.firstName || !f.lastName) fail(`add needs --firstName and --lastName\n${USAGE}`);
      return call('POST', '/users/add', f);
    }
    case '-h': case '--help': case 'help':
      process.stdout.write(USAGE + '\n'); process.exit(0);
    case undefined:
      fail(`no command\n${USAGE}`);
    default:
      fail(`unknown command '${cmd}'\n${USAGE}`);
  }
}
main().catch((e) => fail(e.message));
