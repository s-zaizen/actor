# Architecture

How actor's parts fit together: the parts and what they talk to, a task's path, what is kept where, the loops that improve the factory, and where each of these is in the code.

## The parts

One server, any number of nodes. The server keeps everything actor knows and decides which node runs what. A node runs tasks in containers and keeps nothing between jobs but checkouts, caches and saved environments. The machine the server is on is usually a node too.

```mermaid
flowchart LR
  operator([Operator])

  subgraph server_machine [Server machine]
    page["Page<br/>web/ (React)"]
    control["Server<br/>server/src/control<br/>API :12000 · agents :12001<br/>preview :12002"]
    data[("data/<br/>actor.db · factory.yaml<br/>recipes · secrets · skills<br/>snapshots · shots")]
    reader["Claude Code, no tools<br/>(self improvement, scorers)"]
    page --- control
    control --- data
    control --> reader
  end

  subgraph node_a [Node]
    agent_a["Agent<br/>server/src/node"]
    subgraph task_a [One task]
      work_a["Work container<br/>devcontainer · Claude Code<br/>skills · tools"]
      services_a["Services of the recipe<br/>database, backend, …"]
      work_a --- services_a
    end
    agent_a --> work_a
  end

  subgraph node_b [Another node]
    agent_b["Agent"]
    task_b["Tasks"]
    agent_b --> task_b
  end

  github[(GitHub)]
  anthropic[(Anthropic)]
  viewer[(Trace viewer,<br/>when set)]

  operator --> page
  agent_a -- "asks for work, reports" --> control
  agent_b -- "asks for work, reports" --> control
  agent_a -- "clone, push, pull request" --> github
  work_a -- "claude -p" --> anthropic
  reader --> anthropic
  control -. "OTLP" .-> viewer
```

- Every connection between the two sides goes from a node to the server (`:12001`), never the other way. A node can therefore sit behind the server's network without a listener of its own. A [preview](environments.md#previews) keeps to that: the browser's requests come to a third listener of the server's (`:12002`) and go to the application down connections the node opened.
- `core/` holds what both sides share; `control/` and `node/` never import each other, and speak through `core/protocol.ts`.
- A task has a network of its own. Its work container and its services see each other and nothing of another task.

## A task's path

1. **Environment**: a clone of the repository on a branch of its own, and its development environment started with the devcontainer CLI, with nothing published on the host and nothing shared with other tasks but the caches the recipe names. ([Environments and recipes](environments.md))
2. **Recipe**: the services that run beside the repository are started on the task's own network, and the project's setup runs. In a repository's first task, the agent works the recipe out, and corrects it when a start fails.
3. **Stages**: one call of the agent per stage (`claude -p` for Claude Code), all in one session of it, with the stage's prompt on the agent's input. The shipped line goes from the request to the pull request: triage, plan, implement, verify, and the preparation of the pull request, which runs what the CI runs; each ends in a report of fixed sections. A message you send while a stage runs reaches the next stage. ([The definition](definition.md))
4. **Review**: the task waits with its reports and its diff. Approve it, or write what to fix and send it back: the stages run again from the second one. **Preview** starts the task's application in its environment and gives a link to it, to try the change in a browser first ([previews](environments.md#previews)). A question asked there is answered from the task's record (the request, the reports, what was said, the diff) on the model of its last stage, without starting anything, and the task goes on waiting.
5. **Pull request**: on approval actor commits, pushes the branch, opens a draft pull request written into the repository's template, and removes the task's containers and clone.

The same, as what goes between the operator, the server and the node:

```mermaid
sequenceDiagram
  actor O as Operator
  participant S as Server
  participant N as Node (agent + worker)
  participant C as Work container
  participant G as GitHub

  O->>S: request + repository
  S->>S: place it: a node with room, the one with the repository's caches first
  N->>S: poll
  S-->>N: job: task, definition, recipe, credentials, skills and tools
  N->>G: clone (from the node's own copy)
  N->>C: start the environment (the saved one if there is one)
  N->>C: start the recipe's services, run its setup, put the skills and tools in
  loop each stage of the line
    N->>C: claude -p (the stage's instructions, one session)
    C-->>N: stream of what it does
    N-->>S: events, then the stage's report (and its pictures)
    Note over N,S: the stage may say the next one is skipped,<br/>or that the operator has to look first (a gate)
  end
  S-->>O: review: reports + diff
  opt ask
    O->>S: a question
    S-->>O: an answer from the task's record, on the model<br/>of its last stage; no node, no container
  end
  alt approve
    O->>S: approve
    S-->>N: publish
    N->>G: commit, push, draft pull request
    N->>N: remove containers, network, clone
  else send back
    O->>S: what to fix
    S-->>N: run the stages again with those words,<br/>from the second stage on
  end
```

A task waiting for review keeps its clone and its stopped containers on its node; that is why a task stays on the node it started on.

## Models and the agents that run them

A model is named by one string, in the definition, on a stage or on a task, and is asked in one of three places. The name alone says which (`sourceOf` in `server/src/core/source.ts`), and everything that differs between them follows from that, at two seams:

| | Claude's | The operator's own | OpenRouter's |
| --- | --- | --- | --- |
| Named | by Anthropic's name | by the name saved with its address | `openrouter/<name>`, with `@<provider>` to choose one |
| On the server: a `Connection` (`control/models.ts`) | the Claude account | its API | the key and the chosen models |
| On a node: an `Agent` (`node/call.ts`) | Claude Code | pi, or Claude Code pointed at its API | pi, or Claude Code or Codex pointed at OpenRouter (not for a model with a provider chosen) |

A `Connection` is what the server does with the models of one place: say which there are to choose, say why the place does not answer, and ask a model one question without tools (Self Improvement and the scorers). An `Agent` is a coding agent that runs a stage in a task's environment. `call` chooses it and does once what is the same for every agent: what the stage is told of its environment, its time limit, the commands underway, what it cost, and what is said of a run that ends without a word. The agent itself knows only how it is started, how its conversation goes on, how it is asked for the report form and how its cost is counted, and it turns what it prints into the events the record is read by (`core/stream.ts`, the lines Claude Code prints).

Which agent runs the operator's own model or OpenRouter's is chosen on the settings page for each place, and kept with the place's credentials; Claude Code there is the same `claudeCode`, given the place's address and key and pricing its tokens by the place (`pointed` and `repriced` in `node/claude.ts`). Another place to ask models is a third kind in `sourceOf`, a `Connection`, and an agent to run it: pi, where pi can be told of it, or Claude Code, where the place speaks Anthropic's Messages.

## What is kept where

```mermaid
flowchart TB
  subgraph server [Server: data/]
    db[("actor.db<br/>tasks, events, journal, samples,<br/>proposals, scores")]
    definition["factory.yaml<br/>the definition"]
    recipes["recipes/<br/>one per repository"]
    snapshots["snapshots/<br/>one saved environment<br/>per repository (docker save)"]
    secrets["secrets.json · nodes.json"]
    skills["equipment.json · skills/"]
  end

  subgraph node1 [Node that created the environment]
    image1["actor-env-…:hash<br/>saved environment"]
    cache1["cache volumes"]
    work1["work/&lt;task&gt;<br/>clone + containers"]
  end

  subgraph node2 [Node that lacks it]
    image2["actor-env-…:hash"]
  end

  image1 -- "PUT /agent/snapshots<br/>after saving" --> snapshots
  snapshots -- "GET /agent/snapshots<br/>before creating" --> image2
  definition -. "with each job" .-> node1
  recipes -. "with each job" .-> node1
  secrets -. "with each job" .-> node1
  skills -. "with each job" .-> node1
```

- A saved environment is the work container as it is right after creation: image built, creation scripts run, Claude Code installed. Its tag is a hash of what defines the environment, so the same name is the same content on every node, and a change to the repository's devcontainer makes a new one.
- A node that saves one hands it to the server. A node that is to start a task and lacks it asks the server before creating it from the start. That is all the synchronisation there is.
- Not shared between nodes: cache volumes (refilled when missing), a running or waiting task's clone and containers, and the contents of its services' volumes.

## The loops that improve the factory

```mermaid
flowchart LR
  records[("Tasks' records<br/>figures · send-back words<br/>errors · stage reports")]
  definition["Definition<br/>factory.yaml"]
  earlier["Earlier proposals<br/>and the answers to them"]
  look["Self Improvement<br/>Claude Code, no tools"]
  scorers["Scorers<br/>Claude Code, no tools"]
  proposals["Proposals<br/>problem · edit · effect · tasks"]
  operator([Operator])

  records --> look
  definition --> look
  earlier --> look
  look --> proposals
  proposals --> operator
  operator -- "approve: written in" --> definition
  operator -- "reject, with a reason" --> earlier
  records --> scorers
  scorers -- "labels on results" --> operator
  definition -- "the next task runs on it" --> records
```

- A look starts by itself once enough tasks were sent back, failed or discarded, or came to their end, since the last one (`improve` in the definition; counted from the journal, each task once), and when the operator asks for it on the Self Improvement page. It reads the last 14 days, the tasks that were sent back or lost first.
- An approved proposal is watched: after ten tasks the figure it named is compared before and after, and a model judges whether the change worked (`control/effect.ts`). One that did nothing or harm is put to the operator.
- A proposal to the definition is a replacement in its YAML. One whose text no longer stands in the definition cannot be approved; an approved one can be taken out again.
- What is improved is the factory itself: the definition every repository's tasks run on. A repository's recipe is no part of it, and changes only by the operator's hand.
- Where the factory carries goals through, a look it makes by itself is at that repository alone, and changes the instructions of one stage as the repository's own without an approval; the factory takes the change out again when it is judged to have done nothing or harm.

## Limits

- A task changes one repository. Companion services run from their base branch and are not changed.
- Companion services are started for every task of the repository, also for one that would not need them. Each task starts their environments again, from the saved image where there is one; only the folders listed as caches carry their data over.
- A task runs on one node; nothing moves it to another. Without a pool, the memory limit applies to each container, so a task with several busy containers can hold more than it asked for.
- Repositories are on GitHub: the pull request is opened with `gh`.
- A restart of a node's agent fails the tasks that were running there. A restart of the server does not; "Run again" continues a failed task in the same checkout and agent session, from the stage it was in.

## The code

```
server/src/
  main.ts        the server's entry: the page and its API, the agents' listener, the previews' listener,
                 the server's rounds, and this machine's own agent
  agent.ts       a node's entry, for an agent started on its own
  core/          the factory's own terms, shared by both sides: a task, the definition and its flow of
                 stages, a recipe, a report form, the pull request template, the credentials, where a model
                 is asked, the events an agent's run leaves, the protocol the two sides speak, and actor's
                 own log (logger.ts; log.ts is a stage's running record)
  control/       the server
    db.ts            the database and its migrations
    definition.ts    the definition in use: the shipped one, or the one saved from the settings page
    recipes.ts       each repository's recipe
    equipment.ts     the skills and tools of this installation, and which are on
    connections.ts   whether Claude, GitHub and the other models can be reached, and as whom
    models.ts        the models by where each is asked: which there are to choose, whether the place
                     answers, and a question without tools
    scheduler.ts     the line of waiting tasks and their lifecycle
    placement.ts     which node a task goes to
    events.ts        a task's record and row as the server changes them
    record.ts        the part of a task's record the page draws
    attachments.ts   the files handed over with a request
    journal.ts       what actor did with tasks and nodes, one line each
    nodes.ts         the nodes that joined, and the jobs handed to each
    fleet.ts         the nodes as the settings page shows them, and their samples
    upkeep.ts        following pull requests, pruning the journal
    goals.ts         the goals: what a goal's own runs settled and asked for, its tasks started, approved,
                     sent back and merged, round after round, and where a goal stops
    runs.ts          a record cut into the runs of its stages
    metrics.ts       what Claude Code spent, from the records
    flows.ts         what came of the requests, from the records and the journal
    traces.ts        the runs as OpenTelemetry traces
    consult.ts       the server's own question to a model, and the tasks' records as it reads them
    improve.ts       Self Improvement
    scorers.ts       the scorers
    comparison.ts    a task and its repeats side by side
    preview.ts       the preview that is up: its state, and the node's connections its requests go down
    http/            the routes, one file per subject; agents.ts is the agents' listener, preview.ts the
                     previews', logged.ts what the log hears of each request
  node/          the work on a task, on the node that holds it: the clone, the environment, the services and
                 the recipe, the calls of the coding agents, the stages, publishing, a preview (runner.ts picks
                 the part by the job; call.ts is what a call is whichever agent makes it, claude.ts and pi.ts
                 the two agents)
server/test/     core/, control/ and node/ test one module each; factory/ runs the whole factory with
                 stand-ins for Docker, Claude Code and GitHub (support/); see docs/testing.md
web/src/
  app/           the shell around every page
  features/      tasks (the lists and starting one), task (one task's page: record, changes, review),
                 factory (the settings), journal, improve
  components/, hooks/, lib/, locales/    what the features share; lib/types.ts is what the server answers
web/test/        tests of what the page computes without drawing
stages/          the shipped stages' instructions, the workflow of a goal's own run (factory.yaml, factory.md), and the design template (design.md)
scorers/         the scorers, one folder each
```

`core/` imports neither side. `control/` and `node/` never import each other: everything between them goes through `core/protocol.ts`, so a node can be another machine. `main.ts` alone starts both, because the machine the server is on is a node too. Importing a module starts nothing: the server's rounds (the line of waiting tasks, the nodes' attendance, the pull requests, the journal's pruning) are started by `main.ts`. In the page, a feature imports from the shared base and not from another feature.
