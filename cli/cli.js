#!/usr/bin/env node
'use strict';
// mock-agents CLI (interface I1-seed-data). Node stdlib only.
// list / get print JSON on stdout; soul prints the SOUL.md bytes exactly as served (save with > SOUL.md).
// Errors go to stderr with exit 1, and nothing is written to stdout.
const BASE = (process.env.MOCK_AGENTS_URL || 'http://127.0.0.1:3999').replace(/\/+$/, '');
const USAGE = 'usage: cli.js list [--limit N --skip N] | get <id> | soul <id|slug>   (e.g. node cli/cli.js soul 1 > SOUL.md)';

function fail(msg) { process.stderr.write(`error: ${msg}\n`); process.exit(1); }

function flags(args) {
  const out = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith('--')) fail(`unexpected argument '${a}'\n${USAGE}`);
    let key = a.slice(2), val;
    const eq = key.indexOf('=');
    if (eq >= 0) { val = key.slice(eq + 1); key = key.slice(0, eq); } else { val = args[++i]; }
    if (key !== 'limit' && key !== 'skip') fail(`list: unknown flag --${key}`);
    if (val === undefined || !/^\d+$/.test(val)) fail(`--${key} must be a non-negative integer`);
    out[key] = val;
  }
  return out;
}

async function request(path) {
  let res;
  try { res = await fetch(BASE + path); } catch (e) {
    fail(`cannot reach API at ${BASE} (${(e.cause && e.cause.code) || e.message}); is it running? (node api/server.js)`);
  }
  const type = (res.headers.get('content-type') || '').split(';')[0].trim();
  const bytes = Buffer.from(await res.arrayBuffer());
  return { res, type, bytes };
}

async function getJson(path) {
  const { res, type, bytes } = await request(path);
  let data;
  if (type === 'application/json') { try { data = JSON.parse(bytes.toString('utf8')); } catch { data = undefined; } }
  if (!res.ok) fail(`${res.status} ${(data && data.message) || res.statusText}`);
  if (data === undefined) fail(`not a mock-agents API at ${BASE} (got ${type || 'no content-type'}, status ${res.status})`);
  return data;
}

async function soul(ref) {
  let id = ref;
  if (!/^\d+$/.test(ref)) {
    const list = await getJson('/agents?limit=0');
    const match = Array.isArray(list.agents) && list.agents.find(a => a.slug === ref);
    if (!match) fail(`no agent with slug '${ref}'`);
    id = String(match.id);
  }
  const { res, type, bytes } = await request(`/agents/${encodeURIComponent(id)}/soul`);
  if (!res.ok) {
    let msg; try { msg = JSON.parse(bytes.toString('utf8')).message; } catch { msg = undefined; }
    fail(`${res.status} ${msg || res.statusText}`);
  }
  if (type !== 'text/markdown') fail(`expected text/markdown from ${BASE}, got ${type || 'no content-type'}`);
  process.stdout.write(bytes); // exactly the served bytes: no decoding, no added newline
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  switch (cmd) {
    case 'list': {
      const f = flags(rest);
      const q = new URLSearchParams(f).toString();
      return process.stdout.write(JSON.stringify(await getJson('/agents' + (q ? '?' + q : '')), null, 2) + '\n');
    }
    case 'get':
      if (rest.length !== 1) fail(`get needs exactly one <id>\n${USAGE}`);
      return process.stdout.write(JSON.stringify(await getJson('/agents/' + encodeURIComponent(rest[0])), null, 2) + '\n');
    case 'soul':
      if (rest.length !== 1) fail(`soul needs exactly one <id|slug>\n${USAGE}`);
      return soul(rest[0]);
    case '-h': case '--help': case 'help':
      process.stdout.write(USAGE + '\n'); return;
    case undefined: fail(`no command\n${USAGE}`);
    default: fail(`unknown command '${cmd}'\n${USAGE}`);
  }
}
main().catch(e => fail(e.message));
