#!/usr/bin/env bash
# End-to-end check of the real API process against interface I1 v1.
# Usage (from the repo root): bash api/check.sh     Needs: node, curl. Main checks use PORT (default 3998);
# a final step starts the server with PORT unset and expects the I1 v2 default 3999.
set -u
PORT="${PORT:-3998}"
B="http://127.0.0.1:$PORT"
pass=0; fail=0
ok() { echo "PASS $*"; pass=$((pass+1)); }
no() { echo "FAIL $*"; fail=$((fail+1)); }
expect() { if [ "$2" = "$3" ]; then ok "$1 ($3)"; else no "$1: expected [$2] got [$3]"; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

PORT="$PORT" node api/server.js >/tmp/mock-users-api.$$.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null; rm -f /tmp/mock-users-api.$$.log' EXIT
for _ in $(seq 1 50); do curl -s -o /dev/null "$B/users" && break; sleep 0.1; done

expect "startup line" "mock-users API listening on http://127.0.0.1:$PORT" "$(head -1 /tmp/mock-users-api.$$.log)"
expect "GET /users" 200 "$(code "$B/users")"
expect "envelope keys" '["users","total","skip","limit"]' "$(curl -s "$B/users" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify(Object.keys(JSON.parse(s)))))')"
expect "default page" '30 0 12 12' "$(curl -s "$B/users" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const b=JSON.parse(s);console.log(b.limit,b.skip,b.total,b.users.length)})')"
expect "limit=2&skip=1 ids" '[2,3]' "$(curl -s "$B/users?limit=2&skip=1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.stringify(JSON.parse(s).users.map(u=>u.id))))')"
expect "GET /users/1 name" 'Emily Johnson' "$(curl -s "$B/users/1" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const u=JSON.parse(s);console.log(u.firstName,u.lastName)})')"
expect "unknown id 404" 404 "$(code "$B/users/999")"
expect "unknown id message" "{\"message\":\"User with id '999' not found\"}" "$(curl -s "$B/users/999")"
expect "non-integer id 404" 404 "$(code "$B/users/abc")"
added="$(curl -s -X POST -H 'content-type: application/json' -d '{"firstName":"Ada","lastName":"Lovelace","age":36}' "$B/users/add")"
expect "POST /users/add new id" 13 "$(echo "$added" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).id))')"
expect "GET added user equals POST body" "$added" "$(curl -s "$B/users/13")"
expect "total grew" 13 "$(curl -s "$B/users" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).total))')"
expect "bad JSON 400" 400 "$(code -X POST -H 'content-type: application/json' -d '{bad' "$B/users/add")"
expect "unknown route 404" 404 "$(code "$B/products")"
# Bound only to loopback: not reachable on another local address, if one exists.
other="$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}')"
if [ -n "$other" ]; then expect "not reachable on $other" 000 "$(code --max-time 2 "http://$other:$PORT/users")"; else echo "SKIP no non-loopback address to test"; fi

kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
PORT="$PORT" node api/server.js >/dev/null 2>&1 &
pid=$!
for _ in $(seq 1 50); do curl -s -o /dev/null "$B/users" && break; sleep 0.1; done
expect "after restart: added user gone (memory only)" 404 "$(code "$B/users/13")"
kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null

# I1 v2: with PORT unset the server listens on the default 3999 (skipped if 3999 is busy).
if node -e "require('node:net').createServer().once('error',()=>process.exit(1)).listen(3999,'127.0.0.1',function(){this.close()})"; then
  env -u PORT node api/server.js >/tmp/mock-users-api-default.$$.log 2>&1 &
  pid=$!
  for _ in $(seq 1 50); do curl -s -o /dev/null "http://127.0.0.1:3999/users" && break; sleep 0.1; done
  expect "PORT unset -> default 3999" "mock-users API listening on http://127.0.0.1:3999" "$(head -1 /tmp/mock-users-api-default.$$.log)"
  rm -f /tmp/mock-users-api-default.$$.log
else
  echo "SKIP default-port check: 3999 is in use"
fi
echo "RESULT pass=$pass fail=$fail"
[ "$fail" -eq 0 ]
