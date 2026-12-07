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
