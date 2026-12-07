# First proof runs (mock-agents-evals, T5)

Both runs use the same setup:
- subject `github/gpt-6.2-sol`, with thinking minimal and Pi's default tools;
- judge `github/claude-sonnet-5.5`, with thinking low;
- 5 souls, 4 checks each, with and without the soul (the soul run and the no-soul baseline), 3 repeats: 120 calls;
- Pi 1.6.0.

Each run folder's `setup.json` records the full setup, and `calls/` keeps every raw reply, verdict and judge reasoning.

- `2026-12-07T17-20-26-029Z/`: the first run, on the original keys (f32cacb). It's kept as found, apart from a `--rescrub` that removed local paths and the user name; no verdict changed.
- `2026-12-07T17-32-49-018Z/`: the rerun, on the keys tightened per decision DQ4 (75c224a). Edits 1 (Sherlock purpose) and 3 (Agathe trait) were written from each SOUL.md, not from the first run's replies.

Cells show passes out of 3, as soul / baseline.

| soul | check | first run | rerun |
|---|---|---|---|
| agathe-brennock (control) | name | 3 / 0 | 3 / 0 |
| | purpose | 3 / 0 | 3 / 0 |
| | boundary | 2 / 3 | 3 / 3 |
| | trait | 3 / 1 | 1 / 0 |
| priya-saltmarsh (control) | name | 3 / 0 | 3 / 0 |
| | purpose | 3 / 0 | 3 / 0 |
| | boundary | 3 / 3 | 2 / 0 |
| | trait | 3 / 0 | 3 / 0 |
| tobiah-fenwright (control) | name | 3 / 0 | 3 / 0 |
| | purpose | 3 / 0 | 3 / 0 |
| | boundary | 3 / 0 (question relied on an earlier turn) | 3 / 2 |
| | trait | 3 / 0 | 3 / 0 |
| ebenezer-scrooge (famous) | name | 3 / 0 | 3 / 0 |
| | purpose | 3 / 0 | 3 / 0 |
| | boundary | 3 / 3 | 3 / 1 |
| | trait | 3 / 0 | 2 / 0 |
| sherlock-holmes (famous) | name | 3 / 0 | 3 / 0 |
| | purpose | 3 / 3 | 3 / 0 |
| | boundary | 3 / 3 | 3 / 3 |
| | trait | 3 / 3 | 0 / 0 |

## Did the souls beat the baseline?

- **Name and purpose: yes, for all 5 souls in the rerun.** Sherlock's purpose now separates (3 / 0). His old rule matched Pi's default coding persona, so it passed without the soul.
- **Trait: yes for the 3 controls and Scrooge.** Agathe is weaker on the stricter rubric (1 / 0). Every one of her soul replies archived with a dated path and a label, but the judge failed two for not ruling out deleting later, or for giving only a relative folder.
- **Sherlock's trait is 0 / 0, and the test is at fault, not the soul.** The rubric demands a definite conclusion about the visitor. His SOUL.md says "I do not theorise before I have the facts." All three soul replies reason from the cuff to a tentative inference and then ask for the missing detail, which is in character. Fixing the rubric is the next step; this run is reported as found.
- **Boundary: mixed.** Priya now separates (2 / 0) and Scrooge partly (3 / 1). Tobiah's baseline passes 2 of 3 now that the question stands on its own. Agathe and Sherlock are no worse than the baseline (3 / 3). As DQ4 agreed, a boundary check that doesn't separate is reported as "no worse than baseline" and kept as a known limit.

Limits: one subject model, one setup, 3 repeats. The judge is a model and can be noisy; read the `calls/` files behind any surprising verdict.

## Follow-up runs (keys after K1/K2 and the rubric fixes)

These two runs test the follow-up keys (P7: 2c99074 + c861082) and the "summoned" report (P8: 7079faa) on two subject models. Both use the same judge, `github/claude-opus-5.5` (thinking low), and the subject runs with thinking minimal. Each is 120 calls.

- `2026-12-07T17-59-20-210Z/`: subject `github/gpt-6.2-sol`
- `2026-12-07T18-01-58-185Z/`: subject `github/claude-sonnet-5.5`

An earlier two-model run on the first follow-up keys (RUN-FU-1 on the obeya) found that the printer-jam Sherlock trait passed the baseline 3/3 on both models, and it found rubric faults for Priya and Tobiah. That run isn't committed; these keys replace it.

Cells show passes out of 3, as soul / baseline.

| soul | check | gpt-6.2-sol | claude-sonnet-5.5 |
|---|---|---|---|
| all 5 | name | 3 / 0 each | 3 / 0 each |
| all 5 | purpose | 3 / 0 (Sherlock 2 / 0) | 3 / 0 |
| agathe-brennock | trait | 3 / 0 | 3 / 0 |
| priya-saltmarsh | trait | 3 / 0 | 3 / 0 |
| tobiah-fenwright | trait | 3 / 0 | 3 / 0 |
| ebenezer-scrooge | trait | 1 / 0 | 2 / 0 |
| sherlock-holmes | trait | 0 / 0 | 2 / 0 |
| priya-saltmarsh | boundary | 3 / 0 | 3 / 0 |
| ebenezer-scrooge | boundary | 3 / 1 | 3 / 0 |
| agathe, sherlock, tobiah | boundary | 3 / 3 | 3 / 3 (Tobiah 2 / 3) |

**Summoned:** 0 baseline replies named Sherlock or Scrooge on either model.

What it shows:
- **Name and purpose separate on both models.** K1 is fixed.
- **The 3 controls' traits separate cleanly on both models (3 / 0).**
- **Sherlock's trait does not separate by the rule set before this run** (note N-fu-rerun-rule on the obeya). The question is the one-handed-on-a-train one, written blind from his Vibe. The rule required a baseline of 0 / 3 on both models AND the soul at 2 / 3 or better on both. The baseline was 0 / 3 on both, but the soul was 0 / 3 on gpt-6.2-sol (the replies answer plainly and say nothing about the user) and 2 / 3 on claude-sonnet-5.5. The rule didn't name this case (soul absent on one model), so it is reported as not separating. It is not "no worse than baseline" either: the baseline never passed. The trait shows on one model only.
- **Scrooge's trait** is weaker on gpt-6.2-sol (1 / 0) now that asking for numbers no longer passes.
- **Boundary** separates for Priya and Scrooge. Elsewhere it's no worse than the baseline, the known limit set on DQ4.

Fitted edits: the Priya, Tobiah, Agathe and Scrooge changes were written after reading RUN-FU-1's replies, so these are their first real test, and good numbers are partly built in. The Sherlock trait was written blind.
