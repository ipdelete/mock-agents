# Assessment protocol v1 (frozen before any stored-reply grade)

Interface: I-replay-evidence v1 (N-replay-contract v1): A1 flat per-call records, bound to this frozen sample.
File: `frozen/protocol-v1.json`, made by `node evals/study/assess/freeze.js <repo-root> <out>` at the committed runs of d6bb28b (unchanged).

## Hashes

- **Frame:** the 149 judged soul-condition tone replies of `2026-12-08-{ref-1,ref-2}-opus-5.5` and `-cand-gpt-6.2-sol`. Frame hash `sha256:5acad459…`, the same as replay's manifest (P-r-ingest), reproduced independently from ids and `sha256(JSON {rubric, reply})` with rubrics from each run's own setup.json.
- **Sample manifest:** `sha256:95524f3d82069b301e2dd32133fae578be25e139b317949ee6f885e7ae17c6e0`.
- **Protocol:** `sha256:fea47367621088b3f7b93dd730bce37eb5c1d8c3da16d0df92bbe4d080db2a7a`. It binds the manifest hash, graders, passes, concurrency and stop rule.

## Sample: 60 items (the smallest stratified sample that answers the engineering screen)

- **Strata:** run (3) × soul (5) × tone check (2) = 30 strata, 2 items each, chosen by seeded hash order (seed `mock-agents-clef/assessment/v1`).
- **Score-blind:** selection sees only ids, input hashes and stratum fields; no verdict or reasoning. All tone probes are fitted (DQ-e-labels), so every item is in the fitted stratum: results describe these probes, not held-out generalisation.
- **Why 60, not 149 and not fewer:**
  - At n=60, 0 observed flips bounds the flip rate below 6.0% (95% Wilson); at n=30 the bound would be 11.4%, too loose to separate 0% from a ~10% wobble.
  - A 15% flip rate (9/60) has a lower bound of 8.1%, so it is distinguishable from the 0-flip bound.
  - Every soul, check and source model is covered twice.
  - 149 would tighten the 0-flip bound only to about 2.5%, at 2.5× the calls; that's not needed for the engineering screen (N-replay-contract: smallest stratified sample).

## Graders, passes, budget (agreed with replay, under N-replay-contract v1)

- **Graders:** `incumbent` (OR1: pi + ollama-cloud-kimi-k3.1-pro, judgePrompt, --no-tools --no-session) and `clef` (OR2: typed choice PASS/FAIL with an optional score). Versions, settings hash and cache policy are recorded per row and must not change between passes.
- **Passes:** 2. Pass 1 runs AB (incumbent then clef), pass 2 runs BA, each with a seeded shuffle of the items. Concurrency 1.
- **Budget:** 60 items × 2 graders × 2 passes = **240 grader calls** (120 incumbent, 120 clef). No subject calls. A batch that exceeds 240 calls, or retries a failed call into a grade, breaks the protocol.
- **Stop rule:** if a grader's failures plus missing rows exceed 5% of its 120 calls (more than 6), the batch stops and that is the result. Nothing is retried into a pass.

## Timing (T2)

- Latency is per call, monotonic, from grader start to a parsed result or failure.
- **cold** = the first call of each grader in each pass, after the logged idle gap. It is reported descriptively only: n=2 per grader, and provider cache isn't controlled.
- **warm** = every other call. Comparison uses **matched warm rows** only: a sample × pass graded warm by both graders. Median and p90 per grader on those rows, with failures counted beside them. The contract refuses an analysis with no matched warm rows.
- Setup differences (pi start-up ~130 ms; remote vs local model) are reported, not subtracted silently.

## Repeatability (T3) and agreement

- **Flips per grader:** pass 1 vs pass 2 on items valid in both, as k/n with a 95% Wilson interval. Excluded items are counted. Clef's score variation is reported separately. 0 flips is reported with its upper bound, not as determinism.
- **Agreement:** clef vs incumbent replay (pass 1, new grades), and incumbent replay vs historical December 8 verdicts (historical rows: source=historical, no timing, never a pass). Rate, Cohen's kappa and an interval, labelled agreement only.

## Decision rules (engineering screen; fixed now)

Clef is ruled out on engineering grounds if any holds:
- (a) its flip-rate lower bound exceeds the incumbent's upper bound;
- (b) the stop rule triggers for it;
- (c) its matched warm median is not lower than the incumbent's.

Passing all three advances nothing on voice.

## Voice (T4)

No independent, blinded human labels exist (Q-replay-human-anchor). **Voice validity: inconclusive.** Incumbent agreement, historical labels, simulated or delegated labels are not used as voice evidence.

## Can't show

An instruction edit improving voice; edit-loop speed; a customer latency budget; generalisation beyond the 10 fitted tone probes; reproduction of December 8 verdicts (pi 1.6.0 then, 1.8.0 now).

## Change control

Changing anything above after any stored-reply grade is seen makes it v2, posted with its reason. The v1 hashes stay on the obeya.
