# Contributing

Thank you for wanting to improve actor. This page says how to work on it and what a change is expected to bring.

## Working on actor

```sh
npm run setup   # npm ci in server/ and web/
npm run check   # types, tests and format of the server and the page, and the page's lint
```

Run the server with `npm run dev` in `server/` (it restarts on a change) and the page with `npm run dev` in `web/`; open the address Vite prints, which forwards `/api` to the server. A task needs Docker, the devcontainer CLI and a Claude token on the machine, as in the README; most work on the server and the page does not need a task to run.

For work on the page, `npm run demo` starts a factory to look at in the server's place: the real server with stand-ins for Docker, Claude Code and GitHub, and tasks in every state. It needs none of the three.

The server is TypeScript run by Node.js as it is (type stripping), with nothing built: `.ts` files import each other with their extension, and only syntax that can be erased is used (no enums, no parameter properties). The page is React, built with Vite.

## How the code is laid out

[docs/architecture.md](docs/architecture.md) has the map. Three rules keep it readable:

- `server/src/core/` is what both sides share and imports neither. `control/` (the server) and `node/` (the work on a task) never import each other; everything between them goes through `core/protocol.ts`, because a node can be another machine.
- Importing a module starts nothing. A round the server runs on its own (a timer, a watcher) has a start function that `main.ts` calls.
- In the page, a feature imports from the shared base (`components/`, `hooks/`, `lib/`, `locales/`) and not from another feature.

## Writing for people and for Claude Code

- What actor says to the operator (a note in a task's record, an error, a report's heading) is written in every language of the pages where it is said: a `Localized` `{ ja, en }` on the server, a key under `web/src/locales/` in the page, with both languages filled in.
- What actor says to Claude Code and to GitHub is English: the stages' instructions, the briefing on the environment, the recipe's instructions, the pull request.
- Comments say why, in whole sentences, for someone who reads the code for the first time. They do not narrate what the next line does.

## Tests

Tests use `node:test` and run the TypeScript as it is. They need no Docker, no Claude token and no network, and `npm run check` runs them all in a minute or so.

- `server/test/core/`, `control/` and `node/` test one module at a time.
- `server/test/factory/` runs the factory as a whole (the real server, agent and workers) with stand-ins for Docker, the devcontainer CLI, Claude Code and GitHub, and follows tasks from the request to the pull request.
- `web/test/` tests what the page computes without drawing.

A change in behaviour comes with a test that fails without it. What the tests do not reach (the real Docker, devcontainer CLI, Claude Code and GitHub; the page as it is drawn) is checked by hand: say in the pull request how. [docs/testing.md](docs/testing.md) has the details and how to write a test.

## Dependencies

What `server/` and `web/` depend on is pinned, so that a release someone tampered with does not reach an installation or a contributor's machine by itself:

- `package.json` names exact versions, and the lockfile names every package under them with its hash. `npm ci` (`npm run setup`, the image, the checks) installs that and nothing else.
- Nothing runs while a package is installed (`ignore-scripts` in each `.npmrc`).
- A dependency is added or raised by hand, one at a time: `npm install <name>@<version>` in `server/` or `web/`, which needs npm 11.10 or later. The `.npmrc` there saves the exact version, refuses a release less than a week old and a dependency taken from a git repository. Read what changed in the lockfile before you commit it, and say in the pull request why the dependency is needed or what the newer version brings.

A new dependency has to earn its place: the server has a handful, and what a few lines of our own do is not a reason for one.

## Changes to stored data

The database's schema changes only by adding a migration at the end of the list in `server/src/control/db.ts`; a migration that shipped is never edited. The formats of `factory.yaml`, the recipes and the files under `data/` are read by installations that already have them: a change has to read what was written before it.

## Pull requests

- One subject per pull request, with what it changes and why, and how it was checked.
- Commit messages say what the change does, starting with a verb in the imperative, and why in the body when the title does not.
- `npm run check` passes.
