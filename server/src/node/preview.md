This repository's work is reviewed by a person, who wants to open the application in a browser and try what was changed. Work out how the application is started here, and write it down. Do not change any file of the repository.

## What is known

The environment this runs in is the one the work was done in. The repository's recipe has already been carried out: the services below are running, its variables are set, and its setup has run.

```json
{{recipe}}
```

## How to find out

- Read the README, AGENTS.md / CLAUDE.md, the scripts in package.json and its kind, a justfile or Makefile, the Compose files and `.devcontainer`.
- The command you write down is started for you afterwards. You may start it yourself to see that it comes up and which port it opens; end it again before you finish.

## What to write

Write `.actor/preview.json`, in this form:

```json
{ "command": "pnpm dev --port 3000", "port": 3000, "path": "/" }
```

- `command` starts the application that a person opens in a browser: the development server of a web front end, or the server that serves the pages. It has to keep running in the foreground. It runs with `bash -lc` in the repository's root, with the recipe's variables set. Where something has to be built first, join it on with `&&`.
- `port` is the port it listens on. Say the port in the command where the tool allows it, so that the two cannot differ.
- `path` is the page to open first, when that is not `/`. Leave it out otherwise.
- `env`, where needed, is variables for this command alone, as pairs of a name and a value.
- `timeout`, where needed, is how many seconds the port may take to open (300 when left out).

The browser reaches the application through actor, which sends its requests on to the port from inside the environment, as requests for `localhost:<port>`. The application may therefore listen on `localhost` alone, and needs no setting that names another host.

A development server is right: the person tries the change, and a build for production takes longer and hides errors.

If the repository has nothing a browser could open (a library, a command-line tool, an API with no pages of its own), write `null` as the whole file.
