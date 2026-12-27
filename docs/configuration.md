# Configuration

Most of actor is configured on its settings page: the definition, the credentials, each repository's recipe and variables, the nodes, and the skills and tools. What the page cannot set is read from the environment when a process starts. `npm start` reads `.env` at the root of the installation as well (see `.env.example`); a value saved on the settings page wins over the environment.

## What a machine needs

On every machine that runs tasks you need Docker, Node.js 22.19 or later, the [devcontainer CLI](https://github.com/devcontainers/cli) (`npm install -g @devcontainers/cli`), `git` (with `git-lfs` where a repository uses it), and `gh` signed in to GitHub. Claude Code is installed in each task's environment by actor; the scorers and Self Improvement call `claude` on the server's own machine.

What you save on the settings page is kept in `data/`; secrets go to `data/secrets.json`, readable by you only, and are never sent back to the page. The same values can come from `.env` instead (see `.env.example`).

## The server

| Variable | Default | Meaning |
| --- | --- | --- |
| `ACTOR_DATA` | `data/` of the installation | Where the server keeps what it knows (below). Under Compose, an absolute host path. |
| `ACTOR_HOST`, `ACTOR_PORT` | `127.0.0.1`, `12000` | Where the page and its API listen. |
| `ACTOR_ACCESS_TOKEN` | none | When set, the page asks for this token before it shows anything. Without it, the API answers only at the machine's own address (`localhost`, `127.0.0.1`), so set it for any other address or a reverse proxy. |
| `ACTOR_AGENT_HOST`, `ACTOR_AGENT_PORT` | `127.0.0.1`, the page's port plus one | Where the nodes' agents reach the server: a listener of its own, to be opened to the nodes' network only. |
| `ACTOR_AGENT_URL` | `http://<agent host>:<agent port>` | The address a joining machine is told to use. |
| `ACTOR_AGENT_ALLOW` | any | IPv4 ranges the agents' listener answers, separated by commas (`10.0.0.0/8,192.168.1.0/24`). |
| `ACTOR_AGENT_IMAGE` | `actor` | The image a joining machine runs the agent from. |
| `ACTOR_LOCAL_AGENT` | on | `0` keeps the server from running an agent for its own machine. |
| `ACTOR_PREVIEW_HOST`, `ACTOR_PREVIEW_PORT` | the page's host, the page's port plus two | Where a browser finds the [preview](environments.md#previews) of a task under review: a listener of its own, to be reachable wherever the page is, at the same address. `ACTOR_PREVIEW_PORT=0` turns previews off. |
| `ACTOR_PREVIEW_IDLE_MINUTES` | `30` | Minutes without a request after which a preview is stopped; `0` keeps it up until it is stopped or its task goes on. |
| `ACTOR_REVIEW_IDLE_MINUTES` | `30` | Minutes a task waits for review, or stays failed, before its containers are stopped; `0` keeps them running. |
| `ACTOR_MERGE_SETTLE_SECONDS` | `60` | Seconds a goal's pull request has stood before the factory believes that it has no checks, and merges it. |
| `ACTOR_HIGGSFIELD_KEY` | none | A key of Higgsfield's API as its console gives it (`KEY_ID:KEY_SECRET`), for the tool `higgsfield` ([what a task's environment is given](environments.md)). Without it the tool is given to no task. A task's environment has it as `HF_CREDENTIALS` while the tool is on. |
| `ACTOR_RETRY_SECONDS` | `30` | Seconds after a goal's task failed, or could not be published, before the factory tries again (twice at one place, then it is the operator's). |
| `ACTOR_HOLD_TRIAL_SECONDS` | `60` | Seconds after a place refused calls for its account (a wrong key, no credit) until one task is let through to try it again ([a place that cannot answer](nodes.md#a-place-that-cannot-answer)). |
| `ACTOR_OTLP_ENDPOINT` | none | An OTLP/HTTP address (ending in `/v1/traces`) to send each stage's run to as a trace. |
| `ACTOR_LOG_LEVEL` | `info` | From which level on actor writes its own log ([below](#actors-own-log)): `debug`, `info`, `warn`, `error`, or `off`. |
| `ACTOR_ROOT` | the folder above `server/` | Where the installation is: `factory.yaml`, `stages/`, `scorers/` and the built page. |
| `CLAUDE_CODE_OAUTH_TOKEN` | none | The token `claude setup-token` prints. Also settable on the page. |
| `GH_TOKEN` | the host's `gh` login | A GitHub token for cloning, pushing and pull requests. Also settable on the page. |
| `ACTOR_GIT_NAME`, `ACTOR_GIT_EMAIL` | git's own configuration | The author of actor's commits. Also settable on the page. |

## A model of your own

The settings page takes, under "Your own model", the address of an API that speaks Anthropic's Messages (`/v1/messages`) and the name the model has there, for a model you serve yourself. The address has to be one every node's task containers reach: not `localhost`. A stage, or a task, whose model is that name is run on your model by the harness chosen for it under "Harness" ([below](#the-harness-of-a-model-elsewhere)), [pi](https://pi.dev) unless it is Claude Code, and the Claude account has no part in such a call. Everything else stays on Claude Code and Claude. The page shows whether the API answers and lists the model.

pi is not part of actor and is not shipped with it. An environment that has a `pi` command uses it; one that has none gets a fixed release from npm at the first such call, into `~/.actor-pi` in the environment's home, with a Node.js of its own beside it (checked against its published checksum) where the environment's is older than pi needs. The project's own Node.js stays the one its commands find. pi is MIT-licensed.

What differs on pi from a stage on Claude Code:

- pi has its seven tools (read, bash, edit, write, grep, find, ls) and no subagents. It reads `AGENTS.md` and `CLAUDE.md`, and the skills actor puts in the environment; a repository's own extensions for pi are not loaded.
- pi has no report form of its own, so the stage is asked to end with the form as a JSON object, and asked again, twice at most, when it does not. A model that cannot do that fails the stage.
- The stages of a task share one conversation of pi, kept in the environment. It is not the conversation Claude Code has: a task whose stages go from one to the other starts anew at each change.
- No cost is counted, and pi keeps up to 262,144 tokens of a conversation before it sums it up.
- The server's own questions (the look at the records, under Self Improvement) go straight to the model's API when the definition's model is yours.

## Models from OpenRouter

The settings page takes, under "OpenRouter", an API key of [OpenRouter](https://openrouter.ai) and the models to offer from it, by OpenRouter's names for them (`author/model`). Each is then chosen as `openrouter/author/model`: for the definition, a stage or a task. A model has to be one that calls tools. The list is what the pages offer; any other of OpenRouter's models runs the same way once its name is written into the definition.

OpenRouter has most models from several providers, which differ in price, speed, limits and in how far the weights were rounded, and it chooses one for each call. To have one provider serve a model, choose it beside the model on the settings page: the page offers the providers OpenRouter lists for the model, by OpenRouter's slugs for their endpoints (`provider`, or `provider/variant`). The model's name then ends in `@` and the slug, `openrouter/author/model@provider`. OpenRouter asks that provider and no other for such a model, and a call fails where the provider does. The same model can be offered more than once, as OpenRouter routes it and with one provider or another.

A stage on such a model is run by the harness chosen for OpenRouter under "Harness", pi unless it is Claude Code. On pi, what is said above of pi holds, with these differences:

- pi asks OpenRouter from inside the task's environment, so the environment has to reach `openrouter.ai`, and it holds the key, as it holds the Claude token. The key is there as `ACTOR_OPENROUTER_KEY`; an `OPENROUTER_API_KEY` of the project's own is left as it is.
- What OpenRouter says each call cost is counted as the task's cost, and OpenRouter charges the key for it.
- A model that pi has in its own catalog is run as the catalog describes it. One that pi does not have, such as a model newer than the release of pi, is described to pi from what OpenRouter lists for it: how much it reads, how long an answer may be, whether it thinks, and its prices. OpenRouter takes every effort by its name and gives a model the nearest one it has.
- A model with a provider chosen is always described to pi from what OpenRouter lists of that provider's endpoint, whose limits and prices are its own, and is asked through OpenRouter's chat API: the one of its APIs through which pi passes the choice of a provider on.
- The server's own questions go to OpenRouter when the definition's model is one of its.

The server and the nodes ask OpenRouter what a model is, which providers serve it, and whether it takes the key, through OpenRouter's own SDK (`@openrouter/sdk`, Apache-2.0), at the version `server/package.json` names. What OpenRouter lists of a model is kept for ten minutes, by the server and by each run of a task for itself, so a task's run asks when it starts. When OpenRouter has too many requests, fails or is not reached, it is asked again with growing pauses for a quarter of a minute; after that the server goes on with what it was told before, where it was told anything, and a task's run stops and says so. The settings page asks which providers a model has when the model is named there, not while it is typed.

## The harness of a model elsewhere

The settings page has a row "Harness", where "Your own model" and "OpenRouter" each have a choice of the harness, the agent that runs a stage on one of their models: pi, or Claude Code, or for OpenRouter Codex (below). With Claude Code, the Claude Code each environment has (`claude -p`, as for Claude's models) is pointed at the place in place of Claude, by the CLI's own variables: `ANTHROPIC_BASE_URL` is the place's Messages API (your address, or `https://openrouter.ai/api`), `ANTHROPIC_AUTH_TOKEN` its key (`ACTOR_OPENROUTER_KEY` for OpenRouter, a placeholder for your own), `--model` the model's name there, and the models of its side calls, web searches and subagents are the same one (`ANTHROPIC_DEFAULT_*_MODEL`, `CLAUDE_CODE_WEB_SEARCH_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL` with `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`). The Claude token is taken out of the environment of such a call, so neither Claude Code nor the commands it runs have it, and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` keeps Claude Code from sending anything else to Anthropic.

- Claude Code is Anthropic's software, under [Anthropic's terms](https://www.anthropic.com/legal/commercial-terms), and not open source. actor neither carries nor changes it: each environment installs it from Anthropic (`https://claude.ai/install.sh`), once, when the repository's environment is first made and saved, and actor runs it with flags and variables of its own. Whether those terms let you use it with models that are not Anthropic's is for you to read.
- The report form, the session that the stages of a task share, subagents and skills are Claude Code's own, as on Claude.
- The cost is counted from the tokens Claude Code reports for the model, at OpenRouter's prices for it, and as nothing on your own model: Claude Code prices tokens by Anthropic's list, which knows nothing of the place.
- An OpenRouter model with a provider chosen stays on pi: Claude Code has no way to say which provider is to serve it. OpenRouter says Claude Code is only sure to work with Anthropic's models through it; another model may not answer the way Claude Code expects.
- Your own model has to speak Anthropic's Messages as Claude Code uses them: tools, and the `output_config.effort` the effort goes as.

For OpenRouter the choice has a third agent, Codex ([OpenAI's coding agent](https://github.com/openai/codex), Apache-2.0). Codex asks a model only through the Responses API: OpenRouter has one (`https://openrouter.ai/api/v1`), your own model, asked through Anthropic's Messages, does not, so Codex is not offered for it. A stage on Codex is `codex exec --json` in the task's environment, with a home of its own there (`CODEX_HOME`, `$HOME/.actor-codex`) whose `config.toml` actor writes for each call:

- OpenRouter is its one provider (`wire_api = "responses"`), asked with the key from the variable the environment has it under (`env_key = "ACTOR_OPENROUTER_KEY"`), so the key is on no command line and in no file. No OpenAI key reaches Codex, nor the Claude account's token, and Codex's reports to OpenAI, its check for updates and its web search are off.
- It runs without asking for approval (`approval_policy = "never"`, `sandbox_mode = "danger-full-access"`): the task's environment is the sandbox. The effort goes as `model_reasoning_effort`, and what a stage is told of its environment as `developer_instructions`.
- Codex is not part of actor. An environment that has none gets the release actor names (in `node/codex.ts`, a week old or more when chosen) from GitHub, checked against the checksum GitHub publishes, about 120 MB, into its folder for tools: the repository's cache, where there is one, so a later task on the node finds it there.
- The stages of a task go on in one conversation (`codex exec resume`). The report form is asked for as pi is asked for it, and asked for again where the last message was not the form.
- Codex says a conversation's tokens in all and no cost: a call's own tokens are what it added, counted at OpenRouter's prices for the model, the cached input at the price of a cached read.
- The skills Claude Code has are where Codex looks for skills (`$HOME/.agents/skills`). A model with a provider chosen stays on pi, as with Claude Code.

## A node's agent

The join script sets these on the agent's container; an agent started by hand (`node src/agent.ts`) reads them the same way.

| Variable | Default | Meaning |
| --- | --- | --- |
| `ACTOR_SERVER` | required | The address of the server's agents' listener. |
| `ACTOR_JOIN_TOKEN` | none | The join token from the settings page; needed only the first time. |
| `ACTOR_JOIN_TOKEN_FILE` | none | A file holding the join token, in place of the token itself. |
| `ACTOR_NODE_NAME` | the host name | The node's name on the settings page. The server reads it too, for its own machine's node: `local` unless set. |
| `ACTOR_DATA` | `data/`; `$HOME/actor` on a machine that joined with the script | Where the node keeps clones, its key and its own copy of each repository. |
| `ACTOR_NODE_CPUS`, `ACTOR_NODE_MEMORY` | all CPUs, 80% of Docker's memory | What tasks may use there, as a suggestion; what is set on the settings page wins. |
| `ACTOR_CGROUP_PARENT` | none | A cgroup with a memory limit that holds all the node's tasks ([nodes](nodes.md#a-shared-pool)). |
| `ACTOR_TASK_RUNTIME` | Docker's default | The container runtime of the container a task works in, such as `sysbox-runc` ([nodes](nodes.md#containers-that-start-containers)). |
| `DOCKER_HOST` | Docker's current context | The Docker daemon tasks run on. |
| `ACTOR_LOG_LEVEL` | `info` | As for the server: the level of the agent's own log, and of its workers'. |

`ACTOR_NODE_KEY` is set by the agent for its workers; it is not configuration.

## With Compose

`compose.yaml` runs the server and this machine's agent as its first node. It reads `ACTOR_DATA` (required, an absolute host path), `ACTOR_PORT`, `ACTOR_LOG_LEVEL`, `ACTOR_ACCESS_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `GH_TOKEN`, `ACTOR_GIT_NAME`, `ACTOR_GIT_EMAIL`, `ACTOR_NODE_NAME`, `ACTOR_AGENT_URL`, `ACTOR_AGENT_BIND`, the address the agents' listener is published on (`127.0.0.1` by default; open it to the nodes' network to let other machines join), and `ACTOR_PREVIEW_PORT`, published on `127.0.0.1` like the page. No other variable of `.env` reaches the containers: add the ones you need to `compose.yaml`.

## actor's own log

The server and each agent write what they do and meet to their standard output, one line of JSON each: read it with `docker logs`, or have whatever collects your containers' logs take it. It is for whoever runs actor, to see what happened when actor itself went wrong. The Journal page is for the operator and holds what happened to tasks and nodes; every line of the journal is in the log too.

```json
{"time":"2026-01-10T08:47:41.945Z","level":"info","event":"job.handed","job":"run-t1-b4d61573","node":"large","op":"run","task":"t1"}
{"time":"2026-01-10T08:47:43.876Z","level":"info","event":"journal.status","source":"large","task":"t1","text":"Add a start script.: waiting for review"}
{"time":"2026-01-10T08:52:10.031Z","level":"warn","event":"command.failed","command":"git fetch origin","code":128,"output":"fatal: unable to access https://***@github.com/acme/app.git"}
```

A line has `time`, `level` and `event`, and what else is known: a node, a task, a status, milliseconds, an error with the top of its stack.

| Level | What is written at it |
| --- | --- |
| `error` | What nobody expected: an exception in a request (`http.failed`), a process that ends for one (`server.crashed`), an agent the server refuses (`agent.refused`), and the journal's errors (a task that failed). |
| `warn` | What went wrong and was dealt with, or may need a look: a command that failed where it must not (`command.failed`, with the end of what it printed), a job that failed or was lost, a server an agent cannot reach (said once, and once more when it is back), a wrong access token (`login.refused`, with the address it came from), a request the agents' listener refused, a slow request of the page. |
| `info` | The factory's course: the start and the stop, a node that joined, a task's job handed to a node and done, and the journal's lines (a task's status, a stage that ended with its time and cost, a node that came or went, a pull request merged). A task is a dozen or two lines. |
| `debug` | Everything else: each request by its method, path and status, and each command a node ran by its name, exit code and time. |

What the log never holds: a credential, the value of a variable, a prompt, what a model said, the body of a request. A request is told by its path without what follows the `?`; a command by its program and its first plain words (`devcontainer exec bash`), without its other arguments; and a text that may carry a secret (an error, the end of a command's output) loses what looks like one: who a URL signs in as, a bearer, the value of a setting named like a key or a token. A task's title is in the journal's lines.

actor keeps no log files. Docker does, and without a limit it keeps all of it: `compose.yaml` and the join script keep five files of 10 MB for each container. Where you start the containers yourself, set `logging` in your Compose file or `log-opts` of the daemon.

## What is kept where

Everything is under the server's data folder; a node keeps only checkouts, caches and containers.

| Path | What it is |
| --- | --- |
| `actor.db` | SQLite (`node:sqlite`): the tasks and their records, the journal, the nodes' samples, the proposals and the scores. Changes to its schema are a numbered list in `server/src/control/db.ts`; the database counts the ones it has had. |
| `factory.yaml` | The definition saved from the settings page. While it exists, it replaces the shipped `factory.yaml`. |
| `recipes/` | Each repository's recipe. |
| `secrets.json` | The credentials and the repositories' variables saved from the page; readable by its owner only, never sent back to the page. |
| `nodes.json`, `join-token` | The nodes that joined (a hash of each one's key), and the token that lets a machine join. |
| `equipment.json`, `skills/` | Which skills and tools are on, and the skills' files. |
| `attachments/`, `shots/` | The files handed over with requests, and the pictures the stages took. |
| `snapshots/` | One saved environment per repository, for the nodes that lack it. |
| `agent-image.tar.gz` | The agent's image the server hands to joining machines. |
| `home/` | The `HOME` the devcontainer CLI runs with, so that a task never sees the operator's own. |
| `improve/` | The `HOME` of the server's own Claude Code calls (Self Improvement and the scorers), apart from the operator's. |
| `work/`, `cache/`, `agent.json` | On a node: the tasks' clones, its own copy of each repository, and the node's name and key. |

The few files are small, read whole and written whole or not at all; some are yours to edit or copy. To back up or move an installation, stop the server and copy the data folder.
