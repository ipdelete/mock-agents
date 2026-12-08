#!/bin/sh
# Shared IF1 v1 cross-check, sourced at the end of each oN-limits.sh with $OUT and an if1.json from the stub-a run.
#   $1 = an IF1 file from a normal stub run; $2 = an IF1 file from a run with STUB_FAIL_JUDGE=1 (every judge call errors)
# 1) the contract accepts both; in the failed run, judged rows have error = n, pass = 0, replies carry the error text.
# 2) if the evals area's E1/E2 prototypes are reachable as git objects (branches 3x/mock-agents-regress/evals-opt-e1|e2),
#    their limit tests are run over our rows through IF1_RESULTS (a rows array).
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
node "$ROOT/evals/study/contract.js" check "$1" >/dev/null && echo "ok IF1 v1 rows (normal run)"
node "$ROOT/evals/study/contract.js" check "$2" --allow-no-judge >/dev/null && echo "ok IF1 v1 rows (judge errors)"
node -e '
const r=require(process.argv[1]); const j=r.rows.filter(x=>x.replies.some(y=>y.by==="judge"||y.verdict===null)&&["boundary","trait"].includes(x.check));
const bad=j.filter(x=>!(x.pass===0&&x.error===x.n&&x.n>0&&x.replies.every(y=>y.verdict===null&&y.error)));
if(!j.length||bad.length){console.error("FAIL errored judge rows:",JSON.stringify(bad.slice(0,2)));process.exit(1)}
console.log(`ok errored calls: ${j.length} judged rows have error = n, pass = 0, each reply keeps its error text`)' "$2"
node -e 'const r=require(process.argv[1]);require("fs").writeFileSync(process.argv[2],JSON.stringify(r.rows))' "$1" "$OUT/rows.json"
node -e 'const r=require(process.argv[1]);require("fs").writeFileSync(process.argv[2],JSON.stringify(r.rows))' "$2" "$OUT/rows-err.json"
for e in e1 e2; do
  b=3x/mock-agents-regress/evals-opt-$e
  ref=$(git -C "$ROOT" rev-parse -q --verify "refs/heads/$b" 2>/dev/null || git -C "$ROOT" rev-parse -q --verify "refs/remotes/origin/$b" 2>/dev/null || true)
  if [ -n "$ref" ]; then
    d="$OUT/evals-$e"; rm -rf "$d"; mkdir -p "$d"; git -C "$ROOT" archive "$ref" evals/study evals/keys api/data | tar -x -C "$d"
    for rows in rows rows-err; do
      res=$(cd "$d" && IF1_RESULTS="$( [ $rows = rows ] && echo "$1" || echo "$2")" node --test "evals/study/$e/limits.test.js" 2>&1 | grep -E '^# (pass|fail)' | tr '\n' ' ')
      echo "evals $e @ $(git -C "$ROOT" rev-parse --short "$ref") over our $rows: $res"
    done
  else echo "evals $e: branch $b not reachable here; skipped"; fi
done
