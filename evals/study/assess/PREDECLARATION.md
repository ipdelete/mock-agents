# Assessment predeclaration (draft, study stage)

Written before any replay grade exists. Changing it after any replay result is seen makes it a new, labelled version.

## Sample (frozen before scoring)

- Source: the committed December 8 IF1 runs (`evals/runs/2026-12-08-{ref-1,ref-2}-opus-5.5`, `-cand-gpt-6.2-sol`), read only.
- Unit: one stored reply = one sample, id `<run>/<soul>/<check>/<condition>/r<repeat>`; `input_hash` = sha256 of the exact reply text plus the rubric text the grader sees.
- Frame: judge-graded rows only (tone, boundary, trait). Rule-graded rows (name, purpose) and gate-only results are excluded: nothing to replay.
- Strata: soul x check x model x condition. Selection is a seeded hash order within each stratum. It reads ids and stratum fields only, never verdicts, reasoning or scores (`freezeSample` refuses those fields).
- Size: to be fixed with replay's budget. The default proposal is all 300 judged soul-condition replies from the three runs (no subsampling), and baseline replies in a separate stratum if budget allows.
- The manifest is hashed when frozen, and the analysis refuses an edited manifest.

## Metrics (per grader; historical and new grades never pooled)

- **T1 completeness:** per pass, graded + errors + missing = n. Errors and missing rows are reported and never counted as passes. Any input-hash mismatch refuses the analysis.
- **T3 repeatability:** flips between each pair of passes on samples valid in both, as k/n with a 95% Wilson interval. Excluded pairs are counted. Score variation is reported separately where a grader gives scores. 0 flips is reported with its upper bound, never as determinism.
- **T2 timing:** median and p90 wall-clock per grade, cold and warm separately, on successes, with attempts and failures counted. Graders are compared only when the workload (same samples) and the concurrency match; otherwise the result is flagged unmatched.
- **Agreement:**
  - candidate vs incumbent replay (new grades), and incumbent replay vs its historical December 8 verdicts;
  - reported as agreement rate, Cohen's kappa and a Wilson interval;
  - labelled "agreement only, not correctness".
- **Fitted probes:** all 10 tone probes are fitted (DQ-e-labels in mock-agents-regress). Every metric is reported per label stratum (fitted tone vs held-out boundary/trait), never only pooled.
- **T4 voice:** measured only with independent human labels that are blinded to grader output and to source model, and that carry a labeller id and provenance. Simulated, delegated, incumbent-derived or unblinded labels are recorded as rejected. With none usable: **voice validity inconclusive**.

## Stop and decision rules (before any score)

- A candidate is ruled out on engineering grounds if any of these hold:
  - its flip rate's lower bound exceeds the incumbent's upper bound;
  - its error rate exceeds 5%;
  - its matched warm median is not lower than the incumbent's.
- No result advances a grader on voice without human labels.
- The analysis states what it can't show: edit-loop speed, a customer latency budget, generalisation beyond the fitted probes.
