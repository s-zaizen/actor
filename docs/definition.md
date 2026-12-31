# The definition

The definition says which repositories the factory works on and what a task goes through. It is one YAML document: `factory.yaml` and the files under `stages/` as shipped, or the copy saved from the settings page (`data/factory.yaml`), which replaces them until it is reset. The settings page edits the repositories, the model and the stages in its rows, and the whole document as YAML; it also imports and exports it. The stages are put in order in its list, by dragging an entry's handle or with the up and down arrow keys on it. A stage is added there from one of the shipped stages as a template (its instructions, report items and conditions copied, to change once added) or empty, and each stage's report items are edited in its panel: name, kind, description, and whether the review points the item out. Every change applies to the next task, without a restart.

```yaml
repositories:
  app:
    github: owner/app
    base: main

agent:
  model: opus
  effort: medium

stages:
  - id: plan
    title: { ja: 計画, en: Plan }
    prompt: stages/plan.md
    effort: high
    report:
      - { key: approach, title: { ja: 方針, en: Approach }, type: text, description: "How you will do it, in two or three sentences." }
```

## Repositories

Each entry is named (`app` above) and the name is what the page shows.

| Field | Meaning |
| --- | --- |
| `github` | `owner/repo`. The repository is cloned, and its pull requests are opened, with `git` and `gh`. |
| `base` | The branch a task starts from and its pull request targets. The repository's default branch when left out. |
| `stages` | The stages this repository's tasks go through, where they differ from the factory's (below). |
| `pr_template` | The repository's pull request template. actor's own when left out. |
| `pr_title` | How a pull request's title is written here, in words. actor's short rule when left out. |
| `pr_branch` | How a branch is named here, in words. The repository's own guides decide when left out. |
| `pr_label` | The line a pull request's description ends with: Markdown, text or an image. A "powered by actor" badge when left out; none with `false`. |

## The agent

| Field | Meaning |
| --- | --- |
| `model` | A Claude Code model alias or full model name for every stage. Claude Code's own default when left out. |
| `effort` | `low`, `medium`, `high`, `xhigh` or `max`. Claude Code's own default when left out. |
| `harness` | The agent that runs the model: `pi`, `claude-code` or `codex`. The one chosen for the model's place in the connections when left out. Claude's models run on Claude Code only, the local model on pi or Claude Code, OpenRouter's on any, and one held to a provider on pi; a definition that names an agent that cannot run its model is refused. |
| `subagents` | The model the subagents of a stage run on. The stage's own model when left out. |

A stage can have a `model` and an `effort` of its own, and a task can be given its own in the composer. The task's choice comes first, then the stage's, then the agent's. A task's effort replaces every stage's. The shipped definition plans and verifies at `high` and implements at the agent's `medium`.

The settings page, the composer and the Compare tab offer only the efforts the model takes, as Anthropic and OpenRouter list them; the others are shown but cannot be chosen. Of your own model nothing is known, and every effort can be chosen. An effort written in the YAML, or the definition's where a task's model does not take it, goes to the agent as it is: Claude Code and pi take the nearest the model has, and OpenRouter gives a model the nearest one it has.

## Stages

Each stage is one `claude -p` call in the task's environment. All the stages of a task share one Claude Code session, so a later stage remembers what the earlier ones did.

| Field | Meaning |
| --- | --- |
| `id` | Lower-case letters, digits and `-`, starting with a letter. `prepare`, `review`, `publish`, `queued`, `done`, `end`, `skip` and `gate` are actor's own. |
| `title` | The stage's name on the pages: one text, or `{ ja: …, en: … }` with both. Claude Code and the pull request get the English. |
| `prompt` | A file of this installation that holds the stage's instructions, named from its root (`stages/plan.md`). |
| `instructions` | The instructions themselves, in place of `prompt`. The settings page saves stages this way. |
| `report` | The form the stage's final answer has to fit (below). Without one the stage ends in free text. |
| `log` | The kinds of lines its running record is made of (below). |
| `model`, `effort`, `harness` | The stage's own, in place of the agent's. The settings page chooses them in the stage's panel. |
| `skip` | A condition, in words, under which the task goes past this stage (below). |
| `gate` | A condition, in words, under which the task waits for the operator after this stage (below). |

In the instructions, `{{task}}` stands for the request and `{{feedback}}` for what the operator wrote when sending the task back. Feedback a stage's instructions do not place is added at their end. The first stage starts the conversation, and is told the request at the end where its instructions do not place `{{task}}`: a stage written to come later can be put first. Each agent keeps a conversation of its own, so a stage on an agent that has not been in the task's conversation starts one, and is told the request and what the stages before it reported.

### The shipped line

The shipped stages go from the request to the pull request, in one session, each with one job:

| Stage | Its job | What it leaves to others | Its report |
| --- | --- | --- | --- |
| `triage` | Finds out what the request is about: work that already deals with it, the bug reproduced, the places concerned, how large the change is, and what the request leaves open. Its instructions also hold what every stage is told, and the request. It waits for the operator when the request can be read in ways that lead to different changes. | Changing files; deciding how | Existing work, reproduction, places concerned, scope, open decisions |
| `plan` | Decides how, and how the result will be checked, down to the CI checks the change touches. Skipped when the triage finds a small change with nothing to choose; waits for the operator when the plan changes a database schema, a public API, or how people sign in. | Changing files | Approach, planned changes, how it will be checked, assumptions, left alone |
| `implement` | Makes the change and its tests, runs those tests, and formats and lints what it touched. | The whole suite and the CI | What was done, changes, tests, deviations from the plan |
| `verify` | Checks that the change does what was asked: runs the planned checks, looks at it running with screenshots of changed screens, reads the diff against the request, and fixes what does not match. | The whole CI | Summary, changes, checks, screens, not verified |
| `ready` | Makes the change ready for a reviewer: runs what the repository's CI runs on a pull request, step by step, fixing what the change broke and showing what failed before it; reads the whole diff once more; updates the documentation; writes the pull request, ticking only what was seen. | Committing, pushing, opening the pull request | Summary, CI, fixed here, not verified, remaining |

Planning and verifying run at effort `high`. After the line come the operator's review, the pull request actor opens, and its state until it is merged or closed. A code review stage and a check actor runs itself (`stages/templates.yaml`) ship as well, outside the line: the settings page offers them, with the shipped stages, as templates for a stage added there.

### The report form

A stage ends in a report of fixed sections instead of free text. Claude Code is held to the form with `--json-schema`; the task page, the review and the pull request show the sections in their order. Every stage gets the same schema, with a part per stage, so that a stage does not pay for reading the session anew.

The report ends the stage, and a turn that ends without it is asked for it at once. A stage that ended a turn to wait for a subagent or a command it had put in the background would so report then, half done, and again each time one of them ended; Claude Code starts a subagent in the background unless it is told not to. Every stage with a form is therefore told to start its subagents in the foreground, to wait in the foreground until the commands it put in the background have ended, and to report once. Of a stage that reports more than once all the same, the last report is the one that counts.

```yaml
report:
  - { key: summary, title: { ja: 概要, en: Summary }, type: text, description: "What changed and why." }
  - { key: checks, title: { ja: 検査, en: Checks }, type: checks, description: "Every check you ran and how it went." }
  - { key: not_verified, title: { ja: 確かめられなかったこと, en: Not verified }, type: list, attention: true }
```

| Type | What goes in it |
| --- | --- |
| `text` | A short passage. |
| `list` | Separate points. |
| `files` | A path and what changes there, for each file. |
| `checks` | A command, its result (`passed`, `failed` or `skipped`) and what it showed. An agent that is not held to the form may write another word: one that plainly says one of the three is read as that (`pass`, `FAILED`, `n/a`), and any other as failed. A fourth result, `known`, is said by actor alone, of a check it ran itself: it fails, and fails without the change too. |
| `images` | Up to eight screenshots the stage saved under `.actor/shots/` in the clone, each with what it shows. The node hands each picture to the server, which keeps it with the task. The task's page shows them in a viewer: one large with the others in a strip under it, whole or at its own size, and opened over the page to be enlarged and moved about. A pull request gets the captions. |

`key` is lower-case letters, digits and `_`, starting with a letter. `description` is told to Claude Code. A section with `attention: true` is counted beside the approval when it is not empty, with the checks that failed: what could not be verified, in the shipped definition.

### The running record

`log` lists the kinds of lines a stage's running record is made of. Claude Code writes each as `[key] …` on a line of its own. A line of the first kind opens a step, and the page puts the tool calls that follow under it; lines of the other kinds say something about the step they follow. Nothing holds Claude Code to them, and the page shows whatever else it says as it is. Without `log`, Claude Code comments as it likes.

```yaml
log:
  - { key: step, title: { ja: 手順, en: Step }, description: "What you are about to look into, in one short line." }
  - { key: found, title: { ja: 分かったこと, en: Found }, description: "What the step showed, in one line." }
```

### Skipping a stage, and waiting after one

The stages run in the order of the list. Two conditions, each a sentence in words, bend that.

- A stage's `skip` says when the task goes past it. The stage before judges it, from what it found, in a part of the report form actor adds. The record says that the stage was skipped and why, and the task page strikes it through. The first stage cannot have one; on the settings page, a stage moved to the front of the line, or left there when the one before it is removed, loses its own.
- A stage's `gate` says when the task waits for the operator after it, the way a task told to wait in the composer does. The stage itself judges it.

Left unanswered, a stage is not skipped and a gate counts as open. A condition is 500 characters at most.

```yaml
  - id: plan
    gate: "The plan changes a database schema, a public API, or how people sign in or what they may access."
```

### A stage actor runs itself

A stage with `check` is run by actor, with no agent: the repository's own checks, on the task's work as it stands. It has no instructions, model or report form, and costs nothing.

```yaml
  - id: check
    title: { ja: 検査, en: Check }
    check: true # or { retries: 3, minutes: 60 }
```

What it runs is the repository's, by its recipe ([environments](environments.md)):

- **The repository's CI**, where the recipe has `ci` and the node can run it: its GitHub Actions workflows under [act](https://github.com/nektos/act), the way a pull request starts them. The task's work is made a commit of its own, without a change to the task's clone, and the workflows run on a copy of the repository at that commit, in a container that has a Docker of its own (the node needs a runtime for [containers that start containers](nodes.md#containers-that-start-containers)). No token and no secret goes in; a workflow that fetches its own repository is answered from the copy. Every `runs-on` label of a Linux runner gets an image, the recipe's or the one act takes for GitHub's Ubuntu runners; a job for macOS or Windows is not run, and the report lists it as not checked here. One run at a time on a node: the others wait their turn.
- **The recipe's `checks`** otherwise: the commands, in the task's environment, each to its end, so that one failure does not hide the next. A repository whose recipe names none is passed by.

What fails is run once more on the commit the task started from: the CI on a copy at that commit (what a commit came to is kept on the node, and not run twice), a command with the task's changes put aside for that time. A job fails because of the change when a step of it fails that passed there; a command, when it passes there. Anything else that fails is not the change's doing: it is `known`, "Failed before" on the page. So a workflow that cannot run under act as it is (it needs a secret, or reads something act does not provide) sends no task back; it only leaves that job unchecked, until the workflow is made to run there. The stage's report lists every job or command with its result and how long it ran.

A check that fails because of the change sends the task back to the nearest stage before it that an agent runs, with the end of what the check printed; the check runs again once that agent is done. `retries` is how many times it may do so (3 when left out, 0 for never). After that the task goes to its review as it is, with the failure in its record. `minutes` is how long one run may take (60 when left out): what still runs then is stopped and counts as failed. The count starts again with the operator's next word to the task. On the task's page, the stage's place in the line shows how often it has sent the work back, and the stage the work went back to shows which run of it this is.

The agent whose stage comes after a check is told how the checks went, and need not run them again for their own sake. A check judges no condition: it cannot have a `gate`, and the stage after it cannot have a `skip`; its own `skip` is judged by the agent before it. It cannot be the first stage, which would leave it nothing to send a task back to.

`gates: false` at the top of the definition turns the gates off: no stage judges its gate, and the tasks run on (a stage the operator asked to wait after in the composer still waits). The settings page has it under Advanced, below the model. The composer turns them on or off for one task, which keeps that choice when it is repeated.

## A repository's own line

The factory's stages are every repository's. A repository that asks more of a change can have a line of its own: `stages` under the repository lists each stage either by the ID of one of the factory's stages or written out in full.

```yaml
repositories:
  app:
    github: owner/app
    stages:
      - plan
      - implement
      - verify
      - id: ready
        title: { ja: PR の準備, en: Ready for the pull request }
        instructions: |
          Run `just ci`, read the whole diff, …
```

The stage a line ends with (the last one an agent runs, or the one before it when that one can be skipped) fills in the pull request, so a stage that runs what the template's checklist asks for belongs at the end. A check actor runs itself writes nothing, wherever it stands. On the settings page, the workflows stand under Workflows, with a column of the repositories beside them. "Default" is the factory's own line, which every repository runs on unless it has something of its own. A repository shows everything its tasks go through, in order: the repository (its base branch), its environment (the recipe and the values), the design template and the factory's own workflow (the same for every repository), the workflows of its line, and its pull request (title, branch, body, label). A workflow that is the factory's becomes the repository's own there ("Change it for this repository only"), with its own instructions, model and report, and goes back to the factory's the same way. A line in another order, or with a stage the factory does not have, is written in the YAML.

## Self improvement

`improve` at the top of the definition says when the factory looks at its own records for changes to this definition, without being asked, and what a look reads: `auto`, `after.setbacks`, `after.finished`, `daily`, `days`, `model` and `effect.after`. The settings page has them under Self Improvement. What each means, and what applies where they are left out, is in [Measuring and improving](improvement.md#self-improvement).

## Goals

A request on the home page starts a task, or a **goal**: something that takes several tasks. The page calls it a Factory (ファクトリー); here and in the API it is a goal, since the factory in these pages is the installation. A task waits for the operator's review; a goal is carried through by the factory itself, from what it is measured by to the merge of its tasks' pull requests.

A goal is carried through in rounds:

1. **Its own run** comes first: a task with the role `factory`, which goes through one workflow instead of the repository's line. From the request and the files that came with it, it settles the **conditions** the result has to meet (each something that can be checked in the repository), checks them on the base branch as it stands, and asks for the **tasks** that bring the failing ones to hold, saying which have to land before which.
2. The tasks are tasks like any other, through the repository's own line, each with the goal's files and the open conditions in its request. Those without an order between them run side by side (`limits.parallel` at a time); one that comes `after` another starts when that one has been merged. A goal's tasks do not wait on the way (no hold, gates off).
3. When a task reaches its review, the factory does what the operator would: it sends it back when a check in its last report failed, and approves it otherwise. What the change touches and how large it is make no difference: nothing is left to a person for that. Pull requests are opened one at a time. Before one is opened, what the base branch got in the meantime is merged into the task's branch; where that does not merge, the task is sent back to mend it. While it does, no other pull request of the goal is opened, so that the base does not move under it again; and being sent back for the base is counted apart from `limits.task_reworks`, since it is no fault of the task's (once for every other task of the round, and as often again as that limit). The pull request is merged (squashed) once its checks have passed.
4. When every task of the round is settled (merged, ended without a change, discarded, or its pull request closed), the goal **runs again**: the conditions, which are settled by the first run and not changed after it, are checked again on the base branch, and the next tasks are asked for. A goal is done when every condition holds.

A goal has a page of its own, which its name leads to in the side list and on the home page: all of its runs and tasks in one place, each thing said once. Its header has the rounds with what each look found, and beside them its figures: tasks done and at work, what all of it has cost against `limits.goal_cost`, the time since it was started.

On one side, the work. First how it stands, in words, and under them what holds it up: a task that waits because the place its model is asked at refuses calls (a key that is wrong, no credit, a limit reached), with what the place said and since when. Then every run and task round by round, the latest first: the round it is in is open, a round that is over folds to a line. A task at work shows the stage it is in among its stages; a row's name opens the task, its pull request is a link of its own, and its time and cost open what it cost, taken apart: by stage, with the tokens, the models that were asked, what of it was run again, and what its tools paid.

On the other side, what has come of it: each condition with what every round found of it (while some do not hold, those; the rest by a switch), then what the goal cost taken apart by stage, by round or by model, with every payment of a tool in a line of its own (the tool, what it asked, how many payments, their sum, and how many named no amount), what was run again in all and the tokens, and last what the factory did with the tasks (sent back, approved, merged, run again), oldest first, folded away.

A stage's cost is what its runs reported; what was run again is every run of a stage after its first in a task. A tool's payments are the ones it wrote down for the task ([what a task's environment is given](environments.md)). A task's own page has the rest; `GET /api/goals/<id>` gives what the page shows.

A goal stops, and says why on the home page and on its own, when a round brings no further task while conditions are open, when no more conditions held for `limits.stall_rounds` rounds in a row, after `limits.goal_rounds` rounds, or at `limits.goal_cost`. The operator can stop it too (its tasks at work are stopped with it). A stopped goal goes on when told to, past the limit that stopped it, or is ended as it is: let go on at `limits.goal_cost`, it may cost as much again from there, and the tasks that were stopped with it are run again, however late the stop reached them. Over its cost, a goal still merges a pull request it has opened before it stops. At `limits.daily_cost`, counted over the tasks of all goals, nothing new is started that day. A failed task is run again by the factory, half a minute after it failed and twice at most where it failed, before it is left to the operator; a task that got further and fails somewhere else has its two tries again (the report of a stage that is only run again by such a try is no getting further). A task that could not be published is tried again as often.

`automatic:` holds where this stops:

```yaml
automatic:
  limits: { goal_cost: 20, goal_rounds: 6, task_reworks: 3, daily_cost: 50, stall_rounds: 2, parallel: 3 }
```

- `limits` are the values above when left out. `task_reworks` is how often one task is sent back before it is left to the operator; raised, the factory takes such a task up again.
- `workflow` is the workflow of a goal's own run, written as a stage is, in place of the shipped one (`stages/factory.yaml` and `stages/factory.md`). actor reads the conditions and the tasks out of its report, so its form keeps a section `conditions` of the type `checks` (each entry's command written as `C<n>: <condition> | check: <how>`) and a section `tasks` of the type `list` (each entry's first line `T<n> | <title> | after: <T numbers or none>`, the request on the lines after).

- `template` is the design template, in place of the shipped one (`stages/design.md`): one document that says how a project with screens is started, what its screens keep to, and what is checked of them. Empty, the factory gives none.
- `design: true` turns the template on. Left out, the template is given to nobody and stays as it is written: what a goal builds then looks as its agent, and any skill it has, makes it.

The settings page has the limits under Workflows, in the advanced settings of the default, and the template and the workflow there as "Design" and "00 Factory", before the workflows of a task.

### The design template

What a goal builds looks the way the model happens to make it unless something says otherwise. Turned on ("Design" on the settings page; it starts off), the template says it, for a goal with screens a person uses and only for such a goal:

- The goal's own run is given the template after its instructions. Each check the template names becomes one of the goal's conditions, checked by opening the screens.
- Every task of the goal is given the template after its request. The task that lays the ground writes it into the repository as `DESIGN.md` where there is none, its opening lines filled in from the goal, and starts the project as it says; every other task that makes or changes a screen keeps to the `DESIGN.md` that is there.
- Where the goal names examples to look like (sites, pictures), the goal's own run names them in the request of the task that lays the ground, which looks at each and writes at the head of `DESIGN.md` what is taken from it. A model asked for a look in adjectives returns the usual one; an example with what is liked about it is the shortest way to say another.
- A repository that has a `DESIGN.md` keeps it: the template is not used there. A request that names a stack or a look of its own stands over the template.

Outside a goal, the shipped stages say the same of a repository's `DESIGN.md`: a change to a screen keeps to it, and the verify stage holds the screens against it.

What the factory judges a task by is the task's own last report and the kinds of files it changed; whether the result is right is judged by the next run, on the base branch, against the conditions. A change that was merged and turns out wrong is not taken back by itself: the next round is asked for a task that mends it. A pull request is merged once `gh pr checks` reports that its checks passed; a repository without checks has its pull requests merged a minute after they were opened (`ACTOR_MERGE_SETTLE_SECONDS`).

## The pull request

On approval actor commits the reviewed changes, pushes the branch and opens a draft pull request.

- **Body**: the repository's template (`pr_template`, entered on the settings page or taken over from the repository there), else actor's own: Summary, Changes, Verification, Notes for the reviewer. actor reads the template into fixed text and blanks; a blank is a comment (`<!-- … -->`), a heading with nothing under it, or a checkbox. The last stage fills in the blanks through its report form, and actor puts the values into the template, so the body is the template line for line whatever Claude Code answers. Where the repository has its own template, a task that did not fill it is not published.
- **Title**: written by the last stage to the repository's rule (`pr_title`), the convention as the repository states it for people. The same line heads the commit.
- **Branch**: `actor/<task>`, renamed when the pull request is opened to what the last stage chose by the repository's rule (`pr_branch`) or its own guides. A name the repository has already gets the task's ID at its end.
- **Label**: the description ends with `pr_label`.

## Languages

The pages are in Japanese and English, and the page picks the language. What actor says to the operator (a note in a task's record, an error, a report's heading) is written in both, where it is said. What it says to Claude Code and to GitHub is English. Claude Code writes its reports in the language of the request.
