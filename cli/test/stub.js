'use strict';
// Stub API per I1 v1, for CLI tests until api/ lands. Not the product.
const http = require('http');
const users = [];
for (let i = 1; i <= 10; i++) users.push({ id: i, firstName: 'F' + i, lastName: 'L' + i, maidenName: '', age: 20 + i, gender: 'female', email: `u${i}@x.com`, phone: '', username: 'u' + i, birthDate: '2000-1-1', image: '' });
const send = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (req.method === 'GET' && u.pathname === '/users') {
    const limit = parseInt(u.searchParams.get('limit') ?? '30', 10), skip = parseInt(u.searchParams.get('skip') ?? '0', 10);
    const page = limit === 0 ? users.slice(skip) : users.slice(skip, skip + limit);
    return send(res, 200, { users: page, total: users.length, skip, limit });
  }
  const m = u.pathname.match(/^\/users\/([^/]+)$/);
  if (req.method === 'GET' && m) {
    const id = decodeURIComponent(m[1]); const f = /^\d+$/.test(id) && users.find((x) => x.id === +id);
    return f ? send(res, 200, f) : send(res, 404, { message: `User with id '${id}' not found` });
  }
  if (req.method === 'POST' && u.pathname === '/users/add') {
    let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => {
      let body; try { body = JSON.parse(b); } catch { return send(res, 400, { message: 'Invalid JSON' }); }
      const nu = { ...body, id: Math.max(...users.map((x) => x.id)) + 1 }; users.push(nu); send(res, 201, nu);
    }); return;
  }
  send(res, 404, { message: 'not found' });
});
srv.listen(+process.env.PORT || 0, '127.0.0.1', () => console.log(srv.address().port));
