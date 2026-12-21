![actor: a software factory for Claude Code](docs/readme-banner.svg)

**actor** is a small, self-hosted software factory for Claude Code. You write a request and pick a repository. actor clones the repository, starts the environment the repository's own development setup describes, runs Claude Code in it stage by stage, shows you each stage's report and the diff, and opens a draft pull request when you approve.

## Demo

[![actor in 44 seconds: a request, the stages, the review, the board and Self Improvement](docs/demo/intro.jpg)](docs/demo/intro.mp4)

▶ [actor in 44 seconds](docs/demo/intro.mp4): a request, the stages, the review and the pull request, the board, and the factory improving itself. The film is an illustration drawn in HTML ([how it is made](docs/demo/film/README.md)), not a recording.

The pictures show the factory `npm run demo` starts: stand-ins for Docker, Claude Code and GitHub, with tasks in the states a real one has.

### Home
-- is where a request starts. You write what you need and pick the repository; below it are the tasks that wait for you, the ones at work, and the ones out as a pull request.

![Home](docs/demo/home.jpg)

### Task
-- shows one task: the stages it went through, each stage's report, the diff, and the box to approve it, to ask it a question, or to write what to fix and send it back.

![Task](docs/demo/task.jpg)

### Board
-- lays the tasks out along the line of stages, so that what is held up, and where, shows at a glance.

![Board](docs/demo/board.jpg)

### Self Improvement
-- collects what Claude Code proposes to change in the definition, from the tasks' records: the factory improving itself. It looks by itself once enough tasks were sent back or failed. Only what you approve goes in.

![Self Improvement](docs/demo/improve.jpg)

### Journal
-- counts what came of the requests and what Claude Code spent: how many passed at the first try, where the time went, what each stage costs.

![Journal](docs/demo/journal.jpg)

### Factory settings
-- connects Claude Code and GitHub, lists the nodes tasks run on, turns skills and tools on, and holds the definition.

![Factory settings](docs/demo/settings.jpg)

## What it is

- **The agent is Claude Code itself**: the unmodified CLI (`claude -p`), signed in with your Claude account. actor does not call model APIs to do the work. A stage can run on a model you serve yourself, or on one of [OpenRouter](https://openrouter.ai)'s, instead, with [pi](https://pi.dev) or Claude Code, or for OpenRouter [Codex](https://github.com/openai/codex), pointed at it as its agent ([configuration](docs/configuration.md#a-model-of-your-own)).
- **The environment is the repository's own**: its devcontainer, Compose file or Dockerfile, else a standard image. What has to run beside it (a database, a backend from another repository) and how the project is set up and checked is worked out once, by Claude Code, as the repository's recipe.
- **Reports, not chatter**: every stage ends in a report of fixed sections (the plan, the changes, the checks with their results, screenshots of what changed) that the review and the pull request show the same way.
- **You decide**: a task can wait for you after a stage, a stage can hold it for you when a condition you wrote holds, and you approve the result or send it back with what to change.
- **It measures itself**: what came of the requests and what Claude Code spent, scorers that judge the results, proposals to improve the definition that go in only when you approve them, and requests run again under another model to compare.
- **More machines when you need them**: tasks run on nodes, and a machine joins with one command and Docker.

The pages are in English and Japanese.

actor is young. It is made for one operator, or a small team sharing an access token, running it on their own machines; the format of the definition and the API may still change.

## Quick start

On every machine that runs tasks you need Docker, Node.js 22.19 or later, the [devcontainer CLI](https://github.com/devcontainers/cli) (`npm install -g @devcontainers/cli`), `git` (with `git-lfs` where a repository uses it), and `gh` signed in to GitHub. Claude Code is installed in each task's environment by actor; the scorers and Self Improvement call `claude` on the server's own machine.

```sh
npm run setup   # npm ci in server/ and web/
npm run build   # the page
npm start       # the server, and an agent for this machine
```

Open http://127.0.0.1:12000 and go to the settings page. It shows whether Claude Code and GitHub are connected and walks through connecting them: paste the token `claude setup-token` prints, and, where the machine has no `gh` login, a GitHub token. Add a repository there, and write your first request on the home page.

What you save on the settings page is kept in `data/`; secrets go to `data/secrets.json`, readable by you only, and are never sent back to the page. The same values can come from `.env` instead (see `.env.example`).

### With Docker Compose

```sh
ACTOR_DATA="$PWD/data" docker compose up --build
```

This starts the server and, beside it, the machine's agent as its first node. The agent starts the tasks' environments on the host's Docker daemon through the mounted socket, so `ACTOR_DATA` must be an absolute host path: the daemon resolves bind mounts on the host, and the data folder has the same path inside and outside the containers. Set `ACTOR_ACCESS_TOKEN` to make the page ask for that token before it shows anything.

## How a task runs

1. **Environment**: a clone of the repository on a branch of its own, and its development environment started with the devcontainer CLI, with nothing published on the host and nothing shared with other tasks but the caches the recipe names. ([Environments and recipes](docs/environments.md))
2. **Recipe**: the services that run beside the repository are started on the task's own network, and the project's setup runs. In a repository's first task, Claude Code works the recipe out, and corrects it when a start fails.
3. **Stages**: one `claude -p` call per stage, all in one Claude Code session. The shipped line goes from the request to the pull request: triage, plan, implement, verify, and the preparation of the pull request, which runs what the CI runs; each ends in a report of fixed sections. A message you send while a stage runs reaches the next stage. ([The definition](docs/definition.md))
4. **Review**: the task waits with its reports and its diff. Approve it, or write what to fix and send it back: the stages run again from the second one. A question asked there is answered from the task's record (the request, the reports, what was said, the diff) on the model of its last stage, without starting anything, and the task goes on waiting.
5. **Pull request**: on approval actor commits, pushes the branch, opens a draft pull request written into the repository's template, and removes the task's containers and clone.

## The definition

The factory's definition is one YAML document: `factory.yaml` and the instructions under `stages/` as shipped, or the copy you save from the settings page. It names the repositories, the model and effort, and the stages with their report forms. Every change applies to the next task.

```yaml
repositories:
  app:
    github: owner/app
    base: main

agent:
  model: opus

stages:
  - id: plan
    title: { ja: 計画, en: Plan }
    prompt: stages/plan.md
    gate: "The plan changes a database schema, a public API, or how people sign in."
    report:
      - { key: approach, title: { ja: 方針, en: Approach }, type: text }
      - { key: changes, title: { ja: 変更する場所, en: Planned changes }, type: files }
  # … implement and verify, written the same way
```

A repository can have a line of stages of its own, a pull request template, and rules for its pull requests' titles and branches. [The definition](docs/definition.md) has all of it.

## Documentation

- [Architecture](docs/architecture.md): the parts, a task's path, what is kept where, and where each is in the code
- [The definition](docs/definition.md): repositories, the agent, stages, report forms, conditions, pull requests
- [Environments and recipes](docs/environments.md): how a task's environment is chosen and started, the recipe, variables, caches, skills and tools
- [Nodes](docs/nodes.md): more machines, where a task goes, shared pools, containers that start containers
- [Measuring and improving](docs/improvement.md): the Journal, scorers, Self Improvement, comparing runs, traces
- [Configuration](docs/configuration.md): environment variables, and what is kept where
- [Testing](docs/testing.md): what the tests cover, the stand-ins for Docker, Claude Code and GitHub, and how to write a test

## Security

Whoever reaches the page can run code with your Claude account and on every node's Docker daemon. The server listens on `127.0.0.1` by default; set `ACTOR_ACCESS_TOKEN` before you let anyone else reach it, and open the agents' listener only to the nodes' network. Claude Code runs without permission prompts inside each task's environment: the environment is the sandbox, so run actor only on machines and with repositories you trust it with. See [SECURITY.md](SECURITY.md) for the details and for reporting a vulnerability.

## Limits

- A task changes one repository. Companion services run from their base branch and are not changed.
- Companion services are started for every task of the repository, also for one that would not need them. Each task starts their environments again, from the saved image where there is one; only the folders listed as caches carry their data over.
- A task runs on one node; nothing moves it to another. Without a pool, the memory limit applies to each container, so a task with several busy containers can hold more than it asked for.
- Repositories are on GitHub: the pull request is opened with `gh`.
- A restart of a node's agent fails the tasks that were running there. A restart of the server does not; "Run again" continues a failed task in the same checkout and Claude Code session, from the stage it was in.

## Development

```sh
npm run check   # types, tests and format of the server and the page, and the page's lint
```

The tests run a whole factory with stand-ins for Docker, Claude Code and GitHub, so they need none of the three. For work on the page itself, run `npm run dev` in `server/` and in `web/`, and open the address Vite prints; it forwards `/api` to the server. [CONTRIBUTING.md](CONTRIBUTING.md) says how the code is laid out and what a change is expected to bring.

## License

[Apache-2.0](LICENSE). Code and fonts from other projects are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
