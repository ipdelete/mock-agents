// mock-agents API (interface I1-seed-data). Node.js standard library only; no outbound network.
// Serves the checked-in seed agents and their SOUL.md files; nothing is generated at run time.
// Run: node api/server.js   (listens on 127.0.0.1:${PORT:-3999})
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 3999;
const DEFAULT_DATA = path.join(__dirname, 'data');
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

// Reads api/data/agents.json and checks every agent has exactly one api/data/souls/<slug>.md.
// Souls are read from disk on each request and returned byte for byte.
function loadAgents(dataDir = DEFAULT_DATA) {
  const agents = JSON.parse(fs.readFileSync(path.join(dataDir, 'agents.json'), 'utf8'));
  if (!Array.isArray(agents)) throw new Error('agents.json must be an array');
  const ids = new Set(), slugs = new Set();
  for (const a of agents) {
    if (!a || !Number.isSafeInteger(a.id) || a.id < 1) throw new Error(`agents.json: bad id ${JSON.stringify(a && a.id)}`);
    if (typeof a.slug !== 'string' || !SLUG.test(a.slug)) throw new Error(`agents.json: bad slug for id ${a.id}`);
    if (ids.has(a.id) || slugs.has(a.slug)) throw new Error(`agents.json: duplicate id or slug ${a.id}/${a.slug}`);
    ids.add(a.id); slugs.add(a.slug);
  }
  return agents;
}

function soulPath(dataDir, slug) {
  if (!SLUG.test(slug)) return undefined; // the slug can never contain '/', '.' or '..'
  return path.join(dataDir, 'souls', `${slug}.md`);
}

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

function nonNegativeInt(value, fallback) {
  if (value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

function createServer({ dataDir = DEFAULT_DATA } = {}) {
  const agents = loadAgents(dataDir);
  const byId = new Map(agents.map(a => [a.id, a]));
  return http.createServer((req, res) => {
    let url;
    try { url = new URL(req.url, `http://${HOST}`); } catch { return sendJson(res, 400, { message: 'Bad request' }); }
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'agents' || parts.length > 3 || (parts.length === 3 && parts[2] !== 'soul')) {
      return sendJson(res, 404, { message: `Route '${req.method} ${url.pathname}' not found` });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { message: `Method ${req.method} not allowed` });

    if (parts.length === 1) {
      const skip = nonNegativeInt(url.searchParams.get('skip'), 0);
      const limit = nonNegativeInt(url.searchParams.get('limit'), 30);
      const page = limit === 0 ? agents.slice(skip) : agents.slice(skip, skip + limit);
      return sendJson(res, 200, { agents: page, total: agents.length, skip, limit });
    }

    let raw;
    try { raw = decodeURIComponent(parts[1]); } catch { raw = parts[1]; }
    const agent = /^\d+$/.test(raw) ? byId.get(Number(raw)) : undefined;
    if (!agent) return sendJson(res, 404, { message: `Agent with id '${raw}' not found` });
    if (parts.length === 2) return sendJson(res, 200, agent);

    const file = soulPath(dataDir, agent.slug);
    let bytes;
    try { bytes = file && fs.readFileSync(file); } catch { bytes = undefined; }
    if (!bytes) return sendJson(res, 404, { message: `Soul for agent '${raw}' not found` });
    res.writeHead(200, { 'content-type': 'text/markdown; charset=utf-8', 'content-length': bytes.length });
    res.end(req.method === 'HEAD' ? undefined : bytes);
  });
}

module.exports = { createServer, loadAgents, DEFAULT_PORT, HOST };

if (require.main === module) {
  const port = Number(process.env.PORT || DEFAULT_PORT);
  const server = createServer({ dataDir: process.env.MOCK_AGENTS_DATA || DEFAULT_DATA });
  server.listen(port, HOST, () => {
    const address = server.address();
    console.log(`mock-agents API listening on http://${address.address}:${address.port}`);
  });
}
