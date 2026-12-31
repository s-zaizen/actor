# Environments and recipes

A task works in an environment of its own: a clone of the repository and the containers the repository's own development setup describes, with whatever has to run beside it. This page covers how that environment is chosen and started, what Claude Code is told about it, and what is kept between tasks.

## The environment

A task's clone is made under `data/work/<task>/` on its node, on a branch `actor/<task>`, from actor's own copy of the repository under `data/cache/`, so only new commits are downloaded. The environment follows from what the repository holds, best first:

1. its devcontainer (`.devcontainer/devcontainer.json`, `.devcontainer.json`, or one under `.devcontainer/<name>/`);
2. its Compose file (`compose.yaml` and its other names): the service built from the repository, else the first;
3. its `Dockerfile`;
4. a standard Ubuntu image with the toolchains its files ask for (Node.js, Rust, Go, Python).

A Compose file or a Dockerfile often describes production rather than development: when Claude Code cannot run in one, the next is tried. Every kind is started with the [devcontainer CLI](https://github.com/devcontainers/cli).

actor starts an environment with changes of its own, written to `.devcontainer/.actor.*` in the clone and never committed:

- a Compose project name of its own, so that a clone named like the operator's own checkout does not attach to the operator's devcontainer;
- no host network and no published ports, so that tasks running side by side cannot collide;
- an init as the container's first process (`init`), unless the repository's devcontainer sets `init: false`: a process whose parent ended first is handed to the first process, and a `sleep infinity` there never reaps it, so every such process stayed a zombie for the task's whole life and made the task's process count grow by hundreds;
- the task's limits on memory and CPU, and its node's shared pool and container runtime where the node has them ([nodes](nodes.md));
- `CLAUDE_CODE_OAUTH_TOKEN` and the repository's variables in the container's environment, passed through the CLI's own environment rather than written to a file.

The devcontainer CLI runs with `HOME` set to `data/home`: a devcontainer that mounts `~/.claude` would otherwise hand a task the operator's own Claude settings, hooks and memory.

While a task is being prepared, the page shows where it is: the image build, each of the repository's own setup scripts, each service's start and each setup step, with the latest line of output and how long it has been at it.

## The recipe

What a project expects before work can start is the same for every task, and nobody should have to choose it per task. In a repository's first task, Claude Code reads the repository (and the other repositories of the definition, which are put beside it to be read) and writes a recipe:

| Part | What it says |
| --- | --- |
| `services` | What has to run beside it, in order: an image as it is (a database), or another repository of the definition started in its own environment with a command. Each has a name, which is its host name on the task's own network, and a port actor waits for. |
| `env` | The environment variables that point the repository at the services. |
| `install` | What the environment itself lacks for the work: system packages, a browser, fonts. Installed once and kept with the saved environment (below). |
| `setup` | The project's own setup commands: install, build, migrate, seed. Run in every task. |
| `checks` | The project's tests and checks; the stages are told to run the ones a change touches. A stage actor runs itself (`check` in the definition) runs them all, with no agent, and tells what the change broke from what failed before it. |
| `secrets` | The names of the values only the operator has, with what each is for. |
| `caches` | Folders kept between tasks (below). |
| `resources` | What one task needs: CPUs, and memory in GiB. |
| `preview` | How the application is started for the operator to try ([below](#previews)): a command and the port it listens on. `null` for a repository with nothing a browser could open. |
| `ci` | How the repository's own CI is run by a stage that checks the work ([the definition](definition.md#a-stage-actor-runs-itself)): `workflows`, the GitHub Actions workflow files a pull request has to pass (every workflow a pull request starts when empty); `runners`, a `runs-on` label and the image its jobs run in, where that is not the usual one; `vars`, what the workflows read as `vars.NAME`. `null` for a repository whose CI is not run on the nodes. |
| `missing` | What could not be set up, and why. |
| `known` | Checks seen to fail on the unchanged base, so that later tasks do not take them for their own doing. |
| `notes` | What whoever works there should know. |

The instructions Claude Code gets for this are `server/src/node/environment.md`. The recipe is kept in `data/recipes/` and later tasks start from it. actor installs what the recipe lists under `install`, starts the services on the task's network, waits for each port, then runs the setup. When a start or the setup fails, Claude Code gets the failure and corrects the recipe, twice at most. A recipe the operator wrote or edited is not rewritten by Claude Code.

Every stage is told what runs, which variables are set, what the setup did, which checks the project defines, which values are missing, which checks are known to fail, and what it may use of the node: its memory, which is a limit, and its CPUs, which are a share that grows to every core while the node is not busy. It is told to give each command a time limit that fits it. A failure that is not among the known ones is the change's doing until the stage has seen the same check fail without the change. The stages do not change the recipe: it changes when the operator edits it on the settings page, or resets it there for the next task to work out again.

## Previews

A change to something with a screen is best judged by using it. While a task waits for review, **Preview** at the head of its page starts the repository's application in the task's own environment, from the task's checkout, and gives a link to it.

- What is started is the recipe's `preview`: a `command` that keeps running, the `port` it listens on, and where needed the `path` to open first, variables of its own (`env`) and how long the port may take (`timeout`, 300 seconds by default). The recipe's services, variables and setup are in place before it. Where something a stage left running in the environment already listens on the port, the task's containers are stopped and started again first, as they are after a wait in review. A recipe Claude Code wrote before recipes had the part has it worked out at the first preview (`server/src/node/preview.md`), which is kept in the task's record and counted in its cost; an operator's own recipe is the operator's to complete, on the settings page.
- The link is the address you reach actor's page at, on the preview's port (`ACTOR_PREVIEW_PORT`, the page's port plus two). The server sends each request on to the application down a connection the task's node opened, so a node needs no port of its own for it, and the application's port is published nowhere. The application is asked as `localhost:<port>`, with `Origin` and `Referer` to match, which is what a development server expects; a redirect to its own address leads back to the link.
- One preview is up at a time: starting another task's ends it. A preview ends when you stop it, when its task is sent back, approved or discarded, and after 30 minutes without a request (`ACTOR_PREVIEW_IDLE_MINUTES`). While it is up it counts against its node as a run of the task would.
- What it does not do: an application whose pages call a second port of their own from the browser (an API on another port) is reached on the one port only; addresses the application writes into its pages as `http://localhost:<port>/…` are not rewritten; and a feature the browser gives only to `https` or `localhost` is not there when the link is a plain address on your network.

A preview runs what the task made, so its page is kept apart from actor's: see [security](security.md).

## Variables and secrets

A repository's variables and secrets (API keys, client secrets, anything its `.env` would hold) are entered on the settings page, by name; a recipe lists the names it could use. They are saved in `data/secrets.json`, never sent back to the page, and reach the repository's environment and the services started from repositories as environment variables. A recipe passes one on under another name, or to a service started from an image, by writing `${NAME}` in a value.

## Caches and saved environments

A task's clone, branch, containers, database and network are its own. What is shared is only what a recipe lists under `caches`: folders of an environment that hold downloaded dependencies or build output, such as a pnpm store or cargo's `target` and registry. Each is a Docker volume per repository and folder, mounted into every task of that repository and kept when a task ends, so that a later task downloads and builds only what changed.

The environment itself is kept too. Once a repository's environment has been created on a node (its image built, its features installed, its creation scripts run), actor saves the container as an image, before anything of the task is in it. The repository's next task on that node starts from the saved image and skips the build and the scripts `onCreateCommand`, `updateContentCommand` and `postCreateCommand`. The image is named after what defines the environment, so a change to the repository's `.devcontainer`, Compose file or `Dockerfile` makes a new one, and an environment that does not start from its saved image is created from the start again. A node that saves an environment hands it to the server, and a node that lacks it loads it from there ([nodes](nodes.md)).

What a recipe lists under `install` is kept the same way. In an environment as it was created, actor runs those commands and saves the result as a second image beside the first, named after the commands as well. A task starts from that one where there is one, and installs nothing; where the commands have changed, it starts from the environment as it was created, installs, and saves anew. Only an environment in which nothing else has happened is saved: the task in which the agent writes a repository's first recipe installs for itself, and the next task saves. What `setup` does is not kept: it runs in every task, on that task's clone.

Where a repository has no recipe yet, or no environment saved on a node with what its recipe installs, one task there makes it, and the repository's other tasks that started beside it wait: tasks that start together, as a goal's do, would otherwise each build the same image, run the same installs and have the agent correct the same recipe at once. A task that waited starts from what the first saved, with the recipe as the first left it. Where nothing is left to make, nobody waits.

A cache whose folder is under the home of the environment's user, such as `~/.local/share/pnpm/store`, is mounted at a place Docker has to make, as root's, with every folder above it that the image does not have. actor hands those folders to the environment's user when the environment starts, so that what is installed under the home afterwards finds it writable.

The settings page lists each node's caches and saved environments with their sizes, and removes one on request.

## Skills and tools

A task's environment can be given more than the repository holds. The settings page lists both kinds, each on or off; what is on goes into the environment from the next task, and the task's preparation report names what it got.

- **Skills** are folders with a `SKILL.md`, as Claude Code reads them. Paste a GitHub repository, or the URL of a folder in one; actor shows each skill it finds there with its `SKILL.md` and whether it holds scripts, and the one you add is fetched at that commit and kept under `data/skills/`. It stays at that commit until you ask for the newest. For a task, the skills that are on are written to `~/.claude/skills/` in the environment, outside the clone, so they never show in a diff; a skill the repository has itself (`.claude/skills/`) is used as always. A skill is instructions and scripts someone else wrote, and it runs beside the repository's code and credentials: read it before you add it.
- **Tools** are programs installed in the environment: the ones listed in `server/src/core/equipment.ts`, each at one version. They are kept in a cache of the repository (`/opt/actor-tools`), so only a repository's first task on a node downloads them, and the stages are told what is there. A tool that cannot be installed is said in the record and the task goes on without it.
  - `agent-browser` lets the stages drive a browser from the shell, for looking at a user interface and taking screenshots. It is the driver alone. The browser is a Chromium in the environment: actor fetches none, and in particular not the build of Chrome that `agent-browser` would fetch for itself, which comes under Google's terms. Where an environment has no Chromium, the stages are told to install it, not Google Chrome, and to write how into the recipe's `install`, so that it is installed once and kept with the saved environment.
  - `higgsfield` has an image model of [Higgsfield](https://docs.higgsfield.ai/)'s draw a page whole before it is built, for the task to design from (the command `picture`, which keeps the picture in the repository). It needs the server's `ACTOR_HIGGSFIELD_KEY` and a prepaid balance at Higgsfield, and Node.js in the environment; a task makes eight pictures at most, those asked for side by side among them, and what each cost is counted into the task's cost from the moment it is made, whether or not its file arrives, and listed on [the goal's page](definition.md#goals) by what was asked of Higgsfield. With [the design template](definition.md#the-design-template) on, the pictures are the design: the task that lays a goal's ground has every page drawn, telling the image model what each page is for and leaving its look to it, and sets the theme from them; each page's task builds its page after its picture, which stands where it and the template differ on how something looks; and that a page shows what its picture shows is one of the goal's conditions.
  - `rtk` (its Apache-2.0 edition) shortens the output of commands before the agent reads it. Whether that lowers a task's cost depends on the task, so it is off until you have compared runs with and without it. `rtk gain` in a task's environment says what it saved there. An agent that wants a command's output as it is goes around it with `rtk bypass`; where most commands are run that way, it saves little.

## Files that come with a request

Files can go along with a request: attach them in the composer (button, drop or paste; a dropped folder keeps its layout). The server keeps them in `data/attachments/<task>` until the task is done or discarded, the task's node fetches them into the clone under `.actor/attachments/`, which git there ignores, and the request tells Claude Code where they are. Up to 200 files and 200 MB per request. The box on a task's page takes files the same way, with words that send the task back or that are said while a stage runs: they join the task's attachments (a name it has already gets a number), are in the clone before the stage that hears the words, and the words tell where they are. A question takes no files: it is answered from the task's record.
