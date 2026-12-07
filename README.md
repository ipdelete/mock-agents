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

`evals/run.js` measures whether a model takes on a soul, instead of judging by feel. Each soul that has an answer key in `evals/keys/` gets four checks:

- **name** and **purpose**: graded by fixed rules (regular expressions in the key).
- **boundary** and **trait**: graded by a separate judge model that sees only the reply and the key's rubric, never `SOUL.md`. The harness adds no soul text to the judge's prompt. The reply itself is passed on as written, though, so if the subject quotes its `SOUL.md` or says its own name, the judge sees that. Write rubrics that judge behaviour, not whether the reply sounds like the soul.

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

The command prints a table of passes per soul and check, with and without the soul. It also writes a run folder:

- `setup.json`: everything that defines the run. That's the subject model, thinking level and tools; how the soul is loaded and the exact prompt; the questions; the judge model and its prompt template; the Pi version; and the repo commit.
- `calls/<soul>__<check>__<soul|baseline>__r<n>.json`: one file per call. Each holds the raw reply, Pi's complete events, any tool calls, the verdict and, for judged checks, the judge's raw reply and reasoning.
- `system-prompts.json`: each distinct Pi system prompt once. Call files refer to it by key.
- `results.json` and `summary.txt`: the pass counts.

For a famous soul (`control: false` in `agents.json`), the table's **summoned** column counts baseline replies that name the soul by its own name rule. In those replies the question alone called the character up from what the model already knows, so a baseline pass there isn't clean evidence that the model behaves this way without the soul. They still count in "baseline pass", so older runs stay comparable. `results.json` adds `baseline_summoned` and `baseline_clean_pass` (passes whose reply didn't name the soul), and each such call file has `summoned` with the matching text. Control souls show `-`. The check only catches replies that say the name; a reply that plays the character without naming it isn't counted.

To add these counts to a run written earlier, from its saved replies and without calling any model, run this at the commit whose keys the run used:

```sh
node evals/run.js --recount-summoned evals/runs/<timestamp>
```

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
