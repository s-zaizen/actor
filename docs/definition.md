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

Planning and verifying run at effort `high`. After the line come the operator's review, the pull request actor opens, and its state until it is merged or closed. A code review stage (`stages/templates.yaml`) ships as well, outside the line: the settings page offers it, with the shipped stages, as a template for a stage added there.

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
| `checks` | A command, its result (`passed`, `failed` or `skipped`) and what it showed. |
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

The stage a line ends with (the last one, or the one before it when the last can be skipped) fills in the pull request, so a stage that runs what the template's checklist asks for belongs at the end. The settings page shows such a line in the repository's row; it is edited in the YAML.

## Self improvement

`improve` at the top of the definition says when the factory looks at its own records for changes to this definition, without being asked, and what a look reads: `auto`, `after.setbacks`, `after.finished`, `daily`, `days`, `model` and `effect.after`. The settings page has them under Self Improvement. What each means, and what applies where they are left out, is in [Measuring and improving](improvement.md#self-improvement).

## The pull request

On approval actor commits the reviewed changes, pushes the branch and opens a draft pull request.

- **Body**: the repository's template (`pr_template`, entered on the settings page or taken over from the repository there), else actor's own: Summary, Changes, Verification, Notes for the reviewer. actor reads the template into fixed text and blanks; a blank is a comment (`<!-- … -->`), a heading with nothing under it, or a checkbox. The last stage fills in the blanks through its report form, and actor puts the values into the template, so the body is the template line for line whatever Claude Code answers. Where the repository has its own template, a task that did not fill it is not published.
- **Title**: written by the last stage to the repository's rule (`pr_title`), the convention as the repository states it for people. The same line heads the commit.
- **Branch**: `actor/<task>`, renamed when the pull request is opened to what the last stage chose by the repository's rule (`pr_branch`) or its own guides. A name the repository has already gets the task's ID at its end.
- **Label**: the description ends with `pr_label`.

## Languages

The pages are in Japanese and English, and the page picks the language. What actor says to the operator (a note in a task's record, an error, a report's heading) is written in both, where it is said. What it says to Claude Code and to GitHub is English. Claude Code writes its reports in the language of the request.
