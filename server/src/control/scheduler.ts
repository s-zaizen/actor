import { removeAttachments } from './attachments.ts'
import { eventsAfter, getTask, listTasks } from './db.ts'
import { forTask, loadFactory } from './definition.ts'
import { equipment, toolEnv } from './equipment.ts'
import { bus, emit, note, set } from './events.ts'
import { attendance } from './fleet.ts'
import { record } from './journal.ts'
import { isThere, launch, listen, watch } from './nodes.ts'
import type { Handle } from './nodes.ts'
import { GIB, forgetStatuses, nodeOf, place, running } from './placement.ts'
import type { Placement, Run } from './placement.ts'
import { endPreview, previewEndedAt, previewing, startPreview } from './preview.ts'
import { readRecipe, saveRecipe } from './recipes.ts'
import { PLACES } from '../core/account.ts'
import { credentials, repositoryEnv } from '../core/credentials.ts'
import { gatesOn, withoutGates } from '../core/factory.ts'
import { fromColumn, inLanguage, said, stacked, toColumn } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { withAttachments } from '../core/attachments.ts'
import type { Attachment } from '../core/attachments.ts'
import type { Report, Resources, Upstream } from '../core/protocol.ts'
import { faded, requested } from '../core/recipe.ts'
import { sourceOf } from '../core/source.ts'
import type { ModelSource } from '../core/source.ts'
import { BASE_MOVED } from '../core/task.ts'
import type { Task, TaskPatch } from '../core/task.ts'

/**
 * The server's side of running tasks: the line of tasks that wait for a node, what each is told when it
 * starts, and keeping what the node's worker reports. Where a task goes is `placement.ts`; the work itself
 * is `node/runner.ts`, on the node.
 */

/** How a task comes back to the line: sent back with comments (`at` the stage it is held after, else from review), run again from the stage that failed, or let go on after the stage it was held at. */
interface Reentry {
  rework?: string
  at?: string
  from?: { stage: string; error: string }
  after?: string
}

/** The tasks that wait for a node with room, oldest first. `held` is the hold a task was last told it waits for. */
const waiting: ({ taskId: string; told?: boolean; held?: number } & Reentry)[] = []

type Place = ModelSource['kind']

/**
 * A place that refuses calls for the account they are made with (`core/account.ts`): a key that is wrong or past
 * its date, no credit, a limit reached. No task that would ask there is started while that lasts, since each
 * would only fail the same way; the ones that met the refusal wait in the line with them. Whether it still
 * lasts is found out by letting one task through from time to time (`trial`): its first answer from the place
 * ends the hold, and so does the operator saving that connection again.
 */
interface Hold {
  since: number
  /** What the place said. */
  why: Localized
  /** When the next task is let through to try, and how long after that one the one after it. */
  next: number
  wait: number
  /** The task that is trying now. */
  trial?: string
}

const holds = new Map<Place, Hold>()

/** The first try comes a minute after the refusal, each later one after twice as long, and none later than a quarter of an hour after the last. */
const FIRST_TRIAL = Number(process.env.ACTOR_HOLD_TRIAL_SECONDS ?? 60) * 1000
const LAST_TRIAL = Math.max(FIRST_TRIAL, 15 * 60_000)

/** The tasks whose run was refused, with where and in what words, until that run has ended. */
const refusals = new Map<string, { place: Place; why: Localized }>()

/** The places a task's stages ask their models at: its own choice of model where it made one, else each stage's. */
function placesOf(task: Task): Place[] {
  const definition = loadFactory()
  if (!definition.repositories[task.repo]) return []
  const factory = forTask(definition, task)
  return [...new Set(factory.stages.map(stage => sourceOf(task.model ?? stage.model ?? factory.agent.model).kind))]
}

/** The place a stage of a task asks its model at. A step that is no stage of the line asks the definition's. */
function placeAt(task: Task, stage: string | null): Place {
  const definition = loadFactory()
  const own = definition.repositories[task.repo] ? forTask(definition, task).stages.find(entry => entry.id === stage) : undefined
  return sourceOf(task.model ?? own?.model ?? definition.agent.model).kind
}

/** What a place said when it refused, cut to its first line for a line of the journal or a note. */
const words = (why: Localized, language: 'ja' | 'en') => inLanguage(why, language).split('\n')[0].slice(0, 300)

/** Hold the line for a place, or take note that it still refuses. */
function hold(place: Place, why: Localized, taskId: string): void {
  const held = holds.get(place)
  if (held) {
    held.why = why
    if (held.trial === taskId) held.trial = undefined
    return
  }
  holds.set(place, { since: Date.now(), why, next: Date.now() + FIRST_TRIAL, wait: FIRST_TRIAL })
  record(
    'error',
    'server',
    'hold',
    {
      ja: `${inLanguage(PLACES[place], 'ja')}が呼び出しを断りました。ここを使うタスクは待たせます（${words(why, 'ja')}）`,
      en: `Calls to ${inLanguage(PLACES[place], 'en')} are refused, so the tasks that ask there wait (${words(why, 'en')})`,
    },
    { task: taskId, data: { place } },
  )
}

/** End the hold on a place: a call there was answered, or the operator saved the connection again. */
export function release(place: Place): void {
  if (!holds.delete(place)) return
  record(
    'info',
    'server',
    'hold',
    {
      ja: `${inLanguage(PLACES[place], 'ja')}の呼び出しが通るようになりました。待っていたタスクを進めます`,
      en: `Calls to ${inLanguage(PLACES[place], 'en')} are answered again. The tasks that waited go on`,
    },
    { data: { place, released: true } },
  )
  void pump()
}

/** The hold a task has to wait for, if any: one on a place it would ask, where no try is due or another task is trying. */
function heldBy(task: Task): { place: Place; hold: Hold } | undefined {
  for (const place of placesOf(task)) {
    const held = holds.get(place)
    if (held && (held.trial || Date.now() < held.next)) return { place, hold: held }
  }
  return undefined
}

/**
 * What keeps a task from going on, where a place it asks refuses calls: the place, since when, and what it said.
 * For a task that waits in the line, and for the one that is let through to try. A goal's page says it first.
 */
export function heldUp(task: Task): { place: Localized; since: string; why: Localized } | undefined {
  if (task.status !== 'queued' && task.status !== 'preparing' && task.status !== 'running') return undefined
  for (const place of placesOf(task)) {
    const held = holds.get(place)
    if (held && (task.status === 'queued' || held.trial === task.id))
      return { place: PLACES[place], since: new Date(held.since).toISOString(), why: { ja: words(held.why, 'ja'), en: words(held.why, 'en') } }
  }
  return undefined
}

/** A task is started while a place it asks is held: it is the one that tries, and the next try is put off. */
function tries(task: Task): void {
  for (const place of placesOf(task)) {
    const held = holds.get(place)
    if (!held) continue
    held.trial = task.id
    held.wait = Math.min(held.wait * 2, LAST_TRIAL)
    held.next = Date.now() + held.wait
  }
}

const progressNow = new Map<string, string>()

/** What a task is doing right now, in its worker's words. */
export const progressOf = (taskId: string) => progressNow.get(taskId) ?? ''

/** Keep what a task's worker reports. */
function relay(taskId: string, github: string, message: Upstream): void {
  switch (message.type) {
    case 'event': {
      const data = message.data as { type?: string; refused?: Place; text?: Localized; failed?: boolean; error?: unknown; message?: { model?: string } } | null
      if (data?.type === 'actor' && data.refused) refusals.set(taskId, { place: data.refused, why: data.text ?? '' })
      // The task that tries a held place got an answer there: the place takes calls again. What stands in an
      // answer's place to say that the call failed is none: pi's last message of a refused call, and the one
      // Claude Code writes itself, in no model's name.
      if (holds.size && data?.type === 'assistant' && !data.failed && !data.error && data.message?.model !== '<synthetic>') {
        const task = getTask(taskId)
        const place = task && placeAt(task, message.stage)
        if (place && holds.get(place)?.trial === taskId) release(place)
      }
      return emit(taskId, message.stage, message.data)
    }
    case 'task': {
      // Where a task is, and that it exists, is the server's to say.
      const { id: _id, node: _node, created_at: _created, updated_at: _updated, ...patch } = message.patch as TaskPatch & Partial<Task>
      set(taskId, patch)
      return
    }
    case 'recipe':
      // The measurement is kept here and may be newer than the worker's copy.
      return saveRecipe(github, { ...message.recipe, measured: readRecipe(github)?.measured ?? message.recipe.measured })
    case 'progress':
      progressNow.set(taskId, message.text)
      bus.emit('progress', { taskId, text: message.text })
      return
    case 'usage': {
      const recipe = readRecipe(github)
      const memory = Math.round((message.memory / GIB) * 10) / 10
      const run = running.get(taskId)
      if (run) run.peak = Math.max(run.peak ?? 0, memory)
      // A new high counts at once; a lower run brings the figure down only when it ends (`settle`).
      if (recipe && memory > (recipe.measured?.memory ?? 0)) saveRecipe(github, { ...recipe, measured: { memory, at: new Date().toISOString() } })
    }
  }
}

function begin(task: Task, entry: Reentry, { node, resources, pool, ceiling }: Placement): void {
  const definition = loadFactory()
  const repo = definition.repositories[task.repo]
  if (!repo) {
    note(task.id, null, `factory.yaml has no repository named ${task.repo}`, 'error')
    set(task.id, { status: 'failed', error: `factory.yaml has no repository named ${task.repo}` })
    return
  }
  // The node gets the definition with this repository's stages as the stages, without their gates where the task does not judge them.
  const factory = gatesOn(definition, task) ? forTask(definition, task) : withoutGates(forTask(definition, task))
  task = set(task.id, { node: node.name, status: 'preparing', stage: 'prepare', error: null })
  const rework = entry.rework !== undefined
  // Run again after a failure, the stages that ended are not repeated: the session remembers them.
  const failedAt = entry.from ? factory.stages.findIndex(stage => stage.id === entry.from!.stage) : -1
  const heldAt = entry.at ? factory.stages.findIndex(stage => stage.id === entry.at) : -1
  const passed = entry.after ? factory.stages.findIndex(stage => stage.id === entry.after) : -1
  // Let go on after a stage, the line starts behind it; sent back from a stage, that stage runs again; sent back from
  // review, planning is not repeated; run again after a failure, the line starts at the stage that failed.
  const from = passed >= 0 ? passed + 1 : rework && heldAt >= 0 ? heldAt : rework && factory.stages.length > 1 ? 1 : failedAt > 0 ? failedAt : 0
  // The operator's words are for an agent: where they would start the line at a check actor runs itself, it starts at
  // the agent's stage before the check, which the check then follows.
  const start = rework && factory.stages[from]?.check ? factory.stages.findLastIndex((stage, at) => at < from && !stage.check) : from
  const gear = equipment()
  const handle = launch(
    node,
    {
      op: 'run',
      task,
      factory,
      credentials: credentials(),
      recipe: readRecipe(repo.github),
      env: { ...toolEnv(gear.tools), ...repositoryEnv(repo.github) },
      equipment: gear,
      resources,
      pool,
      ceiling,
      // The node knows whether the stage a task was let go on after skipped the next (`after`). It starts at the first
      // of these stages and goes down the line from there.
      ...(passed >= 0 ? { after: entry.after } : {}),
      stages: factory.stages.slice(Math.max(start, 0)),
      feedback: rework
        ? heldAt >= 0 && start === heldAt
          ? `## Comments from the operator on this stage's report\n\nThe operator read the report you gave for this stage and sent it back. Do the stage again with these comments.\n\n${entry.rework}`
          : `## Comments from the operator's review\n\n${entry.rework}`
        : // A check that ended early is simply run again: it has no session to be reminded of.
          failedAt > 0 && !factory.stages[failedAt].check
          ? `## Note from actor\n\nThis stage was started before and ended early: ${entry.from!.error.split('\n')[0]}\nWhat you did then is in this session. Look at the state it left and carry on from there; do not repeat what is already done.`
          : '',
    },
    // A run the task was taken from (stopped while its node was away) has nothing more to say about it.
    message => running.get(task.id)?.handle === handle && relay(task.id, repo.github, message),
  )
  follow(task.id, repo.github, node.name, resources, handle)
}

/** Let what was measured for a repository come down after a run that held less. */
function settle(github: string, peak: number): void {
  const recipe = readRecipe(github)
  if (!recipe?.measured || peak >= recipe.measured.memory) return
  saveRecipe(github, { ...recipe, measured: { memory: faded(recipe.measured.memory, peak), at: new Date().toISOString() } })
}

/** Count a task's run against its node until it ends. */
function follow(taskId: string, github: string, node: string, resources: Resources, handle: Handle): void {
  const entry: Run = { node, resources, handle }
  running.set(taskId, entry)
  handle.done
    .catch(error => {
      // The worker ends a task itself, in review or failed; this is a worker that could not.
      if (running.get(taskId) !== entry) return
      const message = stacked({ ja: `ノード ${node} での実行が途切れました。`, en: `The run on the node ${node} was cut off.` }, said(error))
      note(taskId, getTask(taskId)?.stage ?? null, message, 'error')
      set(taskId, { status: 'failed', error: toColumn(message) })
    })
    .finally(() => {
      if (entry.peak !== undefined) settle(github, entry.peak)
      const mine = running.get(taskId) === entry
      if (mine) running.delete(taskId)
      progressNow.delete(taskId)
      bus.emit('progress', { taskId, text: '' })
      const refused = refusals.get(taskId)
      refusals.delete(taskId)
      // A try that ended without an answer from the place, whatever ended it, is over: the next one comes at its time.
      for (const held of holds.values()) if (held.trial === taskId) held.trial = undefined
      const task = getTask(taskId)
      if (mine && refused && task?.status === 'queued') {
        hold(refused.place, refused.why, taskId)
        // Back in the line, to go on from where it was once the place answers.
        waiting.push({ taskId, ...reentry({ ...task, error: toColumn(refused.why) }) })
      }
      void pump()
    })
}

let pumping = false

let again = false

/** Start every waiting task that a node has room for. */
async function pump(): Promise<void> {
  if (pumping) {
    again = true
    return
  }
  pumping = true
  do {
    again = false
    for (const entry of [...waiting]) {
      const drop = () => waiting.includes(entry) && waiting.splice(waiting.indexOf(entry), 1)
      const task = getTask(entry.taskId)
      if (!task || task.status !== 'queued') {
        drop()
        continue
      }
      try {
        const held = heldBy(task)
        if (held) {
          if (entry.held !== held.hold.since) {
            note(task.id, task.stage, {
              ja: `${inLanguage(PLACES[held.place], 'ja')}が呼び出しを断っているので、待っています（${words(held.hold.why, 'ja')}）。設定の「接続」で直すと進みます。直ったかどうかは、ときどきタスクを 1 件だけ流して確かめます。`,
              en: `Waiting: calls to ${inLanguage(PLACES[held.place], 'en')} are refused (${words(held.hold.why, 'en')}). Put it right under Connections in the settings and the task goes on. Whether it is right again is found out by letting one task through from time to time.`,
            })
          }
          entry.held = held.hold.since
          continue
        }
        const repo = loadFactory().repositories[task.repo]
        const placed = await place(task, requested(repo && readRecipe(repo.github)))
        // Stopped or discarded while the nodes were asked.
        if (!waiting.includes(entry) || getTask(task.id)?.status !== 'queued') continue
        if ('wait' in placed) {
          if (!entry.told) note(task.id, null, placed.wait)
          entry.told = true
          continue
        }
        drop()
        // Its containers may be on their way down for the wait it just left, and its preview on its way out.
        await resting.get(task.id)
        await endPreview(task.id)
        // Stopped or discarded in that while: it is no longer in the queue, and must not be started.
        if (getTask(task.id)?.status !== 'queued') continue
        tries(task)
        begin(task, entry, placed)
      } catch (error) {
        drop()
        note(task.id, null, said(error), 'error')
        set(task.id, { status: 'failed', error: toColumn(said(error)) })
      }
    }
  } while (again)
  pumping = false
}

/**
 * Where a failed task was: in a stage, which it then goes on from, let go on after a stage it was held
 * at, or sent back with comments no stage has heard yet. Read from its events, since the failure may have come in a later
 * run's preparation.
 */
function interrupted(task: Pick<Task, 'id' | 'error'>): Reentry {
  for (const event of eventsAfter(task.id, 0).reverse()) {
    const data = event.data as { type?: string; level?: string; text?: Localized; queued?: boolean; after?: string; attachments?: Attachment[] }
    if (data.type !== 'actor') continue
    if (data.after) return { after: data.after }
    if (data.level === 'feedback' && !data.queued)
      return { rework: withAttachments(inLanguage(data.text ?? '', 'en'), data.attachments), at: event.stage ?? undefined }
    // The error goes into a note to Claude Code, which is in English.
    if (data.level === 'stage' && event.stage) return { from: { stage: event.stage, error: inLanguage(fromColumn(task.error ?? ''), 'en') } }
  }
  return {}
}

/**
 * Whether an agent has begun a conversation with the task. Claude Code's is the task's session; pi's and Codex's
 * are kept in the task's environment under names of their own, and the record has where each began.
 */
const conversing = (task: Pick<Task, 'id' | 'session_id'>): boolean =>
  Boolean(task.session_id) ||
  eventsAfter(task.id, 0).some(event => {
    const data = event.data as { type?: string; subtype?: string } | null
    return data?.type === 'system' && data.subtype === 'init'
  })

/**
 * Where a task that ended early comes back to the line: at the stage it was in, where a conversation has that
 * stage's work in it, whichever agent's it is. Without one, a stage could not go on from what it did.
 */
function reentry(task: Pick<Task, 'id' | 'error' | 'session_id'>): Reentry {
  const where = interrupted(task)
  return 'from' in where && !conversing(task) ? {} : where
}

/** Run a new task, or run a failed one again; the checkout and the agent's conversation are kept. */
export function start(taskId: string): void {
  const before = getTask(taskId)
  const where = before?.status === 'failed' && conversing(before) ? interrupted(before) : {}
  set(taskId, { status: 'queued', error: null })
  waiting.push({ taskId, ...where })
  void pump()
}

/** Send a task back with the operator's words, and the files that came with them: from review, or from the stage it is held after. */
export function rework(taskId: string, feedback: string, attachments: Attachment[] = []): void {
  const held = getTask(taskId)?.stage ?? undefined
  const task = set(taskId, { status: 'queued', error: null })
  emit(taskId, held ?? null, { type: 'actor', level: 'feedback', text: feedback, ...(attachments.length ? { attachments } : {}) })
  // Self improvement counts these: work the operator sent back says the most about the factory.
  record(
    'info',
    'server',
    'rework',
    { ja: `${task.title}: 差し戻し`, en: `${task.title}: sent back` },
    { task: taskId, data: { stage: held ?? null, repo: task.repo } },
  )
  waiting.push({ taskId, rework: withAttachments(feedback, attachments), at: held })
  void pump()
}

/** Let a task that is held after a stage go on with the stages behind it. */
export function proceed(taskId: string): void {
  const held = getTask(taskId)?.stage
  if (!held) return
  set(taskId, { status: 'queued', error: null })
  emit(taskId, held, { type: 'actor', level: 'info', text: { ja: '確認しました。続きを進めます', en: 'Reviewed. Going on with the rest' }, after: held })
  waiting.push({ taskId, after: held })
  void pump()
}

/**
 * A message from the operator, with the files that came with it, which the task has already kept: sends a reviewed
 * task back, or waits for the running stage to end. A running task's node fetches the files before the next stage.
 */
export function say(taskId: string, text: string, attachments: Attachment[] = []): void {
  const task = getTask(taskId)!
  if (task.status === 'review') return rework(taskId, text, attachments)
  emit(taskId, task.stage, { type: 'actor', level: 'feedback', text, queued: true, ...(attachments.length ? { attachments } : {}) })
  running
    .get(taskId)
    ?.handle.tell({ type: 'say', text: withAttachments(text, attachments), ...(attachments.length ? { attachments: task.attachments ?? '[]' } : {}) })
}

/** What a task the operator stopped fails with; a goal knows by it that the task is not to be run again by itself. */
export const STOPPED = { ja: '止めました。', en: 'Stopped.' }

export function stop(taskId: string): void {
  const job = running.get(taskId)
  if (job && !isThere(job.node)) {
    // Nobody is there to stop it; the task is given up here, whatever the node still does. The stop waits for the
    // node all the same: back, it ends the run, and nothing that run says changes the task any more.
    job.handle.tell({ type: 'stop' })
    running.delete(taskId)
    note(
      taskId,
      null,
      {
        ja: `止めました。ノード ${job.node} は応答していないので、そこで動いていたものは残っているかもしれません。`,
        en: `Stopped. The node ${job.node} is not responding, so what was running there may still be there.`,
      },
      'error',
    )
    set(taskId, { status: 'failed', error: toColumn(STOPPED) })
    return
  }
  if (job) return job.handle.tell({ type: 'stop' })
  const entry = waiting.findIndex(candidate => candidate.taskId === taskId)
  if (entry === -1) return
  waiting.splice(entry, 1)
  note(taskId, null, STOPPED, 'error')
  set(taskId, { status: 'failed', error: toColumn(STOPPED) })
}

/** A job about a task that is not at work: on its node, with what the node needs to know. */
function taskJob(task: Task, op: 'publish' | 'teardown' | 'diff' | 'pause'): Handle {
  const factory = forTask(loadFactory(), task)
  const github = factory.repositories[task.repo]?.github ?? ''
  return launch(nodeOf(task), { op, task, factory, credentials: credentials() }, message => relay(task.id, github, message))
}

/** Minutes a task waits for the operator, or stays failed, before its containers are stopped; 0 keeps them running. */
const REVIEW_IDLE = Number(process.env.ACTOR_REVIEW_IDLE_MINUTES ?? 30)

/** The waiting and failed tasks whose containers were stopped, and the stops under way. */
const rested = new Set<string>()

const resting = new Map<string, Promise<void>>()

/**
 * Stop the containers of the tasks that have waited for the operator long enough, or that have stayed failed or
 * waited for a place to take calls again as long. Reading the report and the changes, approving and publishing need none of them; sent back, let go on or
 * run again, the task starts them again as its run prepares.
 */
function rest(): void {
  for (const listed of listTasks()) {
    // A task that waits for a place to take calls again has its environment standing too, where a run of it was refused.
    const held = listed.status === 'queued' && waiting.some(entry => entry.taskId === listed.id && entry.held !== undefined)
    if (listed.status !== 'review' && listed.status !== 'failed' && !held) {
      rested.delete(listed.id)
      continue
    }
    // A preview runs in those containers; once it has ended, they idle from then.
    if (previewing(listed.id)) {
      rested.delete(listed.id)
      continue
    }
    if (rested.has(listed.id) || resting.has(listed.id) || !listed.branch || !listed.node || !isThere(listed.node)) continue
    if (Date.now() - Math.max(new Date(listed.updated_at).getTime(), previewEndedAt(listed.id) ?? 0) < REVIEW_IDLE * 60_000) continue
    const task = getTask(listed.id)!
    const stopping = (taskJob(task, 'pause').done as Promise<number>)
      .then(count => {
        rested.add(task.id)
        if (count === 0) return
        note(
          task.id,
          task.stage,
          task.status === 'queued'
            ? {
                ja: `待ったまま ${REVIEW_IDLE} 分たったので、環境のコンテナを止めました（${count} 個）。進められるようになると、もう一度起動します。`,
                en: `The task waited ${REVIEW_IDLE} minutes, so the containers of its environment were stopped (${count}). Once it can go on, it starts them again.`,
              }
            : task.status === 'failed'
              ? {
                  ja: `失敗したまま ${REVIEW_IDLE} 分たったので、環境のコンテナを止めました（${count} 個）。「もう一度実行」すると、もう一度起動します。`,
                  en: `The task stayed failed for ${REVIEW_IDLE} minutes, so the containers of its environment were stopped (${count}). Run again, the task starts them again.`,
                }
              : {
                  ja: `確認待ちが ${REVIEW_IDLE} 分続いたので、環境のコンテナを止めました（${count} 個）。変更の確認と承認はこのままできます。差し戻すか先へ進めると、もう一度起動します。`,
                  en: `The task waited ${REVIEW_IDLE} minutes for review, so the containers of its environment were stopped (${count}). The changes can be reviewed and approved as they are. Sent back or let go on, the task starts them again.`,
                },
        )
      })
      // Tried again on the next round.
      .catch(() => {})
      .finally(() => resting.delete(task.id))
    resting.set(task.id, stopping)
  }
}

/**
 * Start a task's application for the operator to try while the task waits for review (`preview.ts`). Its
 * containers are started again where they were stopped for the wait.
 */
export async function preview(taskId: string): Promise<void> {
  // They may be on their way down right now.
  await resting.get(taskId)
  rested.delete(taskId)
  await startPreview(taskId)
}

/** Commit what was reviewed, push the branch and open a draft pull request. */
export async function publish(taskId: string): Promise<void> {
  // A repeat is a measurement and never becomes a pull request, whoever asks; nor does a goal's own run, which changes nothing.
  if (getTask(taskId)?.repeats || getTask(taskId)?.role) return
  // What an earlier try said is over: this try says its own, or nothing.
  const task = set(taskId, { status: 'publishing', stage: 'publish', error: null })
  try {
    // Publishing removes the environment: a preview in it has ended first.
    await endPreview(taskId)
    await taskJob(task, 'publish').done
    // The clone is gone with the environment; so is what was handed over for it.
    if (getTask(taskId)?.status === 'done') removeAttachments(taskId)
  } catch (error) {
    // A base branch that moved under a goal's task is no failure: the task is sent back to take it in, by the factory itself.
    note(taskId, 'publish', said(error), inLanguage(said(error), 'en').startsWith(BASE_MOVED.en) ? 'info' : 'error')
    // Back to review: the work is intact and publishing can be tried again.
    set(taskId, { status: 'review', stage: null, error: toColumn(said(error)) })
  }
}

/**
 * End a task without a pull request: what it was for is done, and nothing of it is to be merged (a goal's own
 * run, or a task that changed no file). Its containers and its clone go; its record stays.
 */
export async function finish(taskId: string): Promise<void> {
  const task = set(taskId, { status: 'done', stage: null, error: null })
  if (!task.branch) return
  try {
    await taskJob(task, 'teardown').done
  } catch (error) {
    const why = said(error)
    note(taskId, null, { ja: `後片付けができませんでした: ${inLanguage(why, 'ja')}`, en: `Could not clean up: ${inLanguage(why, 'en')}` }, 'error')
  }
}

export async function discard(taskId: string): Promise<void> {
  const job = running.get(taskId)
  // A run on a node that is away may never end; the task is not kept waiting for it.
  const ends = job && isThere(job.node)
  stop(taskId)
  if (ends) await job.handle.done.catch(() => {})
  const task = set(taskId, { status: 'discarded', stage: null })
  removeAttachments(taskId)
  // Never placed, it left nothing anywhere.
  if (!task.branch) return
  try {
    await endPreview(taskId)
    await taskJob(task, 'teardown').done
  } catch (error) {
    const why = said(error)
    note(taskId, null, { ja: `後片付けができませんでした: ${inLanguage(why, 'ja')}`, en: `Could not clean up: ${inLanguage(why, 'en')}` }, 'error')
  }
}

const diffs = new Map<string, Promise<string | null>>()

/** Everything the task changed against the base so far, read from its checkout on its node. */
export function currentDiff(task: Task): Promise<string | null> {
  if (!task.base_sha) return Promise.resolve(null)
  // The page asks every few seconds; one worker at a time answers them all.
  let asked = diffs.get(task.id)
  if (!asked) {
    asked = (taskJob(task, 'diff').done as Promise<string | null>).finally(() => diffs.delete(task.id))
    diffs.set(task.id, asked)
  }
  return asked
}

/** Ask again who has room: the nodes, or what they may use, have changed. */
function replan(): void {
  forgetStatuses()
  void pump()
}

/** A task's run that a node kept going while this server was away: listen to it again. */
function adopt(node: string, job: Report, handle: Handle): void {
  const task = job.task ? getTask(job.task) : undefined
  if (!task || running.has(task.id) || !['preparing', 'running'].includes(task.status)) return
  const github = loadFactory().repositories[task.repo]?.github ?? ''
  listen(job.id, message => running.get(task.id)?.handle === handle && relay(task.id, github, message))
  follow(task.id, github, node, job.resources ?? requested(readRecipe(github)), handle)
}

/**
 * Pick up after a restart. Tasks that waited for a node wait again, each for what it waited for: sent back with the
 * operator's words, let go on after a stage, or run again after a failure, as its record says. A task that
 * was at work is still at work on its node, whose agent says so within a
 * minute; one no agent claims by then has been lost.
 */
export function resume(): void {
  for (const task of listTasks()) {
    if (task.status === 'queued') {
      // Going on from a stage needs the conversation that stage was in, as `start` asks of a failed task.
      waiting.push({ taskId: task.id, ...reentry(task) })
    }
    // The commit and the pull request may have been made; the operator looks and approves again if not.
    if (task.status === 'publishing')
      set(task.id, {
        status: 'review',
        stage: null,
        error: toColumn({
          ja: 'サーバーが再起動しました。PR ができているかを確かめてください。',
          en: 'The server restarted. Check whether the pull request was made.',
        }),
      })
  }
  void pump()
  setTimeout(() => {
    for (const task of listTasks()) {
      if (!['preparing', 'running'].includes(task.status) || running.has(task.id)) continue
      const message = {
        ja: 'サーバーが再起動し、このタスクを動かしていたノードが名乗り出ませんでした。「もう一度実行」で続きから進められます。',
        en: 'The server restarted, and the node that was running this task did not come forward. "Run again" goes on from where it was.',
      }
      note(task.id, task.stage, message, 'error')
      set(task.id, { status: 'failed', error: toColumn(message) })
    }
  }, 90_000).unref()
}

/**
 * The scheduler's rounds: listen to the nodes, look again for room every half minute (a node that was away, or
 * full of something else, may have some now), and stop the containers of tasks that waited for review long
 * enough.
 */
export function startScheduler(): void {
  watch({ changed: () => (attendance(), replan()), adopt })
  setInterval(() => waiting.length && void pump(), 30_000).unref()
  // Every minute, or as often as the wait itself where that is shorter.
  if (REVIEW_IDLE > 0) setInterval(rest, Math.min(60_000, REVIEW_IDLE * 60_000)).unref()
}
