import { copyAttachments, removeAttachments } from './attachments.ts'
import { createTask, eventsAfter, getDiff, getGoal, getTask, listGoals, listTasks, newId, tasksOfGoal, updateGoal, updateTask } from './db.ts'
import { designPart, factoryStage, loadFactory } from './definition.ts'
import { bus, emit } from './events.ts'
import { record } from './journal.ts'
import { isThere } from './nodes.ts'
import { workedTime } from './runs.ts'
import { STOPPED, finish, heldUp, publish, rework, start, stop } from './scheduler.ts'
import { spentOf } from './spent.ts'
import { ghEnv } from '../core/credentials.ts'
import { run } from '../core/exec.ts'
import { automaticOf } from '../core/factory.ts'
import type { AutomaticSettings } from '../core/factory.ts'
import { fromColumn, inLanguage, said, toColumn } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { log } from '../core/logger.ts'
import type { CheckEntry, Filled } from '../core/report.ts'
import { BASE_MOVED } from '../core/task.ts'
import type { Condition, Goal, Planned, Round, Task } from '../core/task.ts'

/**
 * Goals, on the server's side: what the operator would do for a goal, done by the factory itself. A goal's own
 * run (a task with the role `factory`, through the one workflow of such a run) settles what the goal is measured
 * by, checks it on the base branch, and asks for tasks. Those are tasks like any other. Here they are started as
 * their turn comes, several at a time; when one reaches its review it is sent back where a check of its failed,
 * and approved otherwise, whatever it changed and however much; an approved one is published and merged, one
 * after another, each on top of the ones before it. When all of a round are settled the goal runs again, until
 * every condition holds or a limit is reached. Whatever holds it up leaves the work where the operator finds it:
 * tasks waiting for review.
 *
 * Nothing is kept here that the database does not have: a goal goes on from its own row, its tasks and their
 * records after a restart.
 */

/**
 * How often the factory tries the same thing again by itself, at one place of a task's way, before it leaves the
 * task to the operator: running a failed task again, and publishing one that could not be published.
 */
const RETRIES = 2

/**
 * How long a pull request has stood before "no checks" is believed of it: GitHub takes a moment to start them, and
 * a pull request merged in that moment is merged unchecked.
 */
const SETTLE = Number(process.env.ACTOR_MERGE_SETTLE_SECONDS ?? 60) * 1000

/**
 * How long after a failure the factory tries again: what stood in the way (a provider out of breath, the node's
 * agent restarting, GitHub not answering) takes a moment to pass, and a second try on its heels meets it again.
 */
const RETRY_AFTER = Number(process.env.ACTOR_RETRY_SECONDS ?? 30) * 1000

const moving = (task: Task) => ['queued', 'preparing', 'running', 'publishing'].includes(task.status)

/** Merged, or done with nothing to merge: what the task made is on the base branch, or there was nothing to put there. */
const landed = (task: Task) => task.status === 'done' && (task.pr_state === 'merged' || !task.pr_url)

/** Given up: discarded, or its pull request closed without a merge. Nothing of it will reach the base branch. */
const dropped = (task: Task) => task.status === 'discarded' || (task.status === 'done' && task.pr_state === 'closed')

/** A pull request on its way to the base branch: being opened, or open. */
const landing = (task: Task) => task.status === 'publishing' || (task.status === 'done' && Boolean(task.pr_url) && !landed(task) && !dropped(task))

const both = (ja: string, en: string): Localized => ({ ja, en })

const english = (text: Localized) => inLanguage(text, 'en')

const japanese = (text: Localized) => inLanguage(text, 'ja')

type Said = { type?: string; level?: string; factory?: string; sections?: Filled[] }

const saidOf = (taskId: string) => eventsAfter(taskId, 0).map(event => ({ stage: event.stage, data: (event.data ?? {}) as Said }))

/** Something the factory does with a task, in the task's record: said to the operator, and counted by what it was. */
function act(
  task: Task,
  what: 'retry' | 'approve' | 'send-back' | 'take-in' | 'hand-over' | 'merge' | 'end' | 'stop' | 'resume',
  text: Localized,
  level: 'info' | 'error' = 'info',
): void {
  emit(task.id, null, { type: 'actor', level, text, factory: what })
}

/**
 * How often the factory has done a thing with a task since the task last got somewhere: since a stage of its line
 * last ended with its report. What is tried again is counted from there, so that tries spent on one failure (an
 * environment that could not be made) are not missing when the task, helped on, later fails somewhere else.
 */
function since(task: Task, what: string): number {
  const said = saidOf(task.id)
  return said.slice(said.findLastIndex(reported) + 1).filter(entry => entry.data.factory === what).length
}

/** A stage of a task's line ended with its report. */
const reported = (entry: { stage: string | null; data: Said }) =>
  entry.data.type === 'actor' && entry.data.level === 'report' && entry.stage !== null && entry.stage !== 'prepare' && entry.stage !== 'publish'

/**
 * How often the factory has run a failed task again since the task last got further. A stage that ends with its
 * report gets the task further, except the stage that had reported last when the task was first run again: where
 * the failure comes after that report (the changes cannot be taken for the review), running the task again runs
 * that stage again, which reports again and fails again, and its report says nothing of getting anywhere.
 */
function retried(task: Task): number {
  let count = 0
  let last: string | null = null
  let stuck: string | null = null
  for (const entry of saidOf(task.id)) {
    if (entry.data.factory === 'retry') {
      if (count === 0) stuck = last
      count++
    } else if (reported(entry)) {
      if (count === 0 || entry.stage !== stuck) count = 0
      last = entry.stage
    }
  }
  return count
}

/** The factory stopped the task with its goal, and has done nothing with it since: it is run again when the goal goes on. */
const stoppedWithGoal = (task: Task) => saidOf(task.id).findLast(entry => entry.data.factory)?.data.factory === 'stop'

/** Whether a task's last failure is old enough to try again. */
const cooled = (task: Task) => Date.now() - Date.parse(task.updated_at) >= RETRY_AFTER

/** How often a task was sent back, by whoever. */
const sentBack = (task: Task) => saidOf(task.id).filter(entry => entry.data.type === 'actor' && entry.data.level === 'feedback').length

/** What the factory says when a task's changes no longer merge with the base branch. */
const MOVED = both('ベースのブランチが進んでいて、変更がそのままでは合いません。', 'The base branch moved, and the changes do not merge as they are.')

/**
 * How often the factory sent a task back to take the base branch in: other changes had landed under it. That is
 * no fault of the task's, and is not held against how often it may be sent back to do its work again. A record
 * from before the two were told apart says it in the words of the send-back.
 */
const tookIn = (task: Task) =>
  saidOf(task.id).filter(entry => {
    const data = entry.data as Said & { text?: Localized }
    return data.factory === 'take-in' || (data.factory === 'send-back' && data.text !== undefined && english(data.text).includes(english(MOVED)))
  }).length

/**
 * Whether a task is taking the base branch in: the last thing the factory did with it was to send it back for
 * that, and it has not come to its review since to be published again. While one is, no other pull request of the
 * goal is opened: each one that landed meanwhile would move the base under it again, and it would be sent back
 * once for every task that overtook it.
 */
const takingIn = (task: Task) => saidOf(task.id).findLast(entry => entry.data.factory)?.data.factory === 'take-in'

const errorOf = (task: Task) => (task.error ? english(fromColumn(task.error)) : '')

const stoppedByOperator = (task: Task) => errorOf(task).startsWith(STOPPED.en)

/**
 * A condition's name at the start of an entry, `C3: …`, with what a model may put around it. Marks are named one
 * by one: to `\W` every letter outside ASCII is a mark, and a condition written in Japanese would be all name.
 */
const NAMED = /^[\s*_#`[(-]*C\s*(\d+)\b[\s*_`\])]*[:：.)-]?\s*/i

/** A task's name in the first part of its first line: `T2`. */
const KEY = /^[\s*_#`[(-]*(T\s*\d+)[\s*_`\]).:：]*$/i

/** What a goal's run said: every condition with how it stands, and the tasks it asks for. */
export function readRun(
  sections: Filled[],
  form: { key: string }[],
): { conditions: (Condition & { result: CheckEntry['result'] })[]; tasks: Omit<Planned, 'round' | 'task'>[] } {
  const section = (key: string) => sections[form.findIndex(entry => entry.key === key)]
  const checks = section('conditions')
  const list = section('tasks')
  // A name that was given already is given once: the second of two conditions or tasks of one name gets the next free one.
  const named = new Set<string>()
  const once = (letter: string, wanted: string) => {
    let name = wanted
    for (let number = 1; named.has(name); number++) name = `${letter}${number}`
    named.add(name)
    return name
  }
  const conditions = (checks?.type === 'checks' ? checks.value : [])
    .filter(entry => entry.command.trim())
    .map((entry, index) => ({
      id: once('C', `C${NAMED.exec(entry.command)?.[1] ?? index + 1}`),
      text: entry.command.replace(NAMED, '').trim(),
      result: entry.result,
    }))
  const tasks = (list?.type === 'list' ? list.value : []).flatMap((entry, index) => {
    const [head = '', ...rest] = english(entry).trim().split('\n')
    if (!head.trim()) return []
    // `T2 | A title | after: T1`, as the workflow is told to write it; anything else is a title with its request under it.
    const parts = head.split(/\s*[|｜]\s*/)
    const key = KEY.exec(parts[0])?.[1].replace(/\s+/g, '').toUpperCase()
    const after = parts.find(part => /^after\s*[:：]/i.test(part))
    const title = (key ? parts.slice(1) : parts)
      .filter(part => part !== after)
      .join(' | ')
      .trim()
    return [
      {
        key: once('T', key ?? `T${index + 1}`),
        title: title.slice(0, 100) || `Task ${index + 1}`,
        request: rest.join('\n').trim() || title,
        after: [...(after ?? '').matchAll(/T\s*(\d+)/gi)].map(match => `T${match[1]}`),
      },
    ]
  })
  // A task that comes after itself, straight or by way of others, would never start, and its round never end: the
  // entry that closes such a circle is left out.
  const byKey = new Map(tasks.map(task => [task.key, task]))
  const leadsTo = (from: string, to: string, seen = new Set<string>()): boolean => {
    if (from === to) return true
    if (seen.has(from)) return false
    seen.add(from)
    return (byKey.get(from)?.after ?? []).some(next => leadsTo(next, to, seen))
  }
  for (const task of tasks) task.after = [...new Set(task.after)].filter(key => !leadsTo(key, task.key))
  return { conditions, tasks }
}

/**
 * Whether a planned task will never start: a task it comes after was given up, or will never start itself. One of
 * a circle of tasks that come after each other never starts either (a plan from before such circles were taken
 * out as the report is read).
 */
function barred(planned: Planned, round: Planned[], taskOf: (planned: Planned) => Task | undefined, seen = new Set<string>()): boolean {
  if (planned.task) return false
  return planned.after.some(key => {
    const before = round.find(other => other.key === key)
    if (!before) return false
    if (seen.has(key)) return true
    const task = taskOf(before)
    return task ? dropped(task) : barred(before, round, taskOf, new Set([...seen, key]))
  })
}

/** The report a goal's run last handed in, read. */
function read(taskId: string) {
  const stage = factoryStage(loadFactory())
  const sections = saidOf(taskId).findLast(entry => entry.stage === stage.id && entry.data.type === 'actor' && entry.data.level === 'report')?.data.sections
  return sections && readRun(sections, stage.report ?? [])
}

/** What became of a planned task, as the next run is told it. */
function outcomeOf(planned: Planned, tasks: Task[]): string {
  const task = tasks.find(candidate => candidate.id === planned.task)
  if (!task) return 'not started: a task it was to come after did not land'
  if (landed(task)) return task.pr_url ? `merged (${task.pr_url})` : 'ended without changing any file'
  if (task.status === 'discarded') return 'discarded by the operator'
  return dropped(task) ? 'its pull request was closed without a merge' : `not merged (${task.status})`
}

/** What a goal's run is asked: the goal as it was given, and from the second round on what was settled and what has happened since. */
function requestOf(goal: Goal, tasks: Task[]): string {
  const last = goal.rounds.at(-1)
  if (!last) return goal.prompt
  const how = (id: string) => (last.passed.includes(id) ? 'passed' : last.skipped.includes(id) ? 'could not be checked' : 'failed')
  const since = goal.plan.filter(planned => planned.round === goal.rounds.length).map(planned => `- ${planned.title}: ${outcomeOf(planned, tasks)}`)
  return [
    goal.prompt,
    `## Round ${goal.rounds.length + 1}`,
    `### The conditions, as settled in the first round\n\n${goal.conditions.map(condition => `- ${condition.id}: ${condition.text}`).join('\n')}`,
    `### How they stood in the last round\n\n${goal.conditions.map(condition => `- ${condition.id}: ${how(condition.id)}`).join('\n')}`,
    `### The tasks since then\n\n${since.join('\n') || '(none)'}`,
  ].join('\n\n')
}

/** A task of a goal: one of its own runs, or one that changes the repository. Either gets the files that came with the goal. */
function make(goal: Goal, tasks: Task[], input: { title: string; prompt: string; role?: 'factory' }): string {
  const first = tasks.find(task => task.role === 'factory')
  const id = newId()
  const files = first?.attachments && copyAttachments(first, id) ? first.attachments : null
  // A goal's tasks do not wait on the way: what an operator would be asked there, the goal's next run sees.
  createTask({
    id,
    title: input.title,
    prompt: input.prompt,
    repo: goal.repo,
    hold: null,
    model: goal.model,
    effort: goal.effort,
    gates: 'off',
    goal: goal.id,
    role: input.role ?? null,
  })
  if (files) updateTask(id, { attachments: files })
  start(id)
  return id
}

/** The title of a goal's run: the goal's own, with the round it is. */
export const runTitle = (title: string, round: number) => `${title.slice(0, 90)} #${round}`

/** The checks a task's last report says failed. */
function failedChecks(task: Task): string[] {
  const sections =
    saidOf(task.id).findLast(entry => entry.stage && entry.stage !== 'publish' && entry.data.type === 'actor' && entry.data.level === 'report')?.data
      .sections ?? []
  return sections.flatMap(section => (section.type === 'checks' ? section.value.filter(entry => entry.result === 'failed').map(entry => entry.command) : []))
}

/**
 * How often in a row the checks of a task's pull request could not be asked for. That is no answer about the
 * checks (GitHub did not answer, the network was away for a moment): they are asked for again at the next looks,
 * this many times, before it is taken for one. Kept for the time the server runs; after a restart it is asked anew.
 */
const unasked = new Map<string, number>()

const ASK_AGAIN = 5

/** Merge a task's pull request. `waiting` while its checks run; `failed` when it cannot be merged, with why in the task's record. */
async function merge(task: Task): Promise<'merged' | 'waiting' | 'failed'> {
  const url = task.pr_url!
  const env = ghEnv()
  const checks = await run('gh', ['pr', 'checks', url], { env })
  // 8: some are still running.
  if (checks.code === 8) return 'waiting'
  const none = /no checks reported/i.test(`${checks.stdout}\n${checks.stderr}`)
  if (none && Date.now() - Date.parse(task.updated_at) < SETTLE) return 'waiting'
  // gh lists the checks one to a line, its parts set apart by tabs; an error of its own lists none.
  if (checks.code !== 0 && !none && !checks.stdout.includes('\t')) {
    const times = (unasked.get(task.id) ?? 0) + 1
    if (times < ASK_AGAIN) {
      unasked.set(task.id, times)
      return 'waiting'
    }
  }
  unasked.delete(task.id)
  if (checks.code !== 0 && !none) {
    const output = (checks.stdout.trim() || checks.stderr.trim()).slice(0, 1500)
    act(
      task,
      'merge',
      both(`PR の検査が通っていないので、マージしていません。\n${output}`, `The pull request's checks did not pass, so it was not merged.\n${output}`),
      'error',
    )
    return 'failed'
  }
  // It was opened as a draft.
  await run('gh', ['pr', 'ready', url], { env })
  const merged = await run('gh', ['pr', 'merge', url, '--squash', '--delete-branch'], { env })
  if (merged.code !== 0) {
    const why = (merged.stderr.trim() || merged.stdout.trim()).slice(0, 1500)
    act(task, 'merge', both(`PR をマージできませんでした。\n${why}`, `The pull request could not be merged.\n${why}`), 'error')
    return 'failed'
  }
  bus.emit('task', updateTask(task.id, { pr_state: 'merged' }))
  act(task, 'merge', both('ファクトリーが PR をマージしました', 'The factory merged the pull request'))
  record('info', 'server', 'pull', both(`${task.title}: ファクトリーが PR をマージしました`, `${task.title}: the factory merged its pull request`), {
    task: task.id,
    data: { state: 'merged', url },
  })
  return 'merged'
}

/**
 * What came of the factory's look at a task: it goes on (the factory did something, or will when its turn comes);
 * the factory waits for something outside (a pull request's checks); it is the operator's; or it is held where it
 * is because a cost limit was reached.
 */
type Outcome = 'going' | 'pending' | 'operator' | 'held'

interface Room {
  /** A cost limit was reached: nothing that costs is started. */
  over: boolean
  /** No other pull request of the goal is on its way, and no other task is taking the base in: this one can be opened on top of what has landed. */
  free: boolean
  /** Another task of the round is taking the base in: this one's turn comes once that one has landed. */
  held: boolean
  /** How many other tasks the round has: each of them can land before this one, and move the base under it, once. */
  peers: number
}

/**
 * Send a task back with what to do, unless that was done often enough. To do its work again, as often as the
 * settings allow; to take the base branch in (`moved`), which is counted apart, once for every other task of the
 * round and as often again as the settings allow for the rest.
 */
function again(task: Task, settings: AutomaticSettings, room: Room, words: string, why: Localized, moved = false): Outcome {
  if (room.over) return 'held'
  const limit = settings.limits.task_reworks + (moved ? room.peers : 0)
  if ((moved ? tookIn(task) : sentBack(task) - tookIn(task)) >= limit) {
    act(
      task,
      'hand-over',
      both(
        `${japanese(why)} 差し戻しは ${limit} 回までなので、ここで人に渡します。`,
        `${english(why)} It was sent back ${limit} times already, so it is left to you here.`,
      ),
    )
    return 'operator'
  }
  act(task, moved ? 'take-in' : 'send-back', both(`ファクトリーが差し戻します: ${japanese(why)}`, `The factory sends it back: ${english(why)}`))
  rework(task.id, words)
  return 'going'
}

/** A task of a goal waits in its review: do what an operator would. */
async function decide(task: Task, settings: AutomaticSettings, room: Room): Promise<Outcome> {
  // It could not be published: other tasks' changes landed under it. Mending that is the task's own work, once
  // the task that is mending the same already has landed: taken in now, the base would move under it again.
  if (errorOf(task).startsWith(BASE_MOVED.en)) return room.held ? 'going' : again(task, settings, room, errorOf(task), MOVED, true)
  // It could not be published for another reason, a moment ago: tried again once that moment has passed.
  if (task.error && !cooled(task)) return 'pending'
  const diff = getDiff(task.id) ?? ''
  if (!diff.trim()) {
    act(task, 'end', both('ファイルの変更がないので、PR を作らずに終えます', 'No file was changed, so it ends without a pull request'))
    await finish(task.id)
    return 'going'
  }
  const failed = failedChecks(task)
  if (failed.length)
    return again(
      task,
      settings,
      room,
      `These checks failed in your last report: ${failed.join('; ')}. Find the cause, fix it, and run them again.`,
      both(`検査が落ちています（${failed.join('、')}）。`, `Checks failed (${failed.join('; ')}).`),
    )
  // One at a time: each is opened on top of the ones merged before it.
  if (!room.free) return 'going'
  act(task, 'approve', both('ファクトリーが承認しました', 'The factory approved it'))
  await publish(task.id)
  const now = getTask(task.id)!
  if (now.status !== 'review') return 'going'
  // Back in review: it could not be published. A base that moved is the task's to mend. Anything else may pass by
  // itself (the node's agent restarted, GitHub did not answer): it is tried again at the next looks, a few times.
  if (errorOf(now).startsWith(BASE_MOVED.en)) return again(now, settings, room, errorOf(now), MOVED, true)
  return since(now, 'approve') <= RETRIES ? 'pending' : 'operator'
}

/** Whether the node that holds a task's clone answers: publishing a task and clearing up after it are done there. */
const reachable = (task: Task) => !task.node || isThere(task.node)

/** The factory's look at one task of a goal that is neither at work nor settled. */
async function attend(task: Task, settings: AutomaticSettings, room: Room): Promise<Outcome> {
  // Its node is away, as every node is for a moment after the server starts: looked at again when it is back.
  if (!reachable(task)) return 'pending'
  if (task.status === 'failed') {
    // Stopped with its goal, which goes on now: the stop may have reached it only after the goal was told to.
    if (stoppedByOperator(task) && stoppedWithGoal(task)) {
      if (room.over) return 'held'
      act(task, 'resume', both('ファクトリーを再開したので、もう一度実行します', 'The factory goes on, so it is run again'))
      start(task.id)
      return 'going'
    }
    if (stoppedByOperator(task) || retried(task) >= RETRIES) return 'operator'
    if (room.over) return 'held'
    if (!cooled(task)) return 'pending'
    act(task, 'retry', both('失敗したので、ファクトリーがもう一度実行します', 'It failed, so the factory runs it again'))
    start(task.id)
    return 'going'
  }
  if (task.status === 'done') {
    // Its pull request is open.
    const outcome = await merge(task)
    return outcome === 'merged' ? 'going' : outcome === 'waiting' ? 'pending' : 'operator'
  }
  // Held after a stage: someone asked for that.
  if (task.status !== 'review' || task.stage) return 'operator'
  return decide(task, settings, room)
}

/** A goal at work. */
function work(goal: Goal): void {
  if (goal.status !== 'active' || goal.reason) updateGoal(goal.id, { status: 'active', reason: null })
}

/** Leave a goal where it is: until something the operator does or another day (`waiting`), until it is told to go on (`stopped`), or for good. */
function rest(goal: Goal, status: 'waiting' | 'stopped' | 'done', why: Localized | null): void {
  const reason = why && toColumn(why)
  if (goal.status === status && goal.reason === reason) return
  updateGoal(goal.id, { status, reason })
  if (status === 'waiting') return
  record(
    status === 'done' ? 'info' : 'warn',
    'server',
    'goal',
    status === 'done'
      ? both(`${goal.title}: すべての合格条件を満たしました`, `${goal.title}: every condition holds`)
      : both(`${goal.title}: ファクトリーを止めました（${japanese(why ?? '')}）`, `${goal.title}: the factory stopped (${english(why ?? '')})`),
    { data: { goal: goal.id } },
  )
  // The files that came with the goal were kept for its runs; there are no more.
  if (status === 'done') for (const task of tasksOfGoal(goal.id)) if (task.role) removeAttachments(task.id)
}

/** What the operator is waited for, by what the tasks wait as. */
function waitingFor(tasks: Task[]): Localized {
  const parts = [
    { ja: '確認待ち', en: 'waiting for review', list: tasks.filter(task => task.status === 'review') },
    { ja: '失敗', en: 'failed', list: tasks.filter(task => task.status === 'failed') },
    { ja: 'マージできなかった PR', en: 'pull requests that could not be merged', list: tasks.filter(task => task.status === 'done') },
  ].filter(part => part.list.length)
  const named = (list: Task[], between: string) => list.map(task => task.title).join(between)
  return both(parts.map(part => `${part.ja}: ${named(part.list, '、')}`).join(' / '), parts.map(part => `${part.en}: ${named(part.list, '; ')}`).join(' / '))
}

/**
 * What a look at a task went by that left it to the operator: the task as it stood, and how often the settings let
 * a task be sent back. Until one of them changes, the factory has nothing more to do about the task, or to say;
 * once the operator raises that number, it looks again.
 */
const lookedAt = (task: Task, settings: AutomaticSettings): string => `${task.updated_at} ${settings.limits.task_reworks} ${LOOK}`

/**
 * Raised when what the factory does about a task it had left to the operator changes: the tasks left under the
 * rules before are then looked at once more, under the rules as they are.
 */
const LOOK = 3

/** The day of a time, as the server's clock has it. */
const dayOf = (time: string | number) => new Date(time).toLocaleDateString('sv')

/** One look at a goal: take what its tasks have come to, and do the next thing that can be done. */
async function step(goalId: string): Promise<void> {
  let goal = getGoal(goalId)
  if (!goal || goal.status === 'done' || goal.status === 'stopped') return
  const settings = automaticOf(loadFactory())
  let tasks = tasksOfGoal(goalId)
  const current = tasks.findLast(task => task.role === 'factory')
  // Without a run of its own it is a group of tasks, and nothing more is done for it.
  if (!current) return
  if (moving(current)) return work(goal)
  if (current.status === 'discarded') return rest(goal, 'stopped', both('ファクトリーの実行が破棄されました。', "The factory's run was discarded."))
  if (current.status === 'failed') {
    if (stoppedByOperator(current) && stoppedWithGoal(current)) {
      act(current, 'resume', both('ファクトリーを再開したので、もう一度実行します', 'The factory goes on, so it is run again'))
      start(current.id)
      return work(goal)
    }
    if (!stoppedByOperator(current) && retried(current) < RETRIES) {
      if (!cooled(current)) return work(goal)
      act(current, 'retry', both('失敗したので、もう一度実行します', 'It failed, so it is run again'))
      start(current.id)
      return work(goal)
    }
    return rest(
      goal,
      'waiting',
      both(
        `ファクトリーの実行（${current.title}）が失敗しています。「もう一度実行」すると続きます。`,
        `The factory's run (${current.title}) failed. Run it again and the goal goes on.`,
      ),
    )
  }
  if (current.status === 'review') {
    // Ending a run clears up after it on its node: where that is away, the run is taken once it is back.
    if (!reachable(current)) return work(goal)
    // A run whose round was taken before the server stopped is only ended here.
    if (goal.rounds.at(-1)?.task !== current.id) {
      const first = goal.conditions.length === 0
      const report = read(current.id)
      if (!report?.conditions.length) {
        const unread = both('報告から合格条件を読み取れませんでした。', 'No conditions could be read from the report.')
        if (sentBack(current) < settings.limits.task_reworks) {
          act(
            current,
            'send-back',
            both(`${japanese(unread)} 書き方を伝えて、やり直させます。`, `${english(unread)} It is done again, with how to write them.`),
          )
          rework(
            current.id,
            'No conditions could be read from your report. Fill in the form again, keeping to its shapes exactly: one entry under `conditions` for each condition, its `command` written as `C<number>: <the condition> | check: <how it is checked>`, with its result; and one entry under `tasks` for each task, its first line `T<number> | <title> | after: <T numbers or none>` and its request on the lines after.',
          )
          return work(goal)
        }
        return rest(
          goal,
          'waiting',
          both(
            `${japanese(unread)} 直すところを書いて、${current.title} を差し戻してください。`,
            `${english(unread)} Send ${current.title} back with what to change.`,
          ),
        )
      }
      // Settled by the first run; from then on only how each stands is taken.
      const conditions: Condition[] = first ? report.conditions.map(({ id, text }) => ({ id, text })) : goal.conditions
      const result = (id: string) => report.conditions.find(condition => condition.id === id)?.result
      const number = goal.rounds.length + 1
      const round: Round = {
        task: current.id,
        at: new Date().toISOString(),
        passed: conditions.filter(condition => result(condition.id) === 'passed').map(condition => condition.id),
        skipped: conditions.filter(condition => result(condition.id) === 'skipped').map(condition => condition.id),
      }
      const asked = report.tasks.map(task => ({ ...task, key: `${number}-${task.key}`, after: task.after.map(key => `${number}-${key}`), round: number }))
      goal = updateGoal(goalId, { conditions, rounds: [...goal.rounds, round], plan: [...goal.plan, ...asked], status: 'active', reason: null })
      record(
        'info',
        'server',
        'goal',
        both(
          `${goal.title}: ${number} 周目、合格条件 ${round.passed.length} / ${conditions.length}`,
          `${goal.title}: round ${number}, ${round.passed.length} of ${conditions.length} conditions hold`,
        ),
        { task: current.id, data: { goal: goalId, round: number, passed: round.passed.length, conditions: conditions.length, tasks: asked.length } },
      )
    }
    await finish(current.id)
    // Only the first run's copy of the goal's files is kept: the later runs and the tasks get theirs from it.
    if (tasks.find(task => task.role === 'factory')?.id !== current.id) removeAttachments(current.id)
    tasks = tasksOfGoal(goalId)
  }

  // The run has ended, and its round says where the goal stands.
  const last = goal.rounds.at(-1)
  if (!last || last.task !== current.id) return
  const number = goal.rounds.length
  const mine = () => goal!.plan.filter(planned => planned.round === number)
  const taskOf = (planned: Planned) => (planned.task ? tasks.find(task => task.id === planned.task) : undefined)
  if (!mine().some(planned => planned.task) && !last.go) {
    const open = goal.conditions.length - last.passed.length - last.skipped.length
    const score = `${last.passed.length} / ${goal.conditions.length}`
    if (open === 0)
      return rest(
        goal,
        'done',
        last.skipped.length
          ? both(`ここでは確かめられなかった合格条件が ${last.skipped.length} 件あります。`, `${last.skipped.length} conditions could not be checked here.`)
          : null,
      )
    if (mine().length === 0)
      return rest(
        goal,
        'stopped',
        both(
          `満たせていない合格条件がありますが（${score}）、次のタスクが出ませんでした。`,
          `Conditions are still open (${score}), and no further task was asked for.`,
        ),
      )
    // No better than before, round after round.
    const best = (rounds: Round[]) => Math.max(0, ...rounds.map(entry => entry.passed.length))
    const stall = settings.limits.stall_rounds
    if (goal.rounds.length > stall && best(goal.rounds) <= best(goal.rounds.slice(0, -stall)))
      return rest(
        goal,
        'stopped',
        both(`${stall} 周続けて、通る合格条件が増えませんでした（${score}）。`, `No more conditions held for ${stall} rounds in a row (${score}).`),
      )
    if (goal.rounds.length >= settings.limits.goal_rounds)
      return rest(
        goal,
        'stopped',
        both(
          `周回の上限（${settings.limits.goal_rounds} 周）に届きました（${score}）。`,
          `The limit of ${settings.limits.goal_rounds} rounds was reached (${score}).`,
        ),
      )
  }

  // What the goal has cost, and what the goals' tasks cost today: a task counts on the day it last changed.
  const spent = tasks.reduce((sum, task) => sum + task.cost_usd, 0)
  const today = listTasks()
    .filter(task => task.goal && dayOf(task.updated_at) === dayOf(Date.now()))
    .reduce((sum, task) => sum + task.cost_usd, 0)
  // Let go on by the operator, it may cost as much again: the limit is held against what it has cost since then.
  const from = Math.max(0, ...goal.rounds.map(entry => entry.from ?? 0))
  const over =
    spent - from >= settings.limits.goal_cost
      ? {
          status: 'stopped' as const,
          why: from
            ? both(
                `料金の上限（$${settings.limits.goal_cost}）に、再開してからまた届きました（再開してから $${(spent - from).toFixed(2)}、合わせて $${spent.toFixed(2)}）。`,
                `The cost limit of $${settings.limits.goal_cost} was reached again since it was let go on ($${(spent - from).toFixed(2)} since then, $${spent.toFixed(2)} in all).`,
              )
            : both(
                `料金の上限（$${settings.limits.goal_cost}）に届きました（$${spent.toFixed(2)}）。`,
                `The cost limit of $${settings.limits.goal_cost} was reached ($${spent.toFixed(2)}).`,
              ),
        }
      : today >= settings.limits.daily_cost
        ? {
            status: 'waiting' as const,
            why: both(
              `1 日の料金の上限（$${settings.limits.daily_cost}）に届きました。日付が変わると続けます。`,
              `The day's cost limit of $${settings.limits.daily_cost} was reached. It goes on tomorrow.`,
            ),
          }
        : undefined

  // The tasks of this round that are neither at work nor settled: the factory's to attend to, or the operator's.
  const withOperator: Task[] = []
  let pending = false
  for (const planned of mine()) {
    const task = planned.task ? getTask(planned.task) : undefined
    if (!task || moving(task) || landed(task) || dropped(task)) continue
    // Left to the operator before, and neither it nor what the settings allow has changed since.
    if (planned.seen === lookedAt(task, settings)) {
      withOperator.push(task)
      continue
    }
    const others = mine().flatMap(other => (other.task && other.task !== task.id ? [getTask(other.task)!] : []))
    // The first of the round's tasks that is taking the base in holds the others back until it has landed; one
    // that was left to the operator holds nobody.
    const holder = mine()
      .flatMap(other => {
        const held = other.task ? getTask(other.task) : undefined
        return held && other.seen !== lookedAt(held, settings) ? [held] : []
      })
      .find(other => !landed(other) && !dropped(other) && takingIn(other))
    const held = holder !== undefined && holder.id !== task.id
    const outcome = await attend(task, settings, { over: Boolean(over), free: !others.some(landing) && !held, held, peers: others.length })
    const now = getTask(task.id)!
    if (outcome === 'pending') pending = true
    if (outcome !== 'operator') continue
    goal = updateGoal(goalId, { plan: goal.plan.map(entry => (entry.key === planned.key ? { ...entry, seen: lookedAt(now, settings) } : entry)) })
    withOperator.push(now)
  }

  // The tasks whose turn has come are started, as many at a time as the settings allow.
  tasks = tasksOfGoal(goalId)
  const byKey = new Map(mine().map(planned => [planned.key, planned]))
  /** It will never start: a task it comes after was given up, or will never start itself. */
  const never = (planned: Planned) => barred(planned, mine(), taskOf)
  if (!over) {
    let atWork = tasks.filter(task => !task.role && moving(task)).length
    const open = goal.conditions.filter(condition => !last.passed.includes(condition.id))
    for (const planned of mine()) {
      if (atWork >= settings.limits.parallel) break
      if (planned.task || never(planned)) continue
      const before = planned.after.flatMap(key => byKey.get(key) ?? [])
      if (!before.every(other => taskOf(other) && landed(taskOf(other)!))) continue
      const id = make(goal, tasks, {
        title: planned.title,
        prompt: `${planned.request}\n\n---\n\nThis task is one part of a larger goal: ${goal.title}\nThe conditions of that goal which do not hold yet (other tasks deal with the ones this request does not name):\n${open.map(condition => `- ${condition.id}: ${condition.text}`).join('\n')}${designPart(loadFactory())}`,
      })
      goal = updateGoal(goalId, { plan: goal.plan.map(entry => (entry.key === planned.key ? { ...entry, task: id } : entry)) })
      tasks = tasksOfGoal(goalId)
      atWork++
    }
  }

  if (pending || tasks.some(task => !task.role && moving(task))) return work(goal)
  if (withOperator.length) return rest(goal, 'waiting', waitingFor(withOperator))
  // A pull request of the round that was just opened is merged at the next look, whatever the goal has cost:
  // merging costs nothing, and a goal that stopped here would leave a change it approved half landed.
  if (over && mine().some(planned => taskOf(planned) !== undefined && landing(taskOf(planned)!))) return work(goal)
  if (over) return rest(goal, over.status, over.why)
  // A task waits for its turn (a pull request before it is on its way): looked at again when that changes.
  if (!mine().every(planned => (taskOf(planned) ? landed(taskOf(planned)!) || dropped(taskOf(planned)!) : never(planned)))) return work(goal)
  // Everything of this round is settled: look at the base branch again.
  work(goal)
  make(goal, tasks, { title: runTitle(goal.title, number + 1), prompt: requestOf(goal, tasks), role: 'factory' })
}

/** The goals' turns: one look at a time for each, and no more than one waiting behind it, however many of its tasks change at once. */
const turns = new Map<string, Promise<void>>()

const queued = new Set<string>()

function inTurn(goalId: string, what: () => void | Promise<void>): Promise<void> {
  const next = (turns.get(goalId) ?? Promise.resolve())
    .then(what)
    .catch(error => log.error('goal.failed', { goal: goalId, error: error instanceof Error ? error : new Error(inLanguage(said(error), 'en')) }))
  turns.set(goalId, next)
  return next
}

/** Look at a goal again: one of its tasks changed, or time has passed. */
export function advance(goalId: string): Promise<void> {
  if (queued.has(goalId)) return turns.get(goalId)!
  queued.add(goalId)
  return inTurn(goalId, () => {
    queued.delete(goalId)
    return step(goalId)
  })
}

const BY_OPERATOR = both('止めました。「続ける」で再開します。', 'Stopped. It goes on when you say so.')

/** Stop a goal: its tasks at work are stopped, and nothing more is started or decided for it until it is told to go on. */
export function stopGoal(goalId: string): Promise<void> {
  return inTurn(goalId, () => {
    const goal = getGoal(goalId)
    if (!goal || goal.status === 'done' || goal.status === 'stopped') return
    rest(goal, 'stopped', BY_OPERATOR)
    // A pull request being opened is let finish: half of one helps nobody. What is stopped here says so in its
    // record: it is the factory's to run again when the goal goes on, however late the stop reaches it.
    for (const task of tasksOfGoal(goalId)) {
      if (!moving(task) || task.status === 'publishing') continue
      act(task, 'stop', both('ファクトリーを止めたので、このタスクも止めます', 'The factory was stopped, and this task with it'))
      void stop(task.id)
    }
  })
}

/** Let a stopped goal go on: from where it was, past the limit that stopped it if one did. The tasks stopped with it are run again. */
export function resumeGoal(goalId: string): Promise<void> {
  return inTurn(goalId, () => {
    const goal = getGoal(goalId)
    if (goal?.status !== 'stopped') return
    const tasks = tasksOfGoal(goalId)
    // Past the limit that stopped it: what it has cost up to here no longer counts against what it may cost.
    const from = tasks.reduce((sum, task) => sum + task.cost_usd, 0)
    const rounds = goal.rounds.map((round, index) => (index === goal.rounds.length - 1 ? { ...round, go: true as const, from } : round))
    updateGoal(goalId, { status: 'active', reason: null, rounds })
    record('info', 'server', 'goal', both(`${goal.title}: ファクトリーを再開しました`, `${goal.title}: the factory goes on`), { data: { goal: goalId } })
    for (const task of tasks) {
      if (task.status !== 'failed' || !stoppedByOperator(task)) continue
      act(task, 'resume', both('ファクトリーを再開したので、もう一度実行します', 'The factory goes on, so it is run again'))
      start(task.id)
    }
    // Its own last run was discarded before it said anything: the round is looked at anew.
    if (tasks.findLast(task => task.role === 'factory')?.status === 'discarded')
      make(goal, tasks, { title: runTitle(goal.title, goal.rounds.length + 1), prompt: requestOf(goal, tasks), role: 'factory' })
    return step(goalId)
  })
}

/** End a stopped goal as it is: it is not gone on with, and no longer stands among the goals being worked on. Its tasks stay as they are. */
export function closeGoal(goalId: string): Promise<void> {
  return inTurn(goalId, () => {
    const goal = getGoal(goalId)
    if (goal?.status !== 'stopped') return
    updateGoal(goalId, { status: 'done', reason: toColumn(both('合格条件を満たす前に終えました。', 'Ended before every condition held.')) })
    record('info', 'server', 'goal', both(`${goal.title}: ファクトリーを終えました`, `${goal.title}: the factory was ended`), { data: { goal: goalId } })
    for (const task of tasksOfGoal(goalId)) if (task.role) removeAttachments(task.id)
  })
}

/** A goal as the page lists it: how it stands, in figures. What each condition and task came to is on the goal's own page. */
function listed({ plan, rounds, conditions, reason, ...goal }: Goal, settings: AutomaticSettings, tasks = tasksOfGoal(goal.id)) {
  const round = plan.filter(planned => planned.round === rounds.length)
  const byId = new Map(tasks.map(task => [task.id, task]))
  const taskOf = (planned: Planned) => (planned.task ? byId.get(planned.task) : undefined)
  const merged = (planned: Planned) => Boolean(planned.task && byId.has(planned.task) && landed(byId.get(planned.task)!))
  return {
    ...goal,
    reason: reason ? fromColumn(reason) : null,
    conditions: conditions.length,
    /** The conditions that held, round by round. */
    rounds: rounds.map(round => round.passed.length),
    /** The tasks asked for in the round it is in. */
    planned: round.length,
    /** The factory carries it through: it has a run of its own, whatever became of that. Without one it is a group of tasks, each the operator's. */
    carried: tasks.some(task => task.role === 'factory'),
    /**
     * The tasks of the round the factory has left to the operator, as they stand: a task of a goal that waits for
     * its review or has failed is otherwise the factory's own to take up, and waits for nobody.
     */
    handed: round.flatMap(planned => {
      const task = taskOf(planned)
      return task && planned.seen === lookedAt(task, settings) ? [task.id] : []
    }),
    /**
     * Those of them that have not been started and still can be: each with the tasks it comes after that have
     * not landed yet; one without any waits only for its turn among the tasks at work.
     */
    queued: round
      .filter(planned => !planned.task && !barred(planned, round, taskOf))
      .map(planned => ({
        title: planned.title,
        after: planned.after.flatMap(key => round.filter(other => other.key === key && !merged(other)).map(other => other.title)),
      })),
  }
}

export function goalsForPage() {
  // The definition is read once for all of them: the page asks for this list every few seconds.
  const settings = automaticOf(loadFactory())
  return listGoals().map(goal => listed(goal, settings))
}

/**
 * A goal with all of its runs and tasks in one place, for its own page: what each condition came to round by
 * round, every run and task in the order of the rounds with what it took, and what the factory did with them.
 * The tasks themselves (how each stands, what it cost, its pull request) the page has from the list of tasks;
 * here is what only their records say.
 */
export function goalInFull(id: string) {
  const goal = getGoal(id)
  if (!goal) return undefined
  const tasks = tasksOfGoal(id)
  const byId = new Map(tasks.map(task => [task.id, task]))
  const records = new Map(tasks.map(task => [task.id, eventsAfter(task.id, 0)]))
  const settings = automaticOf(loadFactory())
  const { limits } = settings
  /** The round a run of the goal's own looked in, or is to look in: its name says so where it has not looked yet. */
  const roundOf = (task: Task) => {
    const looked = goal.rounds.findIndex(round => round.task === task.id)
    return looked >= 0 ? looked + 1 : Number(/ #(\d+)$/.exec(task.title)?.[1] ?? goal.rounds.length + 1)
  }
  const part = (round: number, title: string, task: Task | undefined, after: string[] = [], never = false) => {
    const events = task ? records.get(task.id)! : []
    const said = events.map(event => (event.data ?? {}) as Said)
    return {
      round,
      title,
      task: task?.id ?? null,
      /** Asked for and never to be started: a task it was to come after was given up, or its round ended without it. */
      barred: never,
      /** A run of the goal's own, and not a task it asked for. */
      own: task?.role === 'factory',
      /** How it stands and what it cost, for a task the page's list no longer has (a discarded one); null and 0 before there is a task. */
      status: task?.status ?? null,
      cost: task?.cost_usd ?? 0,
      /** For one that has not been started: the tasks it comes after that have not landed yet. */
      after,
      worked: workedTime(events),
      retries: said.filter(entry => entry.factory === 'retry').length,
      sentBack: said.filter(entry => entry.type === 'actor' && entry.level === 'feedback').length,
      /** What it cost, taken apart: by stage, by what its tools paid, and what neither accounts for. */
      spent: task ? spentOf(task, events) : null,
      /** The place that refuses calls and so keeps it waiting, if one does. */
      held: (task && heldUp(task)) ?? null,
    }
  }
  const own = tasks.filter(task => task.role === 'factory')
  const landedAlready = (planned: Planned) => Boolean(planned.task && byId.has(planned.task) && landed(byId.get(planned.task)!))
  const numbers = [...new Set([...own.map(roundOf), ...goal.plan.map(planned => planned.round)])].sort((one, other) => one - other)
  const asked = new Set(goal.plan.flatMap(planned => (planned.task ? [planned.task] : [])))
  return {
    goal: listed(goal, settings, tasks),
    limits: { cost: limits.goal_cost, rounds: limits.goal_rounds },
    /** What all of its runs and tasks cost, as it is held against the limit (discarded ones count), and its own runs of that. */
    cost: {
      all: tasks.reduce((sum, task) => sum + task.cost_usd, 0),
      own: own.reduce((sum, task) => sum + task.cost_usd, 0),
    },
    conditions: goal.conditions.map(condition => ({
      ...condition,
      results: goal.rounds.map(round => (round.passed.includes(condition.id) ? 'passed' : round.skipped.includes(condition.id) ? 'skipped' : 'failed')),
    })),
    rounds: goal.rounds.map((round, index) => ({
      task: round.task,
      at: round.at,
      passed: round.passed.length,
      asked: goal.plan.filter(planned => planned.round === index + 1).length,
    })),
    parts: [
      ...numbers.flatMap(number => {
        const round = goal.plan.filter(planned => planned.round === number)
        return [
          ...own.filter(task => roundOf(task) === number).map(task => part(number, task.title, task)),
          ...round.map(planned =>
            part(
              number,
              planned.title,
              planned.task ? byId.get(planned.task) : undefined,
              planned.task ? [] : planned.after.flatMap(key => round.filter(other => other.key === key && !landedAlready(other)).map(other => other.title)),
              // In a round that is over, whatever was not started never will be.
              !planned.task && (number < goal.rounds.length || barred(planned, round, other => (other.task ? byId.get(other.task) : undefined))),
            ),
          ),
        ]
      }),
      // Tasks made a part of the goal by hand: no round asked for them.
      ...tasks.filter(task => !task.role && !asked.has(task.id)).map(task => part(0, task.title, task)),
    ],
    /** What the factory did with the tasks, oldest first: ran one again, sent one back, approved one, merged one. */
    events: tasks
      .flatMap(task =>
        records.get(task.id)!.flatMap(event => {
          const data = (event.data ?? {}) as Said & { text?: Localized }
          return data.factory && data.text ? [{ at: event.at, task: task.id, what: data.factory, text: data.text }] : []
        }),
      )
      .sort((one, other) => (one.at < other.at ? -1 : one.at > other.at ? 1 : 0)),
  }
}

/**
 * The goals' rounds: a goal is looked at whenever one of its tasks changes, and every twenty seconds besides, for
 * what no task says (a pull request whose checks have ended, a day that has begun). After a restart every goal
 * that was under way is looked at once.
 */
export function startGoals(): void {
  bus.on('task', (task: Task) => {
    if (task.goal) void advance(task.goal)
  })
  setInterval(lookAgain, 20_000).unref()
  lookAgain()
}

/** Look at every goal that is under way: time has passed, or the definition's settings were changed. */
export function lookAgain(): void {
  for (const goal of listGoals()) if (goal.status === 'active' || goal.status === 'waiting') void advance(goal.id)
}
