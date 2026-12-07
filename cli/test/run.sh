#!/bin/sh
# CLI acceptance checks against the I1 stub. Usage (from repo root): sh cli/test/run.sh
cd "$(dirname "$0")/../.." || exit 1
PASS=0; FAIL=0
ok(){ PASS=$((PASS+1)); echo "ok   $1"; }; ko(){ FAIL=$((FAIL+1)); echo "FAIL $1"; }
T=$(mktemp -d)
# If MOCK_USERS_URL is set, test that server (e.g. the real api/); otherwise start the I1 stub.
SP=
if [ -z "$MOCK_USERS_URL" ]; then
  node cli/test/stub.js > "$T/port" & SP=$!
  for i in 1 2 3 4 5 6 7 8 9 10; do PORT=$(cat "$T/port"); [ -n "$PORT" ] && break; sleep 0.2; done
  export MOCK_USERS_URL=http://127.0.0.1:$PORT
fi
echo "testing against $MOCK_USERS_URL"
J='JSON.parse(require("fs").readFileSync(0,"utf8"))'
out=$(node cli/cli.js list); c=$?; [ $c = 0 ] && echo "$out" | node -e "const d=$J; if(!Array.isArray(d.users)||d.users.length<10||typeof d.total!==\"number\") process.exit(1)" && ok "list prints envelope (>=10 users), exit 0" || ko "list"
out=$(node cli/cli.js list --limit 2 --skip 3); echo "$out" | node -e "const d=$J; if(d.users.length!==2||d.users[0].id!==4) process.exit(1)" && ok "list --limit 2 --skip 3" || ko "list paging"
out=$(node cli/cli.js get 1); [ $? = 0 ] && echo "$out" | node -e "if(($J).id!==1) process.exit(1)" && ok "get 1" || ko "get 1"
out=$(node cli/cli.js get 999 2>"$T/err"); c=$?; [ $c = 1 ] && [ -z "$out" ] && grep -q "not found" "$T/err" && ok "get 999 -> stderr, exit 1, empty stdout" || ko "get 404 (exit $c)"
MAX=$(node cli/cli.js list --limit 0 | node -e "const d=$J; console.log(Math.max(...d.users.map(u=>u.id)))")
out=$(node cli/cli.js add --firstName Ada --lastName Lovelace --age 36 --email ada@x.com); c=$?
NID=$(echo "$out" | node -e "const d=$J; if(d.firstName!=='Ada'||d.age!==36) process.exit(1); console.log(d.id)") && [ $c = 0 ] && [ "$NID" = $((MAX+1)) ] && ok "add prints created user id=max+1 ($NID), age int" || ko "add"
out=$(node cli/cli.js get "$NID"); echo "$out" | node -e "const d=$J; if(d.firstName!=='Ada'||d.lastName!=='Lovelace') process.exit(1)" && ok "get new id returns same user" || ko "add-then-get"
node cli/cli.js add --firstName X 2>/dev/null; [ $? = 1 ] && ok "add missing --lastName -> exit 1" || ko "add validation"
node cli/cli.js add --firstName X --lastName Y --age old 2>/dev/null; [ $? = 1 ] && ok "add --age non-int -> exit 1" || ko "age validation"
node cli/cli.js bogus 2>/dev/null; [ $? = 1 ] && ok "unknown command -> exit 1" || ko "unknown cmd"
[ -n "$SP" ] && { kill $SP; wait $SP 2>/dev/null; }
# R-port-3000: a non-I1 server (HTML) on the URL -> one-line clear error, no body dump, exit 1
node -e 'const s=require("http").createServer((q,r)=>{r.writeHead(404,{"Content-Type":"text/html"});r.end("<!DOCTYPE html><title>Grafana</title>")}).listen(0,"127.0.0.1",()=>console.log(s.address().port))' > "$T/hport" & HP=$!
for i in 1 2 3 4 5 6 7 8 9 10; do HPORT=$(cat "$T/hport"); [ -n "$HPORT" ] && break; sleep 0.2; done
out=$(MOCK_USERS_URL=http://127.0.0.1:$HPORT node cli/cli.js get 1 2>"$T/err"); c=$?
[ $c = 1 ] && [ -z "$out" ] && grep -q "not the mock-users API" "$T/err" && ! grep -q "<" "$T/err" && [ $(wc -l < "$T/err") = 1 ] && ok "non-JSON server -> one-line error, no HTML, exit 1" || ko "non-JSON server (exit $c)"
kill $HP; wait $HP 2>/dev/null
out=$(MOCK_USERS_URL=http://127.0.0.1:1 node cli/cli.js list 2>"$T/err"); c=$?; [ $c = 1 ] && [ -z "$out" ] && grep -q "cannot reach" "$T/err" && ok "API down -> stderr, exit 1" || ko "unreachable (exit $c)"
# Default URL (I1 v2): with MOCK_USERS_URL unset the CLI must use http://127.0.0.1:3999.
# A stub is bound on :3999 if it is free; if not (e.g. the real API runs there), the error/output must still name :3999 or succeed.
PORT=3999 node cli/test/stub.js > "$T/dport" 2>/dev/null & DP=$!; sleep 0.5
out=$(env -u MOCK_USERS_URL node cli/cli.js get 1 2>"$T/err"); c=$?
if [ -s "$T/dport" ]; then
  [ $c = 0 ] && echo "$out" | node -e "if(($J).id!==1) process.exit(1)" && ok "default URL is 127.0.0.1:3999 (stub bound there)" || ko "default URL (exit $c)"
else
  { [ $c = 0 ] || grep -q "127.0.0.1:3999" "$T/err"; } && ok "default URL is 127.0.0.1:3999 (port busy; answered or named in error)" || ko "default URL (exit $c)"
fi
kill $DP 2>/dev/null; wait $DP 2>/dev/null
rm -rf "$T"
echo "$PASS passed, $FAIL failed"; [ $FAIL = 0 ]
