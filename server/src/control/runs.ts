import type { Localized } from '../core/i18n.ts'
import type { TaskEvent } from '../core/task.ts'

/**
 * A task's record cut into the runs of its stages, with what each run cost: what the traces, the figures and
 * the journal count by. Read from the record alone, so it comes out the same however often it is read.
 */

/** One model's part of a run as Claude Code reports it, subagents' calls included: the four kinds of tokens, and what they cost together. */
export interface ModelUsage {
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  cost: number
}

const KINDS = ['input', 'cacheRead', 'cacheWrite', 'output', 'cost'] as const

type Reported = { inputTokens?: number; outputTokens?: number; cacheReadInputTokens?: number; cacheCreationInputTokens?: number; costUSD?: number }

const usageOf = (reported: Reported): ModelUsage => ({
  input: reported.inputTokens ?? 0,
  cacheRead: reported.cacheReadInputTokens ?? 0,
  cacheWrite: reported.cacheCreationInputTokens ?? 0,
  output: reported.outputTokens ?? 0,
  cost: reported.costUSD ?? 0,
})

/** One run of a stage: the events from the note that starts it to the next such note. */
export interface StageRun {
  stage: string
  title: Localized
  /** The `seq` of the event that starts it; with the task's ID it names the trace. */
  seq: number
  events: TaskEvent[]
  /** What the run cost. Claude Code reports what a session has cost so far; this is the run's share of it. */
  cost?: number
  /** The run's tokens and cost by model. Reported per session like the cost, so this too is the run's share; absent in a record from before Claude Code said it. */
  models?: Record<string, ModelUsage>
}

/**
 * How long a task has been at work, in milliseconds: preparing its environment, in a stage's call, and publishing.
 * The waits are left out: for a node, for whoever reviews it, and after a failure. Counted as the task's own page
 * counts it (`workedTime` in the page's `record/items.ts`), so that a figure here and the one there agree.
 */
export function workedTime(events: TaskEvent[]): number {
  let total = 0
  let start: number | undefined
  let last = 0
  // Between the note that starts a stage and the call's result.
  let calling = false
  for (const event of events) {
    const at = Date.parse(event.at)
    const data = (event.data ?? {}) as { type?: string; level?: string }
    if (data.type === 'actor' && data.level === 'stage' && event.stage) calling = true
    if (calling || event.stage === 'prepare' || event.stage === 'publish') {
      start ??= at
      last = at
    } else if (start !== undefined) {
      total += last - start
      start = undefined
    }
    // A stage an agent runs ends with the call's result; one actor runs itself has no call, and ends with its report.
    if (data.type === 'result' || (data.type === 'actor' && data.level === 'report')) calling = false
    // A failure ends the work: what follows it, however much later, is another run.
    if (data.type === 'actor' && data.level === 'error' && start !== undefined) {
      calling = false
      total += last - start
      start = undefined
    }
  }
  if (start !== undefined) total += last - start
  return total
}

/** A task's record cut into the runs of its stages. What actor did outside a stage (the environment, the review) is no run. */
export function stageRuns(events: TaskEvent[]): StageRun[] {
  const runs: StageRun[] = []
  let current: StageRun | undefined
  /** What each Claude Code session had cost when it last reported. */
  const spent = new Map<string, number>()
  /** The same by model, with the tokens. */
  const used = new Map<string, Record<string, ModelUsage>>()
  for (const event of events) {
    const data = event.data as { type?: string; level?: string; text?: Localized }
    // A question to the task and its answer stand where the question was asked, and the answer comes when the model
    // has it: by then the task may be in a later stage, whose run they are no part of and do not end.
    if (data.type === 'actor' && (data.level === 'question' || data.level === 'answer')) continue
    if (data.type === 'actor' && data.level === 'stage' && event.stage) {
      current = { stage: event.stage, title: data.text ?? event.stage, seq: event.seq, events: [] }
      runs.push(current)
      continue
    }
    if (current && event.stage === current.stage) {
      current.events.push(event)
      const result = event.data as { type?: string; total_cost_usd?: number; session_id?: string; modelUsage?: Record<string, Reported> }
      if (result.type === 'result' && result.total_cost_usd !== undefined) {
        // A result that names no session (pi's) says what its own call cost, and nothing is taken off it.
        const before = result.session_id ? (spent.get(result.session_id) ?? 0) : 0
        // A session that was not continued starts its count again.
        current.cost = (current.cost ?? 0) + (result.total_cost_usd >= before ? result.total_cost_usd - before : result.total_cost_usd)
        if (result.session_id) spent.set(result.session_id, result.total_cost_usd)
      }
      if (result.type === 'result' && result.modelUsage) {
        const before = used.get(result.session_id ?? '') ?? {}
        const now: Record<string, ModelUsage> = {}
        for (const [model, reported] of Object.entries(result.modelUsage)) {
          now[model] = usageOf(reported)
          const earlier = before[model]
          const continued = earlier !== undefined && KINDS.every(kind => now[model][kind] >= earlier[kind])
          const held = ((current.models ??= {})[model] ??= { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: 0 })
          for (const kind of KINDS) held[kind] += continued ? now[model][kind] - earlier[kind] : now[model][kind]
        }
        used.set(result.session_id ?? '', now)
      }
    } else if (event.stage !== current?.stage) current = undefined
  }
  return runs
}
