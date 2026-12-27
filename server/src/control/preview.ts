import { randomBytes } from 'node:crypto'
import type { Duplex } from 'node:stream'
import { getTask } from './db.ts'
import { loadFactory } from './definition.ts'
import { equipment } from './equipment.ts'
import { bus, emit, set } from './events.ts'
import { launch } from './nodes.ts'
import type { Handle } from './nodes.ts'
import { holding, place } from './placement.ts'
import { readRecipe, saveRecipe } from './recipes.ts'
import { credentials, repositoryEnv } from '../core/credentials.ts'
import { forRepository } from '../core/factory.ts'
import { Problem, inLanguage, said, stacked } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { log } from '../core/logger.ts'
import { HOST, PORT } from '../core/paths.ts'
import type { Upstream } from '../core/protocol.ts'
import { requested } from '../core/recipe.ts'
import type { Task } from '../core/task.ts'

/**
 * Previews, on the server's side: a task that waits for review has its application started on its node, and the
 * operator opens it in a browser. The browser comes to a listener of this server's own (`http/preview.ts`), which
 * sends each of its connections down one the node opened for the purpose: the node dials, as it does for
 * everything else. That listener is one address, so one preview is up at a time; starting another ends it.
 */

/**
 * Where browsers find the preview: a port of its own, so that what a task made runs under another origin than
 * actor's page and cannot ask actor's API as the operator. `0` turns previews off.
 */
export const PREVIEW_PORT = Number(process.env.ACTOR_PREVIEW_PORT?.trim() || PORT + 2)

export const PREVIEW_HOST = process.env.ACTOR_PREVIEW_HOST?.trim() || HOST

/** Minutes without a request after which a preview is stopped: it holds its task's share of the node all the while. */
const IDLE = Number(process.env.ACTOR_PREVIEW_IDLE_MINUTES?.trim() || 30)

interface Step {
  text: Localized
  level: 'info' | 'error'
  at: string
}

interface Running {
  task: string
  node: string
  /** What the node shows to open a connection for this preview and no other. */
  channel: string
  state: 'starting' | 'live'
  steps: Step[]
  /** The latest line the application printed as it started. */
  line: string
  /** The port the application listens on in the task's environment, and the page to open, once it answers. */
  port?: number
  path?: string
  since: number
  usedAt: number
  /** What the task had cost when the node last said. */
  cost: number
  handle?: Handle
  /** Told to end: whatever its job says from now on is not the operator's to hear. */
  stopping: boolean
  over: boolean
  /** Resolves when the node's job has ended. */
  ended: Promise<void>
  end: () => void
  /** The node's connections that no request uses yet, and the requests that wait for one. */
  spare: Duplex[]
  waiting: ((socket?: Duplex) => void)[]
  /** The ones in use. */
  used: Set<Duplex>
}

/** The preview that is up or on its way up. */
let now: Running | undefined

/** Whether the listener got its port; without it nothing can be previewed. */
let listening = false

/** The tasks whose preview was asked for and waits for another's end. */
const wanted = new Set<string>()

/** How a task's last preview failed, until it is tried again or the task leaves its review. */
const failures = new Map<string, { error: Localized; steps: Step[]; at: string }>()

/** When a task's last preview ended: its containers are not stopped for idleness before they have idled from then. */
const endedAt = new Map<string, number>()

/** A task's preview as its page shows it. */
export interface PreviewState {
  /** The port browsers open, on the address they reach actor's page at; null when this server previews nothing. */
  port: number | null
  state: 'off' | 'starting' | 'live' | 'failed'
  steps: Step[]
  line: string
  /** The page the link opens. */
  path: string
  error?: Localized
  since?: string
  /** Minutes without a request after which it is stopped; 0 for never. */
  idle: number
  /** The task whose preview is up in this one's place; starting this one ends that. */
  other?: string
  /** The recipe says the repository has nothing a browser could open. */
  none: boolean
}

export function previewOf(task: Pick<Task, 'id' | 'repo'>): PreviewState {
  const github = loadFactory().repositories[task.repo]?.github
  const base = {
    port: listening ? PREVIEW_PORT : null,
    steps: [] as Step[],
    line: '',
    path: '/',
    idle: IDLE,
    none: github ? readRecipe(github)?.preview === null : false,
  }
  if (now?.task === task.id && !now.stopping)
    return { ...base, state: now.state, steps: now.steps, line: now.line, path: now.path ?? '/', since: new Date(now.since).toISOString() }
  if (wanted.has(task.id)) return { ...base, state: 'starting' }
  const other = now && !now.stopping ? { other: now.task } : {}
  const failure = failures.get(task.id)
  if (failure) return { ...base, ...other, state: 'failed', steps: failure.steps, error: failure.error }
  return { ...base, ...other, state: 'off' }
}

/** Whether a task's preview is up, on its way up, or asked for: its containers are then in use. */
export const previewing = (taskId: string) => (now?.task === taskId && !now.over) || wanted.has(taskId)

/** When a task's last preview ended, if it had one. */
export const previewEndedAt = (taskId: string) => endedAt.get(taskId)

/** Tell the pages: any task's preview may read differently now. */
const changed = () => void bus.emit('preview')

function ended(entry: Running, error?: Localized): void {
  if (entry.over) return
  entry.over = true
  holding.delete(entry.task)
  for (const socket of [...entry.spare, ...entry.used]) socket.destroy()
  for (const waiter of entry.waiting.splice(0)) waiter()
  endedAt.set(entry.task, Date.now())
  if (now === entry) now = undefined
  // A preview that was told to stop did not fail, whatever its job said as it ended.
  if (error && !entry.stopping) failures.set(entry.task, { error, steps: entry.steps, at: new Date().toISOString() })
  log.info('preview.ended', {
    task: entry.task,
    node: entry.node,
    stopped: entry.stopping,
    ...(error && !entry.stopping ? { message: inLanguage(error, 'en') } : {}),
  })
  entry.end()
  changed()
}

/** Keep what a preview's job says. */
function hear(entry: Running, github: string, message: Upstream): void {
  if (entry.over) return
  switch (message.type) {
    case 'step':
      entry.steps.push({ text: message.text, level: message.level, at: new Date().toISOString() })
      entry.line = ''
      break
    case 'progress':
      entry.line = message.text
      break
    case 'preview':
      entry.state = 'live'
      entry.port = message.port
      entry.path = message.path
      entry.usedAt = Date.now()
      entry.line = ''
      log.info('preview.live', { task: entry.task, node: entry.node, port: message.port })
      break
    // What Claude Code did to work out how the application is started is the task's: kept in its record, and paid for.
    case 'event':
      emit(entry.task, message.stage, message.data)
      return
    case 'task': {
      const cost = (message.patch as { cost_usd?: number }).cost_usd
      const task = getTask(entry.task)
      if (cost !== undefined && task && cost > entry.cost) {
        set(entry.task, { cost_usd: task.cost_usd + (cost - entry.cost) })
        entry.cost = cost
      }
      return
    }
    case 'recipe':
      saveRecipe(github, { ...message.recipe, measured: readRecipe(github)?.measured ?? message.recipe.measured })
      break
    default:
      return
  }
  changed()
}

/**
 * Start a task's application on its node, for the operator to try. The preview that is up, if any, is ended first.
 * What goes wrong is kept for the task's page to show.
 */
export async function startPreview(taskId: string): Promise<void> {
  if (!listening || wanted.has(taskId) || (now?.task === taskId && !now.stopping)) return
  wanted.add(taskId)
  failures.delete(taskId)
  changed()
  await endPreview()
  // Called off while the other preview ended, or its task sent back or approved in that while.
  const still = wanted.delete(taskId)
  const task = getTask(taskId)
  if (!still || !task || task.status !== 'review' || now) return changed()
  let end = () => {}
  const entry: Running = {
    task: taskId,
    node: task.node ?? '',
    channel: randomBytes(16).toString('hex'),
    state: 'starting',
    steps: [],
    line: '',
    since: Date.now(),
    usedAt: Date.now(),
    cost: task.cost_usd,
    stopping: false,
    over: false,
    ended: new Promise<void>(resolve => (end = resolve)),
    end: () => end(),
    spare: [],
    waiting: [],
    used: new Set(),
  }
  now = entry
  changed()
  try {
    const definition = loadFactory()
    const repo = definition.repositories[task.repo]
    if (!repo) throw new Error(`factory.yaml has no repository named ${task.repo}`)
    const recipe = readRecipe(repo.github)
    // The application runs in the task's environment, and holds there what a run of the task would.
    const placed = await place(task, requested(recipe))
    if (entry.stopping) return ended(entry)
    if ('wait' in placed)
      throw new Problem(
        stacked({ ja: 'ノードに空きがないので、プレビューを起動できません。', en: 'The preview cannot be started: its node has no room.' }, placed.wait),
      )
    entry.node = placed.node.name
    holding.set(taskId, { node: placed.node.name, resources: placed.resources })
    log.info('preview.starting', { task: taskId, node: entry.node })
    entry.handle = launch(
      placed.node,
      {
        op: 'preview',
        task,
        factory: forRepository(definition, task.repo),
        credentials: credentials(),
        recipe,
        env: repositoryEnv(repo.github),
        equipment: equipment(),
        resources: placed.resources,
        pool: placed.pool,
        ceiling: placed.ceiling,
        channel: entry.channel,
      },
      message => hear(entry, repo.github, message),
    )
    entry.handle.done.then(
      // A job that ends by itself before it was told to has nothing up any more.
      () => ended(entry, entry.state === 'live' ? undefined : { ja: 'プレビューは、起動する前に終わりました。', en: 'The preview ended before it was up.' }),
      error => ended(entry, said(error)),
    )
  } catch (error) {
    ended(entry, said(error))
  }
}

/** End the preview that is up: a task's, or whichever it is. Resolves once its node has ended it, or cannot be waited for. */
export function endPreview(taskId?: string): Promise<void> {
  if (taskId) wanted.delete(taskId)
  const entry = now
  if (!entry || (taskId && entry.task !== taskId)) return Promise.resolve()
  if (!entry.stopping) {
    entry.stopping = true
    // The link is dead from now on, whatever the node still has to do.
    for (const socket of [...entry.spare.splice(0), ...entry.used]) socket.destroy()
    for (const waiter of entry.waiting.splice(0)) waiter()
    // Not handed to its node yet, it ends where it is (`startPreview`).
    entry.handle?.tell({ type: 'stop' })
    // A node that does not answer is not waited for: it ends what it has when it is back (`nodes.ts`).
    setTimeout(() => ended(entry), 30_000).unref()
    changed()
  }
  return entry.ended
}

/** A connection a node opened for a preview: taken if that preview is up and the node is the one it runs on. */
export function offer(channel: string, node: string, socket: Duplex): boolean {
  const entry = now
  if (!entry || entry.over || entry.stopping || entry.channel !== channel || entry.node !== node) return false
  socket.on('error', () => socket.destroy())
  socket.once('close', () => {
    entry.used.delete(socket)
    const at = entry.spare.indexOf(socket)
    if (at !== -1) entry.spare.splice(at, 1)
  })
  const waiter = entry.waiting.shift()
  if (waiter) {
    entry.used.add(socket)
    waiter(socket)
  } else entry.spare.push(socket)
  return true
}

/** Whether a channel is a preview's that is still wanted: a node that asks about any other has nothing left to carry. */
export const wantsTunnel = (channel: string) => Boolean(now && !now.over && !now.stopping && now.channel === channel)

/**
 * The application a browser's request goes to: the port it listens on in its environment. Undefined when no
 * preview is up. Asking counts as use: a preview idles from the last request.
 */
export function shown(): { port: number } | undefined {
  if (!now || now.state !== 'live' || now.stopping || now.port === undefined) return undefined
  now.usedAt = Date.now()
  return { port: now.port }
}

/** A connection to the application: one its node holds open, or the next the node opens. */
export function connect(): Promise<Duplex> {
  const entry = now
  if (!entry || entry.state !== 'live' || entry.stopping) return Promise.reject(new Error('No preview is up.'))
  const spare = entry.spare.shift()
  if (spare) {
    entry.used.add(spare)
    return Promise.resolve(spare)
  }
  return new Promise((resolve, reject) => {
    const waiter = (socket?: Duplex) => {
      clearTimeout(timer)
      if (socket) resolve(socket)
      else reject(new Error('The preview ended.'))
    }
    const timer = setTimeout(() => {
      const at = entry.waiting.indexOf(waiter)
      if (at !== -1) entry.waiting.splice(at, 1)
      reject(new Error("The preview's node did not connect in time."))
    }, 10_000)
    entry.waiting.push(waiter)
  })
}

/** The listener says whether it got its port. */
export function previewListening(there: boolean): void {
  listening = there
  changed()
}

/**
 * The previews' rounds: one that nobody has used for long enough is stopped, and so is one whose task left its
 * review, since what it showed is no longer what the task has.
 */
export function startPreviews(): void {
  bus.on('task', (task: Task) => {
    if (task.status === 'review') return
    failures.delete(task.id)
    if (previewing(task.id)) void endPreview(task.id)
  })
  // Looked at every half minute, or twice in the wait itself where that is shorter.
  if (IDLE > 0)
    setInterval(
      () => {
        if (now && now.state === 'live' && !now.stopping && Date.now() - now.usedAt > IDLE * 60_000) {
          log.info('preview.idle', { task: now.task, minutes: IDLE })
          void endPreview(now.task)
        }
      },
      Math.min(30_000, IDLE * 30_000),
    ).unref()
}
