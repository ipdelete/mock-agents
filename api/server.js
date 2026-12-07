// Mock users API (interface I1 v2). Node.js standard library only; no outbound network.
// Run: node api/server.js   (listens on 127.0.0.1:${PORT:-3999})
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const HOST = '127.0.0.1';
const DEFAULT_PORT = 3999; // I1 v2 (D2-targets-green)
const FIELDS = ['firstName', 'lastName', 'maidenName', 'age', 'gender', 'email', 'phone', 'username', 'birthDate', 'image'];
const STRING_DEFAULTS = { firstName: '', lastName: '', maidenName: '', gender: '', email: '', phone: '', username: '', birthDate: '', image: '' };
const MAX_BODY = 64 * 1024;

function loadSeed(file = path.join(__dirname, 'data', 'users.json')) {
  const users = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(users)) throw new Error('seed must be an array');
  return users;
}

// A User in I1's shape: every field present, id and age integers, the rest strings.
function toUser(id, input) {
  const user = { id };
  for (const field of FIELDS) {
    if (field === 'age') {
      const age = Number(input.age);
      user.age = Number.isInteger(age) ? age : 0;
    } else {
      user[field] = input[field] === undefined || input[field] === null ? STRING_DEFAULTS[field] : String(input[field]);
    }
  }
  return user;
}

function createStore(seed) {
  const users = seed.map(u => toUser(u.id, u));
  return {
    list() { return users; },
    get(id) { return users.find(u => u.id === id); },
    add(input) {
      const id = users.reduce((max, u) => Math.max(max, u.id), 0) + 1;
      const user = toUser(id, input);
      users.push(user);
      return user;
    },
  };
}

function send(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
  res.end(text);
}

function nonNegativeInt(value, fallback) {
  if (value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('Request body too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function createServer(store) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, `http://${HOST}`);
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0] !== 'users' || parts.length > 2) return send(res, 404, { message: `Route '${req.method} ${url.pathname}' not found` });

      if (parts.length === 1) {
        if (req.method !== 'GET') return send(res, 405, { message: `Method ${req.method} not allowed` });
        const all = store.list();
        const skip = nonNegativeInt(url.searchParams.get('skip'), 0);
        const limit = nonNegativeInt(url.searchParams.get('limit'), 30);
        const users = limit === 0 ? all.slice(skip) : all.slice(skip, skip + limit);
        return send(res, 200, { users, total: all.length, skip, limit });
      }

      if (parts[1] === 'add') {
        if (req.method !== 'POST') return send(res, 405, { message: `Method ${req.method} not allowed` });
        let input;
        try { input = JSON.parse(await readBody(req)); } catch (error) {
          if (error.status === 413) return send(res, 413, { message: error.message });
          return send(res, 400, { message: 'Invalid JSON body' });
        }
        if (!input || typeof input !== 'object' || Array.isArray(input)) return send(res, 400, { message: 'Body must be a JSON object' });
        return send(res, 201, store.add(input));
      }

      if (req.method !== 'GET') return send(res, 405, { message: `Method ${req.method} not allowed` });
      const raw = decodeURIComponent(parts[1]);
      const id = /^\d+$/.test(raw) ? Number(raw) : NaN;
      const user = Number.isSafeInteger(id) ? store.get(id) : undefined;
      if (!user) return send(res, 404, { message: `User with id '${raw}' not found` });
      return send(res, 200, user);
    } catch {
      return send(res, 400, { message: 'Bad request' });
    }
  });
}

module.exports = { createServer, createStore, loadSeed, toUser, DEFAULT_PORT };

if (require.main === module) {
  const port = Number(process.env.PORT || DEFAULT_PORT);
  const server = createServer(createStore(loadSeed()));
  server.listen(port, HOST, () => {
    const address = server.address();
    console.log(`mock-users API listening on http://${address.address}:${address.port}`);
  });
}
