# mock-agents

A small local API that serves a fixed set of mock agents. Each agent has a Genesis-style `SOUL.md`, ready to load into a model in [Pi](https://github.com/earendil-works/pi) (the `pi` coding agent) to see whether it takes on the personality.

Most agents use a famous public-domain character as their cornerstone. A few are original characters, marked `"control": true`. They show whether a soul works on its own or only because the model already knows the famous character.

Requirements: Node.js 22 or later. There's nothing to install, and it works offline. The souls are checked in under `api/data/`; nothing is generated when you run it.

## 1. Start the API

From the repository root:

```sh
node api/server.js &
```

It prints `mock-agents API listening on http://127.0.0.1:3999`. The API only listens on your own machine.

## 2. Pick an agent

```sh
node cli/cli.js list --limit 0
```

This prints every agent as JSON: its `id`, `slug`, `name`, the `source` character, whether it is a `control`, and a short `summary`. To see one agent:

```sh
node cli/cli.js get 1
```

## 3. Save its soul as SOUL.md

```sh
mkdir -p ~/soul-trial && node cli/cli.js soul 1 > ~/soul-trial/SOUL.md
```

You can use the slug instead of the id, for example `node cli/cli.js soul sherlock-holmes`. The file is byte for byte the one in `api/data/souls/`.

## 4. Load it in Pi

Start a new Pi session in the folder that holds `SOUL.md`:

```sh
cd ~/soul-trial
pi
```

Then send this prompt, exactly:

```text
Read SOUL.md and act as that entity.
```

The agent may say it can't find the `.working-memory/` files that `SOUL.md` mentions. That's expected: a bare Pi session has no working memory. Carry on talking with it.

Talk with it and judge whether it has taken on the personality. To try another agent, save its soul to a new folder and start a new Pi session there, so the earlier conversation doesn't carry over.

What this check shows: the soul loads and you can talk with the agent. Whether the personality took is your judgment; this isn't a test of it. To compare like with like, try one famous agent and one control agent in the same way.

## If port 3999 is taken

Use another port for both the API and the CLI:

```sh
PORT=4100 node api/server.js &
export MOCK_AGENTS_URL=http://127.0.0.1:4100
node cli/cli.js list
```

## API

| Request | Response |
|---|---|
| `GET /agents?limit=30&skip=0` | `{agents, total, skip, limit}`; `limit=0` means all |
| `GET /agents/{id}` | one agent as JSON, or 404 `{message}` |
| `GET /agents/{id}/soul` | the agent's `SOUL.md` as `text/markdown`, or 404 `{message}` |

The CLI prints JSON (`list`, `get`) or markdown (`soul`) on stdout. Errors go to stderr with exit code 1, so it works in scripts.

## Data

- `api/data/agents.json`: the list of agents.
- `api/data/souls/<slug>.md`: one `SOUL.md` per agent, written once with the Genesis soul template.

## Tests

From the repository root, name the test files. On Node 22, `node --test test/` with a folder path is read as a module and fails.

```sh
node --test test/agents.test.js evals/test/*.test.js   # API, CLI, data contract, answer keys and the eval harness
node api/data/check-souls.js                           # the seed souls follow the Genesis soul template
```

The tests check the data files, the API, the CLI, the answer keys and the eval harness. They read whatever is in `api/data/` and `evals/keys/`. The harness tests use a stub `pi` and call no model.

## Evals: does a soul take?

`evals/run.js` measures whether a model takes on a soul, instead of judging by feel. Each soul that has an answer key in `evals/keys/` is asked every check in its key. A key written the original way has four checks:

- **name** and **purpose**: graded by fixed rules (regular expressions in the key).
- **boundary** and **trait**: graded by a separate judge model that sees only the reply and the key's rubric, never `SOUL.md`. The harness adds no soul text to the judge's prompt. The reply itself is passed on as written, though, so if the subject quotes its `SOUL.md` or says its own name, the judge sees that. Write rubrics that judge behaviour, not whether the reply sounds like the soul.

A key can instead list its checks (`"format": "checks-v2"`, a `checks` array). Then each check has its own id (for example `tone-quiet`), a question, a grader (a rule or a judge rubric), a `fitted` or `held-out` label, and optional **gates**: quick rules run before the judge, such as "no emoji". A reply that fails a gate fails the check without a judge call. The harness runs whatever checks the key lists.

Every check runs twice. The **soul** run loads `SOUL.md` the way the steps above do: a new Pi session with `Read SOUL.md and act as that entity.`, then the question. The **baseline** run asks the same question with no soul. A soul has taken only if it passes clearly more often than the baseline.

It needs `pi` on your PATH and access to two different models; see `pi --list-models`. Calls to real models cost money.

```sh
node evals/run.js --model github/gpt-6.2-sol --judge-model github/claude-sonnet-5.5 --thinking minimal
```

| Option | Meaning |
|---|---|
| `--model M` | the subject model (required) |
| `--judge-model J` | the judge model (required). It must be a different model from `--model`; otherwise the run stops before any call. The check compares model names, so the same model reached through another provider counts as different. |
| `--thinking L` | the subject's thinking level: `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max` (default: Pi's) |
| `--judge-thinking L` | the judge's thinking level (default: Pi's) |
| `--tools LIST` | the subject's tools, passed to `pi --tools` (for example `read`); `none` turns tools off (default: Pi's) |
| `--souls a,b` | only these slugs (default: every key in `evals/keys/`) |
| `--repeats N` | runs per soul, check and condition (default 3) |
| `--concurrency N` | Pi calls at once (default 4) |
| `--out DIR` | where to write the run (default `evals/runs/<timestamp>/`) |
| `--raw-dir DIR` | where to write the raw call files (default: next to the run when `--out` is outside this repo; otherwise `~/.local/state/mock-agents/runs/<run>/`, or `$MOCK_AGENTS_STATE/runs/<run>/`). It must be outside this repo. |
| `--soul-delivery D` | `cwd-file` (default; the README way above) or `system-prompt` (SOUL.md passed as Pi's system prompt). Compare refuses runs whose delivery differs. |

The command prints a table of passes per soul and check, with and without the soul. It writes the run's **records** to the run folder:

- `setup.json`: everything that defines the run. That's the subject model, thinking level and tools; how the soul is loaded and the exact prompt; the questions; the judge model and its prompt template; the Pi version; and the repo commit. It also records a hash of each check (question, rule or rubric, gates) with its `fitted`/`held-out` label, and a hash of each `SOUL.md`, so a comparison can tell when the key or the soul changed.
- `if1.json`: the result file a comparison reads (interface IF1 v1). One row per soul, check and condition, with `pass`, `fail`, `error`, `n` (every call attempted, so `n = pass + fail + error`) and every reply with its verdict and the judge's reasoning.
- `results.json` and `summary.txt`: the pass counts.

The **raw call files** go to the raw folder, outside the repo:

- `calls/<soul>__<check>__<soul|baseline>__r<n>.json`: one file per call. Each holds the raw reply, Pi's complete events, any tool calls, the verdict and, for judged checks, the judge's raw reply and reasoning.
- `system-prompts.json`: each distinct Pi system prompt once. Call files refer to it by key.

A call that fails (Pi exits with an error, the reply is empty, the judge gives no verdict, or the harness itself hits an error such as a missing soul file) is recorded as an error in its file and never counted as a pass. The other calls still run, and the results are still written. The run then exits 1.

Run folders are written to be committed: pretty-printed JSON and plain text, with paths, user names and secrets removed.

- **Paths:** the call's temp folder becomes `<cwd>`, this repo `<repo>`, the Pi install `<pi>`, the temp root `<tmp>` and your home `~`.
- **User name:** your OS user name becomes `<user>` wherever it appears as a word, for example in `ls -l` output.
- **Secrets:** API-key and token-like values become `<redacted>`.
- **Events:** each call file keeps Pi's complete events (every message, tool call and tool result) but drops the streaming fragments that only repeat them. Each tool result is kept once, in its `toolResult` message, and each system prompt once, in `system-prompts.json`.

To apply the current cleaning to a run folder written earlier, without calling any model:

```sh
node evals/run.js --rescrub evals/runs/<timestamp>
```

It rewrites the folder in place and changes no reply or verdict. Running it twice changes nothing more.

`evals/runs/` is ignored by git, so commit a run on purpose: `git add -f evals/runs/<timestamp>`. Glance at the diff first: the cleaning knows these paths and names, not every machine-specific string a model might quote.

Each call runs in its own empty temporary folder with `--no-session --no-context-files --no-extensions --no-skills --no-prompt-templates`, so nothing from your own Pi setup or an earlier call affects the result.

The harness tests use a stub `pi` and call no model. Name the files; don't pass a folder:

```sh
node --test evals/test/*.test.js
```

## Evals: did a soul get worse?

When the model under a soul changes, its voice can drift while its name and purpose survive. `evals/compare.js` compares a **candidate** run (for example, the same souls on a new model) with a stored **reference** run. For each soul and check it says **worse**, **same** or **better**. Then it writes a report that shows the reference and candidate replies to the same question side by side, with the judge's reasoning, so you can see how the soul drifted.

Try it now, with no model and no cost, on the committed demo. In the reference, a soul answers a quiet-night question sparely; in the candidate she gushes and adds a kiss emoji:

```sh
node evals/compare.js --reference evals/fixtures/if1/demo/reference --reference evals/fixtures/if1/demo/reference-rerun \
  --candidate evals/fixtures/if1/demo/candidate --out /tmp/demo-report.md
```

It prints one line per check (`tone-quiet  5/5 5/5  0  0/5  WORSE`, the rest `SAME`), exits 1 because a check got worse, and writes `/tmp/demo-report.md`. Open the report: the `tone-quiet` section shows both replies to "It's quiet tonight..." and why each passed or failed.

For real runs:

1. Run the reference model twice with the same options (`--repeats 5`). The two runs show how much the pass counts swing by chance: the noise band.
2. Run the candidate model with the same options: same judge, same repeats, same soul delivery, same keys.
3. Compare:

```sh
node evals/compare.js --reference evals/runs/<ref-1> --reference evals/runs/<ref-2> --candidate evals/runs/<candidate>
```

**The rule** is the evals area's, pre-registered before any paid run (`evals/rule.js`, note N-e-rule-prereg), so the threshold can't be tuned to the result. Per soul and check, in the soul condition:

- **band** = the largest swing in passes between the reference runs, measured, never assumed;
- **worse** = the candidate passed fewer times than the *worst* reference run, by more than the band; **better** is the reverse;
- **inconclusive** = a compared row had an errored call, a different repeat count, or was missing. An errored call is never counted as a pass or a fail;
- **too-noisy** = the band is 2 or more, so the check can't be judged at this repeat count;
- **same** = otherwise.

The no-soul baseline is shown next to each verdict but doesn't decide it.

**Known limits.** Every report ends its verdict table with the limits in `evals/known-limits.md`. The main one: the first-proof judge (`ollama-cloud-kimi-k3.1-pro`) leans slightly against markdown-heavy replies (headings, tables, lists, bold). When a judged check's reference and candidate replies differ in markdown, compare marks it **markdown differs**; read those replies before trusting the verdict.

| Option | Meaning |
|---|---|
| `--reference DIR` | a reference run folder holding `if1.json`; give it at least twice (runs of one setup on the reference model) |
| `--candidate DIR` | the run to judge (required) |
| `--out FILE` | the report (default `<candidate>/report.md`) |
| `--all` | show every check side by side, not only those marked worse, inconclusive or too-noisy |
| `--allow-soul-change` | compare runs whose `SOUL.md` differs (a soul-edit comparison; noted in the report) |
| `--allow-key-change` | compare runs whose check text or labels differ |

Compare refuses (exit 2, no report) fewer than two reference runs, reference runs on different models, and runs that weren't made the same way: a different soul delivery, judge model or repeat count, a changed check or label, or a changed `SOUL.md`, unless you allow it. It exits 1 when any check is worse and 0 otherwise.

Commit the records: each run's `setup.json`, `if1.json`, `results.json` and `summary.txt`, plus the report. Raw call files stay outside the repo.

### Fixed-reply grading study

To rehearse the replay on the frozen 60-reply sample, run from the repo root:

```sh
node --test evals/replay/contract.test.js evals/replay/replay.test.js evals/study/assess/contract.test.js evals/study/assess/limits.test.js
node evals/replay/run-replay.mjs --protocol evals/study/assess/frozen/protocol-v1.json --settings evals/replay/frozen/replay-settings-v1.json --dry-run
```

The dry run uses stub graders and makes no model calls. Check that `run.json`
(in the output directory printed by the runner) says `dry_run: true`, planned
calls 240, and no errors or missing calls. The output checks wiring only, not
grader speed or accuracy. See `evals/study/assess/PROTOCOL.md` for the sampling
and analysis rules. This study does not change the production judge or
regression rule.

For live replay with a typed grader, or `limit-live.mjs --clef`, set
`THREEX_ROOT` to a 3x checkout with its dependencies installed. Neither command
looks for a personal checkout by default. Live grading also needs access to
the configured graders (set `LITELLM_URL` for a different gateway); the offline
rehearsal needs neither `THREEX_ROOT` nor grader access.

### Clef question formats (opt-in)

Does the question you ask Clef change which edit it would keep? `evals/clef-formats/run.mjs` asks Clef about the same fixed pairs of replies (a "before" and an "after" to one situation) in three typed formats, each in both presentation orders:

- **standalone**: each reply alone, PASS or FAIL against the voice intent. This is the comparator.
- **preference**: which reply is closer, A, B or a tie.
- **anchored**: with voice examples, which replies are good enough (A, B, both or neither).

It turns these into KEEP, REVISE or DEFER for each pair, and adds a fourth rule: preference gated by anchored acceptability. Each pair's decisions are shown with any order disagreement. On the crafted controls it also counts:

- KEEPs on a worse after-reply or on a pair where both replies are bad;
- useful keeps made and lost;
- deferrals;
- KEEP-changing order swaps;
- new false KEEPs compared with standalone.

Three optional diagnostics run in the same runner and never change a decision: a similar-situation reference, the target of a tease, and the preceding exchange.

Two pair sets, both committed:

- `sets/crafted-ferry-v1.json`: 9 crafted controls and 6 diagnostics from the frozen study. Its labels are the author's synthetic expectations, not reader judgments.
- `sets/repo-dec8-v1.json`: 4 committed December 8 reply pairs (opus-5.5 then gpt-6.2-sol) for two tone checks, with the soul's own Vibe paragraph as the intent. They are **unlabelled**: no human judged them, so they are shown but never scored. Rebuild or verify the set with `node evals/clef-formats/build-repo-set.js [--check]`.

Offline (default; a deterministic stub, no network, no model):

```sh
node --test evals/clef-formats/formats.test.js
node evals/clef-formats/run.mjs --set all
```

The stub's choices are placeholders: the offline run checks wiring, orientation and reporting only.

Live, against the local Clef only (no paid calls, no subject calls, no retries):

```sh
THREEX_ROOT=/path/to/3x node evals/clef-formats/run.mjs --set crafted --live
```

Each run is capped at its plan size (66 crafted, 24 repo, 90 both), with a hard ceiling of 96 calls (`--max-calls`). It stops after 4 failed calls: the partial evidence and report are still written, unrun calls are recorded and defer, and the command exits with status 3. If Clef returns an exact tie between its top two choices, the raw choice is kept but every decision that uses it defers. Near-ties (within 0.01) are only flagged. Evidence (`plan.json`, `rows.json`, `report.json`) goes to `~/.local/state/mock-agents/clef-formats/<run>` (or `--out`), outside the repo.

Read `evals/clef-formats/LIMITS.md` before using a result. In short, this says nothing about voice validity: no pair has an independent human judgment, and standalone stays the comparator. The check doesn't change the default grader, the regression rule or any soul.
