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

```sh
node --test test/agents.test.js     # API, CLI and the data contract
node api/data/check-souls.js        # the seed souls follow the Genesis soul template
```

The tests check the data files, the API and the CLI. They read whatever is in `api/data/`.
