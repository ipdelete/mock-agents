# Clef question-format check: what it can and cannot show

This is an **opt-in engineering check**. It is not the default grader, it does not change the regression rule, and it does not touch any soul file.

- **No voice validity.** None of the pairs has an independent human judgment.
  - The crafted controls carry the author's *synthetic expectations* (worse, both bad, better, tie). Those are not reader or editor judgments.
  - The committed repo excerpts carry **no label at all**. Their December 8 judge verdicts are kept only as provenance: that judge was itself a model, scoring a *fitted* probe.
  - A result here can rule a question format out on engineering grounds (order instability, a false KEEP on a control). It cannot show that a format tracks a reader's sense of voice.
- **Standalone is the comparator, not an adopted rule.** On the frozen study's controls (RUN-clef-controls-v1), no format beat it. Relative preference kept a pair where both replies were bad (B2). The acceptability gate deferred that case rather than recognising both replies as unacceptable.
- **DEFER is not a correct catch.** A deferral means the format could not decide (an order flip, a tie, a missing call). It is never counted as detecting a regression.
- **Order matters.** Every pair is asked in both presentation orders. Raw and KEEP-changing order disagreements are reported separately. A one-order answer is not a decision.
- **Repo excerpts compare models, not edits.** They pair an opus-5.5 reply ("before") with a gpt-6.2-sol reply ("after") to the same question. That shows how the formats treat a real voice drift. It is not an instruction edit, and it is not evidence that an edit improved anything.
- **Anchors.** The crafted anchors are substitutes, not editor-approved. For repo excerpts, the anchored format's only example is the soul's own Vibe paragraph.
- **Exact ties defer; near-ties only warn.** Clef returns a probability for each choice.
  - **Exact tie:** the top two probabilities are equal. The reported choice then comes from the classifier's tie-break, not from a preference. The raw choice and probabilities stay in `rows.json`, but the call is not used as a decision input: every action that reads it DEFERs. That includes the gate when either its preference or its anchored input is tied. Exact ties are listed in the output.
  - **Near-tie:** the top two are within 0.01 but not equal. This is a warning only, and the choice still decides.
  - In the first live rehearsal (04d66db), the only choice that differed from the frozen study was an exact tie: crafted R1, anchored, "after" order (A = B = 0.2961). Before this rule, the tie-break made anchored KEEP a worse edit. It now DEFERs.
- **Diagnostics never decide.** The reference-cue, trait-target and across-turns probes run in the same runner on named crafted cases. They are reported beside the decisions and never change an action.
- **Offline output is not Clef.** The default run uses a deterministic stub whose choices are derived from a hash. It checks wiring, plan size, orientation and reporting only.
- **Live scope.** `--live` calls only the local classifier `gateway-decisions/omlx/clef-flash`, through a 3x checkout's typed adapter (`THREEX_ROOT`). No paid model, no subject call, no retries.
  - Each run is capped at the plan size: 66 for the crafted set, 24 for the repo set, 90 for both. There is a hard ceiling of 96, and the run stops after 4 failed calls.
  - Unrun calls are reported as not run, and their decisions DEFER. A stopped run still writes its partial `plan.json`, `rows.json` and `report.json`, then exits with status 3.
- **Small and fitted.** 9 crafted cases and 4 repo pairs, on fitted tone probes. Nothing here generalises.
