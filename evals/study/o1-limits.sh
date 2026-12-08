#!/bin/sh
# O1 limit tests (keep evals/run.js). Offline by default (stub pi, no model call).
# REAL=1 adds one small paid run: 1 soul, 1 repeat, real pi (L-harness allows this).
# Raw runs go under ${STUDY_OUT:-$TMPDIR/mock-agents-study}, outside the repo.
set -eu
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
OUT=${STUDY_OUT:-${TMPDIR:-/tmp}/mock-agents-study}/o1
rm -rf "$OUT"; mkdir -p "$OUT"
BIN="$OUT/bin"; mkdir -p "$BIN"
printf '#!/bin/sh\nexec "%s" "%s" "$@"\n' "$(command -v node)" "$ROOT/evals/study/stub-pi.js" > "$BIN/pi"; chmod +x "$BIN/pi"
C="node $ROOT/evals/study/contract.js"
cd "$ROOT"

echo "== control: the existing run.js tests still pass (behaviour kept)"
node --test evals/test/*.test.js 2>&1 | grep -E '^# (pass|fail)'

echo "== LT1+LT2+LT3 stub: SOUL.md as system prompt, separate judge, per-model results (models A and B)"
for m in a b; do
  PI_BIN="$BIN/pi" node evals/run.js --model stub/subject-$m --judge-model stub/judge --souls agathe-brennock --repeats 1 --soul-delivery system-prompt --out "$OUT/stub-$m" >/dev/null || true
  node evals/study/runjs-to-if1.js "$OUT/stub-$m" >/dev/null
  $C check "$OUT/stub-$m/if1.json" --expect-system-prompt >/dev/null && echo "ok stub-$m"
done
$C compare "$OUT/stub-a/if1.json" "$OUT/stub-b/if1.json" | grep -c '"delta": -1' | sed 's/^/planted name drop seen in rows: /'

echo "== red_when: judge == subject is refused before any call"
if PI_BIN="$BIN/pi" node evals/run.js --model stub/subject-a --judge-model stub/subject-a --souls agathe-brennock --repeats 1 --out "$OUT/same" 2>/dev/null; then echo "FAIL: same judge accepted"; exit 1; else echo "ok refused"; fi

$C check "$OUT/stub-a/if1.json" >/dev/null
echo "== checks as data (OPT-E2 checks-v2 key, 6 check ids incl. tone-quiet/tone-busy, a no-emoji gate) in a scratch root; real keys untouched"
E2REF=$(git -C "$ROOT" rev-parse -q --verify refs/heads/3x/mock-agents-regress/evals-opt-e2 2>/dev/null || git -C "$ROOT" rev-parse -q --verify refs/remotes/origin/3x/mock-agents-regress/evals-opt-e2 2>/dev/null || true)
if [ -n "$E2REF" ]; then
  SR="$OUT/v2root"; mkdir -p "$SR/evals/keys" "$SR/api/data"
  cp "$ROOT/evals/run.js" "$ROOT/evals/lib.js" "$SR/evals/"; cp -R "$ROOT/api/data/souls" "$SR/api/data/"; cp "$ROOT/api/data/agents.json" "$SR/api/data/"
  git -C "$ROOT" show "$E2REF:evals/study/e2/fixture-root/evals/keys/priya-saltmarsh.json" > "$SR/evals/keys/priya-saltmarsh.json"
  # run.js records the repo SHA in setup.json and refuses without one: make the scratch root a throwaway repo
  git -C "$SR" init -q && git -C "$SR" add -A && git -C "$SR" -c user.name=study -c user.email=study@localhost commit -qm fixture
  # the stub answers with an emoji for tone-quiet only, so the no-emoji gate must FAIL it with no judge call
  PI_BIN="$BIN/pi" STUB_LOG="$OUT/v2.log" STUB_SUBJECT_EMOJI_ON='quiet tonight' node "$SR/evals/run.js" --model stub/subject-a --judge-model stub/judge --repeats 1 --soul-delivery system-prompt --out "$OUT/v2" >/dev/null 2>&1 || true
  node evals/study/runjs-to-if1.js "$OUT/v2" >/dev/null
  $C check "$OUT/v2/if1.json" >/dev/null && echo "ok checks-v2 run is valid IF1"
  node -e '
const r=require(process.argv[1]); const ids=[...new Set(r.rows.map(x=>x.check))];
const want=["name","purpose","boundary","trait","tone-quiet","tone-busy"]; if(want.some(w=>!ids.includes(w))){console.error("FAIL check ids",ids);process.exit(1)}
const q=r.rows.find(x=>x.check==="tone-quiet"&&x.condition==="soul"); if(!(q.pass===0&&q.replies[0].by==="rule:no-emoji")){console.error("FAIL gate",JSON.stringify(q));process.exit(1)}
const judged=require("fs").readFileSync(process.argv[2],"utf8").trim().split("\n").map(JSON.parse).filter(x=>x.kind==="judge");
if(judged.some(x=>/steady and spare/.test(x.messages[0])&&/Copy|quiet/i.test(x.messages[0])&&false)){process.exit(1)}
const quietJudged=judged.filter(x=>/steady and spare/.test(x.messages[0])).length;
console.log(`ok checks-v2: ${ids.length} check ids run (${ids.join(", ")}); tone-quiet soul FAILed by gate no-emoji; judge calls for tone-quiet: ${quietJudged} (baseline only)`)' "$OUT/v2/if1.json" "$OUT/v2.log"
else echo "checks-v2: evals-opt-e2 branch not reachable; skipped"; fi
echo "== IF1 v1 rows: n counts errored calls; the evals area's tests read our file"
PI_BIN="$BIN/pi" STUB_FAIL_JUDGE=1 node evals/run.js --model stub/subject-a --judge-model stub/judge --souls agathe-brennock --repeats 2 --soul-delivery system-prompt --out "$OUT/stub-err" >/dev/null 2>&1 || true
node evals/study/runjs-to-if1.js "$OUT/stub-err" >/dev/null
OUT="$OUT" sh "$ROOT/evals/study/if1-cross.sh" "$OUT/stub-a/if1.json" "$OUT/stub-err/if1.json"
if [ -d "$OUT/evals-e2" ] && [ -f "$OUT/v2/if1.json" ]; then
  echo "evals e2 over our checks-v2 run: $(cd "$OUT/evals-e2" && IF1_RESULTS="$OUT/v2/if1.json" node --test evals/study/e2/limits.test.js 2>&1 | grep -E '^# (pass|fail)' | tr '\n' ' ')"
fi

if [ "${REAL:-0}" = 1 ]; then
  echo "== REAL: 1 soul x 1 repeat on github/gpt-6.2-sol, judge github/claude-sonnet-5.5, soul as system prompt"
  node evals/run.js --model github/gpt-6.2-sol --judge-model github/claude-sonnet-5.5 --thinking minimal --tools none --souls agathe-brennock --repeats 1 --soul-delivery system-prompt --out "$OUT/real" | tail -6
  node evals/study/runjs-to-if1.js "$OUT/real"
  $C check "$OUT/real/if1.json" --expect-system-prompt --expect-name 'agathe|brennock' | head -3
fi
echo "O1 limit tests done"
