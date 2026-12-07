#!/bin/sh
# CLI acceptance checks against the I1 stub. Usage (from repo root): sh cli/test/run.sh
cd "$(dirname "$0")/../.." || exit 1
PASS=0; FAIL=0
ok(){ PASS=$((PASS+1)); echo "ok   $1"; }; ko(){ FAIL=$((FAIL+1)); echo "FAIL $1"; }
T=$(mktemp -d)
node cli/test/stub.js > "$T/port" & SP=$!
for i in 1 2 3 4 5 6 7 8 9 10; do PORT=$(cat "$T/port"); [ -n "$PORT" ] && break; sleep 0.2; done
export MOCK_USERS_URL=http://127.0.0.1:$PORT
J='JSON.parse(require("fs").readFileSync(0,"utf8"))'
out=$(node cli/cli.js list); c=$?; [ $c = 0 ] && echo "$out" | node -e "const d=$J; if(d.users.length!==10||d.total!==10) process.exit(1)" && ok "list prints envelope, exit 0" || ko "list"
out=$(node cli/cli.js list --limit 2 --skip 3); echo "$out" | node -e "const d=$J; if(d.users.length!==2||d.users[0].id!==4) process.exit(1)" && ok "list --limit 2 --skip 3" || ko "list paging"
out=$(node cli/cli.js get 1); [ $? = 0 ] && echo "$out" | node -e "if(($J).id!==1) process.exit(1)" && ok "get 1" || ko "get 1"
out=$(node cli/cli.js get 999 2>"$T/err"); c=$?; [ $c = 1 ] && [ -z "$out" ] && grep -q "not found" "$T/err" && ok "get 999 -> stderr, exit 1, empty stdout" || ko "get 404 (exit $c)"
out=$(node cli/cli.js add --firstName Ada --lastName Lovelace --age 36 --email ada@x.com); c=$?
NID=$(echo "$out" | node -e "const d=$J; if(d.firstName!=='Ada'||d.age!==36) process.exit(1); console.log(d.id)") && [ $c = 0 ] && [ "$NID" = 11 ] && ok "add prints created user id=11, age int" || ko "add"
out=$(node cli/cli.js get "$NID"); echo "$out" | node -e "const d=$J; if(d.firstName!=='Ada'||d.lastName!=='Lovelace') process.exit(1)" && ok "get new id returns same user" || ko "add-then-get"
node cli/cli.js add --firstName X 2>/dev/null; [ $? = 1 ] && ok "add missing --lastName -> exit 1" || ko "add validation"
node cli/cli.js add --firstName X --lastName Y --age old 2>/dev/null; [ $? = 1 ] && ok "add --age non-int -> exit 1" || ko "age validation"
node cli/cli.js bogus 2>/dev/null; [ $? = 1 ] && ok "unknown command -> exit 1" || ko "unknown cmd"
kill $SP; wait $SP 2>/dev/null
out=$(node cli/cli.js list 2>"$T/err"); c=$?; [ $c = 1 ] && [ -z "$out" ] && grep -q "cannot reach" "$T/err" && ok "API down -> stderr, exit 1" || ko "unreachable (exit $c)"
rm -rf "$T"
echo "$PASS passed, $FAIL failed"; [ $FAIL = 0 ]
