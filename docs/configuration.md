# Configuration

Most of actor is configured on its settings page: the definition, the credentials, each repository's recipe and variables, the nodes, and the skills and tools. What the page cannot set is read from the environment when a process starts. `npm start` reads `.env` at the root of the installation as well (see `.env.example`); a value saved on the settings page wins over the environment.

## The server

| Variable | Default | Meaning |
| --- | --- | --- |
| `ACTOR_DATA` | `data/` of the installation | Where the server keeps what it knows (below). Under Compose, an absolute host path. |
| `ACTOR_HOST`, `ACTOR_PORT` | `127.0.0.1`, `12000` | Where the page and its API listen. |
| `ACTOR_ACCESS_TOKEN` | none | When set, the page asks for this token before it shows anything. |
| `ACTOR_AGENT_HOST`, `ACTOR_AGENT_PORT` | `127.0.0.1`, the page's port plus one | Where the nodes' agents reach the server: a listener of its own, to be opened to the nodes' network only. |
| `ACTOR_AGENT_URL` | `http://<agent host>:<agent port>` | The address a joining machine is told to use. |
| `ACTOR_AGENT_ALLOW` | any | IPv4 ranges the agents' listener answers, separated by commas (`10.0.0.0/8,192.168.1.0/24`). |
| `ACTOR_AGENT_IMAGE` | `actor` | The image a joining machine runs the agent from. |
| `ACTOR_LOCAL_AGENT` | on | `0` keeps the server from running an agent for its own machine. |
| `ACTOR_REVIEW_IDLE_MINUTES` | `30` | Minutes a task waits for review before its containers are stopped; `0` keeps them running. |
| `ACTOR_OTLP_ENDPOINT` | none | An OTLP/HTTP address (ending in `/v1/traces`) to send each stage's run to as a trace. |
| `ACTOR_ROOT` | the folder above `server/` | Where the installation is: `factory.yaml`, `stages/`, `scorers/` and the built page. |
| `CLAUDE_CODE_OAUTH_TOKEN` | none | The token `claude setup-token` prints. Also settable on the page. |
| `GH_TOKEN` | the host's `gh` login | A GitHub token for cloning, pushing and pull requests. Also settable on the page. |
| `ACTOR_GIT_NAME`, `ACTOR_GIT_EMAIL` | git's own configuration | The author of actor's commits. Also settable on the page. |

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

`ACTOR_NODE_KEY` is set by the agent for its workers; it is not configuration.

## With Compose

`compose.yaml` runs the server and this machine's agent as its first node. It reads `ACTOR_DATA` (required, an absolute host path), `ACTOR_PORT`, `ACTOR_ACCESS_TOKEN`, `CLAUDE_CODE_OAUTH_TOKEN`, `GH_TOKEN`, `ACTOR_GIT_NAME`, `ACTOR_GIT_EMAIL`, `ACTOR_NODE_NAME`, `ACTOR_AGENT_URL`, and `ACTOR_AGENT_BIND`, the address the agents' listener is published on (`127.0.0.1` by default; open it to the nodes' network to let other machines join). No other variable of `.env` reaches the containers: add the ones you need to `compose.yaml`.

## What is kept where

Everything is under the server's data folder; a node keeps only checkouts, caches and containers.

| Path | What it is |
| --- | --- |
| `actor.db` | SQLite (`node:sqlite`): the tasks and their records, the journal, the nodes' samples, the proposals and the scores. Changes to its schema are a numbered list in `server/src/control/db.ts`; the database counts the ones it has had. |
| `factory.yaml` | The definition saved from the settings page. While it exists, it replaces the shipped `factory.yaml`. |
| `recipes/`, `proposals/` | Each repository's recipe, and the correction a task proposed to it. |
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
