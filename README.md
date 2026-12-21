![actor: a small, self-hosted software factory](docs/readme-banner.svg)

**actor** is a small, self-hosted software factory. You write a request and pick a repository. A coding agent does the work stage by stage in the repository's own development environment, you read its reports and the diff, and a draft pull request opens when you approve.

![actor in 33 seconds: a request, the stages, the review and the pull request, the board, Self Improvement and the settings](docs/demo/intro.gif)

[The same film with sound](docs/demo/intro.mp4). It shows actor's own page, taken from a factory of stand-ins ([how it is made](docs/demo/film/README.md)).

## What it does

- **Runs the agent you choose**: [Claude Code](https://claude.com/claude-code), [Codex](https://github.com/openai/codex) or [pi](https://pi.dev), as they ship, on Claude's models, a model you serve yourself, or one of [OpenRouter](https://openrouter.ai)'s. Each workflow can have its own.
- **Works in the repository's own environment**: its devcontainer, Compose file or Dockerfile. What has to run beside it, and how the project is set up and checked, is worked out once and kept as the repository's recipe.
- **Reports, and waits for you**: every stage ends in a report of fixed sections. A task waits where you tell it to, or where a condition you wrote holds, and you approve the result or send it back with what to change.
- **Improves itself**: it counts what the requests came to and cost, proposes changes to its own workflows, and checks whether an approved change worked. Nothing goes in unless you approve it.
- **Runs on your machines**: tasks run on nodes, and a machine joins with one command and Docker.

actor is young. It is made for one operator, or a small team sharing an access token, on their own machines; the definition's format and the API may still change. The pages are in English and Japanese.

## Quick start

You need Docker, Node.js 22.19 or later, the [devcontainer CLI](https://github.com/devcontainers/cli), `git`, and `gh` signed in to GitHub ([in full](docs/configuration.md#what-a-machine-needs)).

```sh
npm run setup   # npm ci in server/ and web/
npm run build   # the page
npm start       # the server, and an agent for this machine
```

Open http://127.0.0.1:12000. The settings page walks through connecting a model and GitHub; add a repository there, and write your first request on the home page.

With Docker Compose instead: `ACTOR_DATA="$PWD/data" docker compose up --build` ([configuration](docs/configuration.md#with-compose)).

## Documentation

- [Architecture](docs/architecture.md): the parts, how a task runs, what is kept where, the limits
- [The definition](docs/definition.md): repositories, the agent, workflows, report forms, conditions, pull requests
- [Environments and recipes](docs/environments.md): how a task's environment is chosen and started
- [Nodes](docs/nodes.md): more machines, and where a task goes
- [Measuring and improving](docs/improvement.md): the Journal, scorers, Self Improvement, comparing runs
- [Configuration](docs/configuration.md): environment variables, models of your own and OpenRouter's, Compose
- [Security](docs/security.md): what actor can do, and what keeps it out of other hands
- [Working on actor](docs/development.md) and [Testing](docs/testing.md): how the code is laid out, the tests and their stand-ins

## Security

Whoever reaches the page can run code with your model accounts and on every node's Docker daemon, and the agent runs without permission prompts inside a task's environment. The server listens on `127.0.0.1` by default; set `ACTOR_ACCESS_TOKEN` before you let anyone else reach it. [Security](docs/security.md) has the details; [SECURITY.md](SECURITY.md) says how to report a vulnerability.

## License

[Apache-2.0](LICENSE). Code and fonts from other projects are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
