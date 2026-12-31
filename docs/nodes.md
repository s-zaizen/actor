# Nodes

Tasks run on nodes. A node is a machine with Docker on which actor's agent runs; the machine the server is on is usually the first.

## Agents

The agent connects to the server, never the other way round. It joins once with the join token, gets a key of its own, and from then on keeps asking the server for work. For each job it starts a worker (`server/src/node/worker.ts`), hands it the task, the definition, the recipe and the credentials, and carries back what happens. Nothing is configured on a node, and it keeps no credentials between jobs. The clone, the containers and the caches of a task are on its node, and the task stays there until it is done.

A job goes on while the server is away. The agent keeps its messages and delivers them when the server is back, and the server takes up the tasks its agents report. An agent that stops takes its jobs with it; a node that stays silent is shown as not responding and gets no new tasks.

Run without containers (`npm start`), the server starts an agent for its own machine, named `local`; `ACTOR_LOCAL_AGENT=0` turns that off.

## Adding a machine

Open "Add a node" under "Where tasks run" on the settings page, and run the command it shows on the machine:

```sh
curl -fsS http://<server>:12001/join.sh | ACTOR_JOIN_TOKEN=<token> sh
```

The script fetches the agent's image from the server, so the machine needs Docker and nothing else, and starts the agent as a container that restarts with the machine. The node shows on the page within seconds, with its CPUs, memory and disk, and whether it reaches GitHub; a node that does not gets no tasks. `ACTOR_NODE_NAME`, `ACTOR_DATA`, `ACTOR_NODE_CPUS` and `ACTOR_NODE_MEMORY` change its name, where it keeps its data, and what tasks may use there; `ACTOR_CGROUP_PARENT` and `ACTOR_TASK_RUNTIME` are below. `DOCKER_SOCKET` names Docker's socket where it is not `/var/run/docker.sock`.

The server takes agents on a listener of its own (`ACTOR_AGENT_HOST`, `ACTOR_AGENT_PORT`; by default `127.0.0.1` and the page's port plus one), apart from the page's, so that it can be opened to the nodes' network only. `ACTOR_AGENT_ALLOW` limits the IPv4 ranges it answers, and `ACTOR_AGENT_URL` is the address machines are told to join at. Before the first machine joins, put the image it hands out into its data folder: `docker save actor | gzip > <data>/agent-image.tar.gz`. Without that file the script gets nothing to load.

## Where a task goes

A task asks for CPUs and memory: what its repository's recipe says under `resources`, else one and a half times the memory earlier tasks were seen to hold, else 4 CPUs and 8 GiB. What was seen rises at once with a run that holds more, and comes down by three in a hundred with each run that holds less, so one unusually large run is forgotten in time. The server places it on a node with that much free, preferring the node that already has the repository's caches, and makes it wait when no node has room. Each node gives tasks all its CPUs and 80% of Docker's memory unless you set less on the settings page. The memory is a limit on each container of the task; the CPUs are a weight, so a task alone on a node may use every core. A process stopped for reaching the limit fails the task with a message that says so.

A new task is also not placed on a node whose free memory right now is less than the task is given there plus 4 GiB, or whose Docker disk has less free than 100 GiB or a tenth of the disk, whichever is smaller. A node too small ever to have that much memory free, such as a laptop whose Docker has 8 GiB, is asked for no more than the 80% that tasks may use there. Removing caches and saved environments on the settings page frees disk.

## A shared pool

A node can hold all its tasks in one shared pool instead. Make a cgroup with a memory limit on the node (with systemd, a slice such as `actor.slice` with `MemoryMax=`) and start the agent with `ACTOR_CGROUP_PARENT=actor.slice`. The node then shows the pool on the settings page, every container of a task is created under it, and what a task asks for only decides where it is placed: a task may grow past it while the pool has room, up to half the pool per container. A task expected to hold more than the pool's size is not placed on that node at all. The CPUs tasks ask for are not added up there, since the pool's tasks share the cores: a new task waits only while the node's load average is at or above its CPUs. The pool's limit is what protects everything else on the machine, and a CPU weight on the same cgroup makes tasks yield the cores when something else wants them. When the pool runs out, the kernel stops a process in one of the tasks, and that task fails with a message that says the pool was full. A pool without a memory limit is not used.

## Containers that start containers

A repository whose tests start containers asks for a privileged container, and in one, root is root on the node. Install [Sysbox](https://github.com/nestybox/sysbox) on the node and start the agent with `ACTOR_TASK_RUNTIME=sysbox-runc`: the container a task's work runs in is then started with that runtime, where root is an ordinary user on the node and a Docker inside still works. The containers of the recipe's services stay on Docker's default runtime.

The same runtime is what lets a check stage run a repository's CI on the node ([the definition](definition.md#a-stage-actor-runs-itself)): the workflows start containers of their own, and get a Docker of their own to do it in. A node without it runs the recipe's check commands in their place.

## Saved environments across nodes

A repository's saved environment ([environments](environments.md#caches-and-saved-environments)) crosses nodes through the server. The node that saves one hands it over (`data/snapshots`: one per repository as it was created, and one more with what the repository's recipe has installed in it), and a node that lacks it loads it from there instead of creating the environment from the start. Caches are not shared between nodes; a node that lacks one starts it empty.

## Tasks that wait

A task that waits for the operator needs its clone, which is on the node's disk, and no running process. After 30 minutes in review, or failed (`ACTOR_REVIEW_IDLE_MINUTES`; 0 keeps them running), actor stops the task's containers and keeps them. Reading the report and the changes, approving and publishing work as before; sent back, let go on or run again, the task starts its containers again as it prepares. So does a [preview](environments.md#previews) of the task, which keeps them running while it is up; they idle again from its end.

## Commands that wait

A command that waits for something that never comes holds its stage for as long as the agent gave it, which can be half an hour. While a task runs, its node looks at the task's containers every 20 seconds. When a command the agent started has sat there for 10 minutes, and the containers together used less than a quarter of one core all that time, the task's record says so, with the command. actor does not end the command: one that waits for a download, or for another machine, looks the same. The note names the command's own time limit where it has one, and the operator who reads it can stop the task and run it again.

How long a command may run is the agent's to say, call by call. Claude Code's own tool ends a command it was given no limit for after a few minutes. pi's has no such limit, so actor gives pi one in every environment: an extension in pi's own folder there (`~/.actor-pi/agent/extensions`) that ends a command after 10 minutes unless the model gave it a limit of its own. The stage is told so.

## A place that cannot answer

A place a model is asked at (the Claude account, OpenRouter, your own model) can be busy, or can refuse the account the calls are made with. The two are handled apart.

- **Busy** (too many requests, overloaded, a server's error): the agent asks again by itself. Claude Code and Codex do so as they come. pi gives up after 14 seconds when left to itself, so actor sets it, in every environment (`~/.actor-pi/agent/settings.json`), to ask again after 2 seconds, then after twice as long each time and never more than a minute, nine times: about five minutes. Each wait is said in the task's record. A stage fails only when the place is still busy after that.
- **Refused for the account** (a key that is wrong or past its date, no credit left, a plan's limit reached): every call there ends the same way until that is put right, so no task is failed for it. The task that met the refusal goes back to the line, and no task that would ask that place is started; each says in its record why it waits, and the journal says once that the place is held. A minute later one task is let through to try (`ACTOR_HOLD_TRIAL_SECONDS`), then after twice as long each time, a quarter of an hour at the most. The first answer it gets ends the hold, and so does saving that connection again in the settings; the tasks that waited then go on, each from the stage it was in. Tasks whose stages ask another place run all the while.

## Restarts

A restart of a node's agent fails the tasks that were running there. A restart of the server does not: the agents keep the jobs going and report them when the server is back. "Run again" on a failed task continues it in the same checkout and in its agent's conversation, from the stage it was in; the stages that had ended are not repeated. Claude Code's conversation is kept on the node, pi's and Codex's in the task's environment. A preview does not outlast either restart: its node ends the application, and the button starts it again.
