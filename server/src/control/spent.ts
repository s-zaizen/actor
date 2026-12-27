import { measured } from './metrics.ts'
import { TOOLS } from '../core/equipment.ts'
import type { Localized } from '../core/i18n.ts'
import type { Task, TaskEvent } from '../core/task.ts'

/**
 * What a task cost, taken apart, for the page that shows where a goal's money went: by the stages it went
 * through, by what its tools paid, and what neither accounts for. Read from the task's record alone, as the
 * figures of its runs are, so it comes out the same however often it is read.
 */

/** A stage of a task over all the runs it took: what they cost, how much of that was run again, and their tokens. */
export interface StageCost {
  stage: string
  title: Localized
  /** The model its last run asked; null where no answer said. */
  model: string | null
  runs: number
  cost: number
  /** Of the cost, the runs after the first: what was run again after a failed check, a send-back or a failure. */
  again: number
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
}

/** What one tool paid for one thing it asked: how often, what that came to, and how many payments named no amount. */
export interface ToolCost {
  /** The tool's name as it wrote it down (`higgsfield`); null where it named none. */
  tool: string | null
  /** The name the settings page has for it, where it is one of actor's tools. */
  title: string | null
  /** The model or the endpoint it asked; null where the record does not say. */
  asked: string | null
  count: number
  cost: number
  unknown: number
  why?: string
}

export interface Spent {
  stages: StageCost[]
  tools: ToolCost[]
  /** What the task's cost holds beyond the two: a question asked of it, a result that was lost on the way. */
  other: number
}

type Usage = { input_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number; output_tokens?: number }
type Said = {
  type?: string
  level?: string
  text?: Localized
  paid?: { tool?: unknown; asked?: unknown; count?: unknown; sum?: unknown; unknown?: unknown; why?: unknown }[]
  total_cost_usd?: number
  session_id?: string
  usage?: Usage
  message?: { model?: string }
}

/** The step before the stages, as the pipeline names it: the model works out what has to run beside the task. */
const PREPARE = 'prepare'
const ENVIRONMENT: Localized = { ja: '環境', en: 'Environment' }

/**
 * A note of payments from before they were written down by tool: how many and what they came to, read back out of
 * its words. The one tool that paid for anything then was the one that has pictures made, so they are its.
 */
const NOTED = /^What the tools paid: (\d+) payments?, \$(\d+(?:\.\d+)?)(?: \((\d+) of unknown amount(?:: (.*))?\))?\. Counted into the task's cost\.$/s
const BEFORE = 'higgsfield'

const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0)
const named = (value: unknown) => (typeof value === 'string' && value ? value : null)
const titled = (tool: string | null) => TOOLS.find(candidate => candidate.id === tool)?.title ?? null

/** What the tools of a task paid, by tool and by what each asked, out of the notes its node wrote after each stage. */
function toolsOf(events: TaskEvent[]): ToolCost[] {
  const lines = new Map<string, ToolCost>()
  const add = (entry: ToolCost) => {
    const key = `${entry.tool} ${entry.asked}`
    const line = lines.get(key)
    if (!line) return void lines.set(key, entry)
    line.count += entry.count
    line.cost += entry.cost
    line.unknown += entry.unknown
    line.why ??= entry.why
  }
  for (const event of events) {
    const data = (event.data ?? {}) as Said
    if (data.type !== 'actor') continue
    if (Array.isArray(data.paid)) {
      for (const paid of data.paid) {
        const why = named(paid.why)
        add({
          tool: named(paid.tool),
          title: titled(named(paid.tool)),
          asked: named(paid.asked),
          count: count(paid.count),
          cost: count(paid.sum),
          unknown: count(paid.unknown),
          ...(why ? { why } : {}),
        })
      }
      continue
    }
    const noted = typeof data.text === 'object' && data.text !== null ? NOTED.exec(data.text.en ?? '') : null
    if (noted)
      add({
        tool: BEFORE,
        title: titled(BEFORE),
        asked: null,
        count: Number(noted[1]),
        cost: Number(noted[2]),
        unknown: Number(noted[3] ?? 0),
        ...(noted[4] ? { why: noted[4] } : {}),
      })
  }
  return [...lines.values()]
}

/** What working out the environment cost: the calls made before the first stage, which are no run of a stage. */
function environmentOf(events: TaskEvent[]): StageCost | undefined {
  const line: StageCost = { stage: PREPARE, title: ENVIRONMENT, model: null, runs: 0, cost: 0, again: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }
  /** What each session had cost when it last reported: a result names what its session has cost so far. */
  const spent = new Map<string, number>()
  for (const event of events) {
    if (event.stage !== PREPARE) continue
    const data = (event.data ?? {}) as Said
    if (data.type === 'assistant') line.model ??= data.message?.model ?? null
    if (data.type !== 'result' || data.total_cost_usd === undefined) continue
    const before = data.session_id ? (spent.get(data.session_id) ?? 0) : 0
    const cost = data.total_cost_usd >= before ? data.total_cost_usd - before : data.total_cost_usd
    if (data.session_id) spent.set(data.session_id, data.total_cost_usd)
    line.runs++
    line.cost += cost
    // A task that was started again works its environment out again.
    if (line.runs > 1) line.again += cost
    line.input += data.usage?.input_tokens ?? 0
    line.cacheRead += data.usage?.cache_read_input_tokens ?? 0
    line.cacheWrite += data.usage?.cache_creation_input_tokens ?? 0
    line.output += data.usage?.output_tokens ?? 0
  }
  return line.runs > 0 ? line : undefined
}

/** A task's cost taken apart. `events` is the task's whole record, oldest first. */
export function spentOf(task: Pick<Task, 'id' | 'status' | 'stage' | 'cost_usd'>, events: TaskEvent[]): Spent {
  const lines = new Map<string, StageCost>()
  const environment = environmentOf(events)
  if (environment) lines.set(PREPARE, environment)
  for (const run of measured(task.id, events)) {
    const line = lines.get(run.stage) ?? {
      stage: run.stage,
      title: run.title,
      model: null,
      runs: 0,
      cost: 0,
      again: 0,
      input: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
    }
    line.runs++
    line.cost += run.cost
    if (line.runs > 1) line.again += run.cost
    line.model = run.model ?? line.model
    line.input += run.input
    line.cacheRead += run.cacheRead
    line.cacheWrite += run.cacheWrite
    line.output += run.output
    lines.set(run.stage, line)
  }
  const stages = [...lines.values()]
  const tools = toolsOf(events)
  const rest = task.cost_usd - stages.reduce((sum, line) => sum + line.cost, 0) - tools.reduce((sum, line) => sum + line.cost, 0)
  // Under half a cent it is the rounding of many small figures.
  if (rest < 0.005) return { stages, tools, other: 0 }
  // What a call has cost is told as it goes, and counted into a stage only when the call ends: until then it is
  // the cost of the stage the task is at work in.
  const going = task.status === 'running' || task.status === 'preparing' ? lines.get(task.status === 'preparing' ? PREPARE : (task.stage ?? '')) : undefined
  if (!going) return { stages, tools, other: rest }
  going.cost += rest
  if (going.runs > 1) going.again += rest
  return { stages, tools, other: 0 }
}
