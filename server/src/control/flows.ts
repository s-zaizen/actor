import { eventsAfter, listTasks, logsSince } from './db.ts'
import type { LogEntry } from './db.ts'
import { median } from './metrics.ts'
import { stageRuns } from './runs.ts'
import { forRepository, runsWith } from '../core/factory.ts'
import type { Factory } from '../core/factory.ts'
import type { Localized } from '../core/i18n.ts'

/**
 * How the factory itself is doing: what came of the requests, where the time went, what was done twice. Read
 * from the tasks' records and the journal, as the figures of what Claude Code spent are (`metrics.ts`).
 */

type Note = { type?: string; level?: string; text?: Localized; timestamp?: string; after?: string }

const CAUSES: [string, RegExp][] = [
  ['login', /not logged in|\/login/i],
  // actor's own finding that memory ran out stands above how Claude Code's end looked, and names the cause.
  ['memory', /at the memory limit|\(the limit of one task\)|\(the pool\) ran out/i],
  ['killed', /exit 137|SIGKILL|ended without a result/i],
  ['memory', /memory|メモリ/i],
  ['environment', /devcontainer|環境を|environment|docker/i],
  ['stopped', /^stopped|止めました/i],
  ['restart', /server restarted|再起動/i],
]

const causeOf = (text: string) => CAUSES.find(([, pattern]) => pattern.test(text))?.[0] ?? 'other'

export interface TaskFlow {
  id: string
  title: string
  repo: string
  at: string
  /** Where the task stands: merged, pull request open or closed, waiting for review, at work, failed, discarded. */
  outcome: 'merged' | 'open' | 'closed' | 'review' | 'working' | 'failed' | 'discarded'
  reviewed: boolean
  published: boolean
  sendBacks: number
  /** Seconds Claude Code was at work, and seconds the task stood waiting for the operator. */
  worked: number
  waited: number
  /** Seconds from the request to the first time it waited for review, and to its pull request; null where it never got there. */
  toReview: number | null
  toPull: number | null
  cost: number
  /** What was spent after the task was first sent back: the price of doing it again. */
  rework: number
  causes: string[]
}

function flowOf(
  task: {
    id: string
    title: string
    repo: string
    status: string
    pr_url: string | null
    pr_state: string | null
    created_at: string
    updated_at: string
    cost_usd: number
  },
  now: number,
): TaskFlow {
  const events = eventsAfter(task.id, 0)
  const runs = stageRuns(events)
  const time = (event: (typeof events)[number]) => Date.parse((event.data as Note).timestamp ?? event.at)
  const created = Date.parse(task.created_at)
  const ends = runs
    .filter(run => run.events.length)
    .map(run => ({ start: time(run.events[0]), end: time(run.events[run.events.length - 1]), cost: run.cost ?? 0 }))
  let idleSince: number | undefined
  let firstReview: number | undefined
  let sentBackAt: number | undefined
  let published: number | undefined
  let sendBacks = 0
  let waited = 0
  const causes: string[] = []
  /** The operator did something: the wait since the last stage ended is over. */
  const answered = (at: number) => {
    if (idleSince === undefined) return
    firstReview ??= idleSince
    waited += Math.max(0, at - idleSince)
    idleSince = undefined
  }
  for (const event of events) {
    const data = event.data as Note
    if (data.type !== 'actor') continue
    if (data.level === 'report' && event.stage && event.stage !== 'prepare' && event.stage !== 'publish') idleSince = time(event)
    if (data.level === 'stage') idleSince = undefined
    // Let go on from the stage it was held after: the operator has looked.
    if (data.after) answered(time(event))
    // A question is the operator at work on the review; once it is answered, the task waits again.
    if (data.level === 'question') answered(time(event))
    if (data.level === 'answer') idleSince = time(event)
    if (data.level === 'feedback') {
      // Said while a stage was at work, it is a message, not a send-back.
      if (idleSince !== undefined) {
        sendBacks++
        sentBackAt ??= time(event)
      }
      answered(time(event))
    }
    if (event.stage === 'publish') {
      // The operator approved. Whether there is a pull request, its report says; when it could not be opened, the task waits again.
      answered(time(event))
      if (data.level === 'report') published ??= time(event)
      if (data.level === 'error') idleSince = time(event)
    }
    if (data.level === 'error' && data.text) causes.push(causeOf(typeof data.text === 'string' ? data.text : (data.text.en ?? '')))
  }
  // Still waiting: the wait runs to this moment. Discarded while it waited: to when that was, which only the task itself says.
  if (task.status === 'review') answered(now)
  if (task.status === 'discarded') answered(Date.parse(task.updated_at))
  const worked = ends.reduce((total, run) => total + (run.end - run.start), 0) / 1000
  const rework = sentBackAt === undefined ? 0 : ends.filter(run => run.start > sentBackAt!).reduce((total, run) => total + run.cost, 0)
  const outcome: TaskFlow['outcome'] =
    task.status === 'done'
      ? task.pr_state === 'merged'
        ? 'merged'
        : task.pr_state === 'closed'
          ? 'closed'
          : 'open'
      : task.status === 'review'
        ? 'review'
        : task.status === 'failed'
          ? 'failed'
          : task.status === 'discarded'
            ? 'discarded'
            : 'working'
  return {
    id: task.id,
    title: task.title,
    repo: task.repo,
    at: task.created_at,
    outcome,
    reviewed: firstReview !== undefined,
    published: published !== undefined || task.status === 'done',
    sendBacks,
    worked,
    waited: waited / 1000,
    toReview: firstReview === undefined ? null : (firstReview - created) / 1000,
    toPull: published === undefined ? null : (published - created) / 1000,
    cost: task.cost_usd,
    rework,
    causes: [...new Set(causes)],
  }
}

let flowCache: { key: number; at: number; value: unknown } | undefined

/** What came of the tasks asked for in a span of time: the funnel, the time, the rework, the waste and the failures. */
export function factoryAnalytics(
  span: number,
  versions: {
    stage: string
    repo: string
    title: unknown
    version: { instructions: string; model: string | null; effort: string | null }
    seconds: number
    cost: number
  }[],
): unknown {
  if (flowCache && flowCache.key === span && Date.now() - flowCache.at < 30_000) return flowCache.value
  const now = Date.now()
  const since = now - span
  const flows = listTasks()
    // A repeat is a measurement, not something the operator asked the factory for: here it would count as a request that came to
    // nothing. So would a goal's own run, which plans and checks and has nothing to publish.
    .filter(task => !task.repeats && !task.role && Date.parse(task.created_at) >= since)
    .map(task => flowOf(task, now))
  const sum = (pick: (flow: TaskFlow) => number, from = flows) => from.reduce((total, flow) => total + pick(flow), 0)
  const numbers = (pick: (flow: TaskFlow) => number | null, from = flows) => from.map(pick).filter((value): value is number => value !== null)
  const pulled = flows.filter(flow => flow.published)
  const merged = flows.filter(flow => flow.outcome === 'merged')
  const lost = flows.filter(flow => flow.outcome === 'discarded' || flow.outcome === 'failed' || flow.outcome === 'closed')
  const causes = new Map<string, number>()
  for (const flow of flows) for (const cause of flow.causes) causes.set(cause, (causes.get(cause) ?? 0) + 1)
  const groups = new Map<string, typeof versions>()
  for (const entry of versions) {
    const key = `${entry.repo}/${entry.stage}/${entry.version.instructions}/${entry.version.model}/${entry.version.effort}`
    groups.set(key, [...(groups.get(key) ?? []), entry])
  }
  const value = {
    funnel: { requested: flows.length, reviewed: flows.filter(flow => flow.reviewed).length, published: pulled.length, merged: merged.length },
    standing: {
      working: flows.filter(flow => flow.outcome === 'working').length,
      review: flows.filter(flow => flow.outcome === 'review').length,
      open: flows.filter(flow => flow.outcome === 'open').length,
      failed: flows.filter(flow => flow.outcome === 'failed').length,
      discarded: flows.filter(flow => flow.outcome === 'discarded').length,
      closed: flows.filter(flow => flow.outcome === 'closed').length,
    },
    quality: {
      firstPass: pulled.filter(flow => flow.sendBacks === 0).length,
      published: pulled.length,
      sendBacks: sum(flow => flow.sendBacks),
      sentBack: flows.filter(flow => flow.sendBacks > 0).length,
    },
    time: {
      worked: sum(flow => flow.worked),
      waited: sum(flow => flow.waited),
      toReview: median(numbers(flow => flow.toReview)),
      toPull: median(numbers(flow => flow.toPull)),
      waitPerTask: median(numbers(flow => (flow.reviewed ? flow.waited : null))),
    },
    cost: {
      total: sum(flow => flow.cost),
      perPull: pulled.length ? sum(flow => flow.cost, pulled) / pulled.length : null,
      perMerged: merged.length ? sum(flow => flow.cost) / merged.length : null,
      rework: sum(flow => flow.rework),
      lost: sum(flow => flow.cost, lost),
    },
    causes: [...causes.entries()].map(([cause, count]) => ({ cause, count })).sort((a, b) => b.count - a.count),
    versions: [...groups.values()].map(group => ({
      stage: group[0].stage,
      repo: group[0].repo,
      title: group[0].title,
      version: group[0].version,
      runs: group.length,
      seconds: median(group.map(entry => entry.seconds)),
      cost: group.reduce((total, entry) => total + entry.cost, 0) / group.length,
    })),
    tasks: flows.sort((a, b) => b.at.localeCompare(a.at)),
  }
  flowCache = { key: span, at: Date.now(), value }
  return value
}

/** Whether a line of the journal says that a task came to the review with every stage done. Held after a stage, the line names that stage. */
export const isArrival = (entry: LogEntry): boolean => {
  const data = entry.data as { to?: string; stage?: string | null } | null
  return entry.kind === 'status' && data?.to === 'review' && !data.stage
}

/**
 * The repeats started in a span of time that have a result: they came to the review and are there still, or were
 * discarded after it. `factoryAnalytics` leaves repeats out. Discarding is the only end a repeat has and says
 * nothing about its result, so each is given as it stood in review.
 */
export function reviewedRepeats(span: number): TaskFlow[] {
  const now = Date.now()
  const arrived = new Set(
    logsSince('status', new Date(now - span).toISOString())
      .filter(isArrival)
      .map(entry => entry.task_id),
  )
  return listTasks()
    .filter(
      task => task.repeats && Date.parse(task.created_at) >= now - span && arrived.has(task.id) && (task.status === 'review' || task.status === 'discarded'),
    )
    .map(task => ({ ...flowOf(task, now), outcome: 'review' as const }))
}

/** The runs of stages that ended in a span of time, as the journal has them: what each ran with, how long it took and what it cost. */
function stageVersions(span: number) {
  return logsSince('stage', new Date(Date.now() - span).toISOString())
    .map(
      entry =>
        entry.data as {
          stage: string
          repo?: string
          title: unknown
          version?: { instructions: string; model: string | null; effort: string | null } | null
          seconds: number | null
          cost: number | null
        },
    )
    .filter(data => data.version && data.seconds !== null)
    .map(data => ({ stage: data.stage, repo: data.repo ?? '', title: data.title, version: data.version!, seconds: data.seconds!, cost: data.cost ?? 0 }))
}

/** `factoryAnalytics` over a span, with the versions of the stages that ran in it read from the journal. */
export function analyticsOver(span: number): unknown {
  return factoryAnalytics(span, stageVersions(span))
}

/** How far back the runs an estimate is made of go. */
export const ESTIMATED_FROM = 30 * 86_400_000

/** What a task would cost and take, by the runs of its stages before; the stages none of whose runs could be counted are named. */
export interface Estimate {
  cost: number
  seconds: number
  /** The runs of stages it was made of. */
  runs: number
  missing: Localized[]
}

/**
 * What a task of a repository would cost and take, with a model and an effort of its own or the definition's: for
 * each of its stages, the median of that stage's runs of the last thirty days on the same model and effort,
 * whatever its instructions were then. A stage with no such run is left out of the sums, and named.
 */
export function estimate(factory: Factory, repo: string, choice: { model: string | null; effort: string | null }): Estimate {
  const versions = stageVersions(ESTIMATED_FROM)
  const result: Estimate = { cost: 0, seconds: 0, runs: 0, missing: [] }
  for (const stage of forRepository(factory, repo).stages) {
    const { model, effort } = runsWith(factory, stage, choice)
    const runs = versions.filter(run => run.repo === repo && run.stage === stage.id && run.version.model === model && run.version.effort === effort)
    if (!runs.length) {
      result.missing.push(stage.title)
      continue
    }
    result.cost += median(runs.map(run => run.cost))
    result.seconds += median(runs.map(run => run.seconds))
    result.runs += runs.length
  }
  return result
}
