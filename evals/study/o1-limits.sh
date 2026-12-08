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
echo "== IF1 v1 rows: n counts errored calls; the evals area's tests read our file"
PI_BIN="$BIN/pi" STUB_FAIL_JUDGE=1 node evals/run.js --model stub/subject-a --judge-model stub/judge --souls agathe-brennock --repeats 2 --soul-delivery system-prompt --out "$OUT/stub-err" >/dev/null 2>&1 || true
node evals/study/runjs-to-if1.js "$OUT/stub-err" >/dev/null
OUT="$OUT" sh "$ROOT/evals/study/if1-cross.sh" "$OUT/stub-a/if1.json" "$OUT/stub-err/if1.json"

if [ "${REAL:-0}" = 1 ]; then
  echo "== REAL: 1 soul x 1 repeat on github/gpt-6.2-sol, judge github/claude-sonnet-5.5, soul as system prompt"
  node evals/run.js --model github/gpt-6.2-sol --judge-model github/claude-sonnet-5.5 --thinking minimal --tools none --souls agathe-brennock --repeats 1 --soul-delivery system-prompt --out "$OUT/real" | tail -6
  node evals/study/runjs-to-if1.js "$OUT/real"
  $C check "$OUT/real/if1.json" --expect-system-prompt --expect-name 'agathe|brennock' | head -3
fi
echo "O1 limit tests done"
