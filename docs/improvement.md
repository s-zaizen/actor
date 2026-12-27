# Measuring and improving the factory

actor keeps everything Claude Code did in a task. Four things are built on that record: the Journal, which counts; the scorers, which judge results; Self Improvement, which proposes changes to the definition; and comparisons, which run a request again under another model or effort.

## The Journal

The Journal page has two views over the last 24 hours, 7 days or 14 days.

- **The factory**: what came of the requests (asked, reviewed, published, merged), where the time went (Claude Code at work against the task waiting for the operator), what was done twice (work after the first review), what was lost (discarded, failed, closed), why tasks failed, and each version of a stage (its instructions, model and effort) with its runs, time and cost. A few findings at the top say what the figures point at. The composer estimates a task from the same runs: for each of its stages, the middle of that stage's cost and time over the last 30 days on the model and effort the task would run with, and the stages with no such run are named.
- **Claude Code**: cost and tokens over time and by stage, the cache's share of what was sent, the tool calls and the time they took, the cost by model, how much text each tool's results gave the model to read, how the context grew within a stage and the subagents' share of it, and every task with its figures.

Under them, folded away, are the factory's journal (one line for each thing that happened: a status, a stage that ended, an error, a node that came or went, a pull request merged) and, per node, its memory and CPUs minute by minute. The journal keeps 90 days and the samples two weeks.

Repeats (below) are left out of the figures of what came of the operator's requests, and so out of what Self Improvement reads. What Claude Code spent on them is in the figures of tokens and cost, with every other run.

## Scorers

The scorers, on the Journal page, judge results with questions the figures cannot answer: was the request done, no less and no more; is what the reports claim backed by checks that ran. Each scorer is a file, `scorers/<id>/scorer.md`:

```markdown
---
title: { ja: 依頼どおり, en: As requested }
question:
  ja: 依頼されたことを過不足なくやったか。
  en: Did the result do what the request asked, no less and no more?
sampling_rate: 100
---
Pass: the stages' reports show that everything the request asked for was done, …
Fail: …
```

Between the `---` lines are a `title` and a `question` for the pages (a text, or `{ ja: …, en: … }`) and optionally `sampling_rate` (of a hundred tasks, how many it scores; 100 when left out); under them is what passes and what fails, as Claude Code is told it. A new folder there is a new scorer at the next scoring; nothing else has to change.

Scoring starts when the operator asks for it. One `claude -p` call on the server, without tools, labels up to 20 results that have none yet as pass, fail or unclear, each with a sentence that names what the label rests on. The page shows each scorer's share of passes and the results that did not pass, with their reasons. Outside the container image, the server needs the `claude` command on its `PATH`.

## Self Improvement

Self Improvement has Claude Code read what the tasks of the last 14 days left behind (the figures, what the operator said when sending work back, the errors, the stages' reports) and propose changes to the definition. Each proposal is a replacement in the definition's YAML, with the problem it answers, what it should change and the tasks it rests on.

Nothing changes until the operator approves a proposal. An approved one is written into the definition for the next task, and can be taken out again; one whose text no longer stands in the definition cannot be approved. A rejection, with the reason given, is told to the next look. The look is one `claude -p` call on the server, without tools, on the model and the effort of the definition.

The factory makes a look by itself once enough has come since the last one that gave an answer: three tasks sent back, failed or discarded, or ten tasks that came to their end (a pull request opened, failed, or discarded). Repeats are not counted. It makes one such look a day at most; the operator can ask for one at any time on the page, which is not counted. A proposal the factory made by itself says what had it look, and the navigation shows how many proposals wait. The page says how far the counts are from the next look.

### Whether a change worked

A proposal names the one figure it should lower, its measure: the cost or the time of one run of a stage, the cost of a task, the share of the tasks sent back, or the share that failed or were discarded. The page shows it on the proposal before the operator decides.

An approved change is then watched. Once ten tasks have come after the approval (tasks that ran the stage, where the measure is a stage's; tasks requested since, for the others), the factory sets the figure of the tasks before beside the figure of the tasks after and has a model judge it, with what the later tasks left behind: one call, on the model that makes the proposals. There are four verdicts: effective, no change, worse, and unclear (too few tasks, values that vary too much, or another change to the same stage since). A change without a measure is not judged.

The page lists the watched changes with the figure of both sides and how far the watching is. A change found to do nothing or harm waits there for the operator, who takes it out of the definition or keeps it, and it counts among what waits in the navigation. The factory takes nothing out by itself that the operator approved. What was judged effective or unclear goes to what was decided, with its verdict.

### Where the factory carries goals through

A repository the factory has carried a goal through in the days a look reads is one whose work nobody reviews task by task, and there the factory does not wait for an approval either. A look it makes by itself is then a look at that repository alone: its line, its tasks, what was said when they were sent back. What comes of it is no proposal but at most one change, to the instructions of one stage, written into the definition at once as that repository's own. The other repositories keep the instructions they had, and so does the workflow of a goal's own run, which is never changed this way.

Such a change has to name a figure, is measured by that repository's tasks alone, and is judged like any other once enough of them have come after it. Judged to have done nothing or harm, it is taken out again by the factory, and the stage stands as it stood before (where nobody has written over it since). One change at a time is made for a repository: no further look is made there while one waits to be judged, and none at all where judging is turned off. The page marks these changes with the repository and the stage, among the watched ones and among what was decided; they never wait for an answer. A look the operator asks for is at the whole definition, as ever, and so is the factory's own look for the other repositories, which counts their tasks only.

### Settings

`improve` in the definition sets all of this, and the settings page has it under Self Improvement. What is left out is as written here:

```yaml
improve:
  auto: true          # false: a look is made only when the operator asks
  after:
    setbacks: 3       # tasks sent back, failed or discarded; false for none
    finished: 10      # tasks that came to their end; false for none
  daily: 1            # the most looks the factory makes by itself in a day
  days: 14            # how many days of records a look reads
  model: claude-...   # the model a look asks, at its own default effort; the definition's when left out
  effect:
    after: 10         # tasks after an approval before its effect is judged; `effect: false` for no judging
```

Self Improvement is the factory's own: what it proposes changes the definition, which the tasks of every repository run on; what belongs to one repository it changes only as described above, where the factory carries goals through. Whatever waits is decided one at a time: the page shows one proposal whole, with what is there now beside what would be there once it is approved, and answering it brings up the next; the others wait in a short list under it, and one can be left for later. Above them the page says whether the factory looks by itself, how the last look came out and how much has come towards the next; under them the operator asks for a look now. What was decided stays at the foot of the page, folded away, with the change it was decided on.

## Comparing runs

Which model or effort a kind of work needs is settled by trying it. The Compare tab of a task's page runs the task's request again: the same request and attachments, from the commit the task started from, with the model and the effort chosen there. A repeat is a task like any other that names the task it repeats and the commit it starts from (`repeats` and `start_sha` in its row); nothing else is kept for a comparison.

The tab shows the task and its repeats side by side, one row per run: model, effort (each stage's in turn where the stages ran with different ones), where it stands, cost, time at work, turns, tokens, how the checks went in its last report that listed any, and the scorers' labels once it has been scored. A repeat's page shows the same table.

A repeat never becomes a pull request. Its review offers sending it back or discarding it, and the server refuses to publish one. Discarding removes its environment and its clone as for any task; its record, its figures and its scores stay, and the comparison goes on showing it. A repeat runs through to the review without the wait its original was asked for after a stage; a stage's `gate` still holds it.

A task can be repeated once it has been cloned. One whose attachments are gone (they are removed when their task is done or discarded) cannot be, and a repeat whose commit the repository no longer has fails and says so. Only the commit is the original's: the definition, the recipe and the services beside the repository are the ones of the day the repeat runs, so runs made close together compare best.

## Traces

To read a task's record across tasks in a viewer made for it (where the tokens go, which calls are slow, what a change to a stage's instructions did), actor can send each run of a stage as a trace to a viewer that takes OpenTelemetry, such as Arize Phoenix or Langfuse. Set `ACTOR_OTLP_ENDPOINT` to the viewer's OTLP/HTTP address (ending in `/v1/traces`).

The task is the session; under the stage's span, each answer of the model and each tool call is a span (OpenInference attributes), and a subagent's work hangs under the call that started it. The stage's span carries the tokens and the cost Claude Code reported for it. `POST /api/traces/<task>` sends a task's stages again, for tasks from before the address was set.
