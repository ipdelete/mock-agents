# mock-users

A tiny local API that serves mock users shaped like [dummyjson /users](https://dummyjson.com/docs/users), and a tiny CLI that uses it. Node.js only, no install step, works offline.

## Run

```sh
node api/server.js &                 # listens on 127.0.0.1:3000 (PORT=... to change)
node cli/cli.js list --limit 5
node cli/cli.js add --firstName Ada --lastName Lovelace --age 36
node cli/cli.js get 13               # the user you just added (until the API restarts)
```

If port 3000 is taken (Docker, Grafana, ...), pick another port for both:

```sh
PORT=3999 node api/server.js &
export MOCK_USERS_URL=http://127.0.0.1:3999
node cli/cli.js list
```

The CLI prints JSON on stdout. Errors go to stderr with exit code 1, so it works in scripts.

## API

- `GET /users?limit=30&skip=0` → `{users, total, skip, limit}` (`limit=0` means all)
- `GET /users/{id}` → a user, or 404 `{message}`
- `POST /users/add` (JSON body) → 201, the new user with the next id, kept in memory until restart

## Tests

```sh
node --test api/server.test.js
bash api/check.sh
PORT=3999 node api/server.js & MOCK_USERS_URL=http://127.0.0.1:3999 sh cli/test/run.sh
```
