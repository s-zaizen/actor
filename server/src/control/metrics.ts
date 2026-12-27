import { eventsAfter, listTasks } from './db.ts'
import { stageRuns } from './runs.ts'
import type { ModelUsage, StageRun } from './runs.ts'
import type { Localized } from '../core/i18n.ts'
import type { TaskEvent } from '../core/task.ts'

/**
 * What Claude Code did, in numbers: tokens, cost, turns and tool calls, per run of a stage and added up. All
 * of it is read from the record actor keeps of each task; nothing is measured anew.
 */

type Block = { type?: string; id?: string; name?: string; tool_use_id?: string; is_error?: boolean; thinking?: string; text?: string; content?: unknown }
type Usage = { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
type Data = {
  type?: string
  level?: string
  timestamp?: string
  parent_tool_use_id?: string | null
  message?: { id?: string; model?: string; content?: Block[] | string; usage?: Usage }
  num_turns?: number
  is_error?: boolean
  usage?: Usage
}

export interface RunMetrics {
  task: string
  stage: string
  title: Localized
  at: number
  seconds: number
  cost: number
  /**
   * Tokens sent that were not in the cache, read from it, written to it, and tokens the model wrote. Added up
   * over `models` where the run has them, which is every call Claude Code made; else the stage's own figures.
   */
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  turns: number
  answers: number
  failed: boolean
  model: string | null
  /** Per tool: its calls, the ones that failed, how long each took, and the characters of text its results gave the model to read. */
  tools: Record<string, { calls: number; errors: number; seconds: number[]; chars: number }>
  /** Tokens and cost by model, as Claude Code reports them. Empty for a run recorded before it did. */
  models: Record<string, ModelUsage>
  /**
   * What the model was sent (uncached, cache reads and cache writes together) when it gave its first answer on
   * the stage's own thread, its last, and its largest: how the conversation grew. Null where no answer said.
   */
  context: { start: number; end: number; peak: number } | null
  /** Tokens sent over all answers, as the answers say in the stream: on the stage's own thread, and in the subagents it started. */
  sent: { own: number; subagents: number }
}

/** The characters of text in a tool's result; an image in it counts as nothing. */
const charsOf = (content: unknown): number =>
  typeof content === 'string'
    ? content.length
    : Array.isArray(content)
      ? content.reduce((total: number, part) => total + (typeof part === 'string' ? part.length : ((part as Block).text?.length ?? 0)), 0)
      : 0

function measure(task: string, run: StageRun): RunMetrics {
  const time = (index: number) => Date.parse((run.events[index].data as Data).timestamp ?? run.events[index].at)
  const metrics: RunMetrics = {
    task,
    stage: run.stage,
    title: run.title,
    at: run.events.length ? time(0) : 0,
    seconds: 0,
    cost: run.cost ?? 0,
    input: 0,
    cacheRead: 0,
    cacheWrite: 0,
    output: 0,
    turns: 0,
    answers: 0,
    failed: false,
    model: null,
    tools: {},
    models: {},
    context: null,
    sent: { own: 0, subagents: 0 },
  }
  const answers = new Set<string>()
  const calls = new Map<string, { name: string; at: number }>()
  /** What each answer was sent, by the answer's ID: the stream repeats an answer once for each part of it. */
  const own = new Map<string, number>()
  const subagents = new Map<string, number>()
  run.events.forEach((event, index) => {
    const data = event.data as Data
    if (data.type === 'actor' && data.level === 'error') metrics.failed = true
    if (data.type === 'result') {
      metrics.input += data.usage?.input_tokens ?? 0
      metrics.cacheRead += data.usage?.cache_read_input_tokens ?? 0
      metrics.cacheWrite += data.usage?.cache_creation_input_tokens ?? 0
      metrics.output += data.usage?.output_tokens ?? 0
      metrics.turns += data.num_turns ?? 0
      if (data.is_error) metrics.failed = true
    }
    const content = Array.isArray(data.message?.content) ? data.message.content : []
    if (data.type === 'assistant') {
      if (data.message?.id) answers.add(data.message.id)
      metrics.model ??= data.message?.model ?? null
      const usage = data.message?.usage
      const sent = (usage?.input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0)
      // An answer Claude Code wrote itself (an error said in the model's place) was sent nothing.
      if (data.message?.id && sent > 0) (data.parent_tool_use_id ? subagents : own).set(data.message.id, sent)
      for (const block of content) {
        if (block.type !== 'tool_use' || !block.id) continue
        const name = block.name ?? 'tool'
        calls.set(block.id, { name, at: time(index) })
        ;(metrics.tools[name] ??= { calls: 0, errors: 0, seconds: [], chars: 0 }).calls++
      }
    }
    if (data.type === 'user') {
      for (const block of content) {
        const call = block.type === 'tool_result' && block.tool_use_id ? calls.get(block.tool_use_id) : undefined
        if (!call) continue
        metrics.tools[call.name].seconds.push(Math.max(0, (time(index) - call.at) / 1000))
        metrics.tools[call.name].chars += charsOf(block.content)
        if (block.is_error) metrics.tools[call.name].errors++
      }
    }
  })
  metrics.answers = answers.size
  for (const [model, usage] of Object.entries(run.models ?? {})) if (tokens(usage) > 0 || usage.cost > 0) metrics.models[model] = usage
  const reported = Object.values(metrics.models)
  if (reported.length)
    for (const kind of ['input', 'cacheRead', 'cacheWrite', 'output'] as const) metrics[kind] = reported.reduce((total, usage) => total + usage[kind], 0)
  const sizes = [...own.values()]
  if (sizes.length) metrics.context = { start: sizes[0], end: sizes[sizes.length - 1], peak: Math.max(...sizes) }
  metrics.sent = { own: sizes.reduce((total, size) => total + size, 0), subagents: [...subagents.values()].reduce((total, size) => total + size, 0) }
  metrics.seconds = run.events.length ? Math.max(0, (time(run.events.length - 1) - metrics.at) / 1000) : 0
  return metrics
}

/** The runs of the stages in a task's record, measured. `events` is the whole record, oldest first. */
export const measured = (task: string, events: TaskEvent[]): RunMetrics[] => stageRuns(events).map(run => measure(task, run))

/** Every run of a stage in one task, measured: what a comparison of the task's runs adds up. */
export const runsOf = (task: string): RunMetrics[] => measured(task, eventsAfter(task, 0))

/** The middle of some numbers; 0 for none. */
export const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0
}

const tokens = (run: Pick<RunMetrics, 'input' | 'cacheRead' | 'cacheWrite' | 'output'>) => run.input + run.cacheRead + run.cacheWrite + run.output

/** What a stage's runs read and held, added up: for the page, and for the look that proposes changes. */
export interface StageDetail {
  /** The context at the first and at the last answer (the median over the runs), and the largest any run reached; null where no run said. */
  context: { start: number; end: number; peak: number } | null
  /** The subagents' share of the tokens sent, 0 to 1; null where nothing was counted. */
  subagents: number | null
  /** The cost by model, and the characters of tool results by tool. */
  models: Record<string, number>
  results: Record<string, number>
}

function detailOf(group: RunMetrics[]): StageDetail {
  const contexts = group.flatMap(run => (run.context ? [run.context] : []))
  const own = group.reduce((total, run) => total + run.sent.own, 0)
  const subagents = group.reduce((total, run) => total + run.sent.subagents, 0)
  const models: Record<string, number> = {}
  const results: Record<string, number> = {}
  for (const run of group) {
    for (const [model, usage] of Object.entries(run.models)) models[model] = (models[model] ?? 0) + usage.cost
    for (const [name, tool] of Object.entries(run.tools)) if (tool.chars) results[name] = (results[name] ?? 0) + tool.chars
  }
  return {
    context: contexts.length
      ? {
          start: median(contexts.map(context => context.start)),
          end: median(contexts.map(context => context.end)),
          peak: Math.max(...contexts.map(context => context.peak)),
        }
      : null,
    subagents: own + subagents > 0 ? subagents / (own + subagents) : null,
    models,
    results,
  }
}

/** A stage's figures over a span, as `llmMetrics` gives them under `stages`. */
export type StageFigures = StageDetail & {
  id: string
  title: Localized
  repo: string
  runs: number
  cost: number
  tokens: number
  output: number
  turns: number
  seconds: number
  longest: number
  failed: number
}

let cached: { key: string; at: number; value: unknown } | undefined

/** The figures of the runs that began in a span of time, in slots of `slot` milliseconds. Reading every record takes a moment, so an answer is kept for half a minute. */
export function llmMetrics(span: number, slot: number): unknown {
  const key = `${span}/${slot}`
  if (cached && cached.key === key && Date.now() - cached.at < 30_000) return cached.value
  const since = Date.now() - span
  const all = listTasks()
  const runs = all
    // A task untouched since before the span has no run in it.
    .filter(task => Date.parse(task.updated_at) >= since)
    .flatMap(task => stageRuns(eventsAfter(task.id, 0)).map(run => measure(task.id, run)))
    .filter(run => run.at >= since)
  const titles = new Map(all.map(task => [task.id, task]))
  const sum = (pick: (run: RunMetrics) => number, from = runs) => from.reduce((total, run) => total + pick(run), 0)

  const slots = new Map<number, { at: string; cost: number; tokens: number; runs: number }>()
  for (let at = Math.floor(since / slot) * slot; at <= Date.now(); at += slot) slots.set(at, { at: new Date(at).toISOString(), cost: 0, tokens: 0, runs: 0 })
  for (const run of runs) {
    const held = slots.get(Math.floor(run.at / slot) * slot)
    if (!held) continue
    held.cost += run.cost
    held.tokens += tokens(run)
    held.runs++
  }

  const stages = new Map<string, RunMetrics[]>()
  for (const run of runs) {
    const group = `${titles.get(run.task)?.repo ?? ''}/${run.stage}`
    stages.set(group, [...(stages.get(group) ?? []), run])
  }
  const tools = new Map<string, { calls: number; errors: number; seconds: number[]; chars: number }>()
  const models = new Map<string, ModelUsage & { runs: number }>()
  for (const run of runs) {
    for (const [model, usage] of Object.entries(run.models)) {
      const held = models.get(model) ?? { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: 0, runs: 0 }
      models.set(model, {
        input: held.input + usage.input,
        cacheRead: held.cacheRead + usage.cacheRead,
        cacheWrite: held.cacheWrite + usage.cacheWrite,
        output: held.output + usage.output,
        cost: held.cost + usage.cost,
        runs: held.runs + 1,
      })
    }
    for (const [name, tool] of Object.entries(run.tools)) {
      const held = tools.get(name) ?? { calls: 0, errors: 0, seconds: [], chars: 0 }
      held.calls += tool.calls
      held.errors += tool.errors
      held.chars += tool.chars
      held.seconds.push(...tool.seconds)
      tools.set(name, held)
    }
  }
  const tasks = new Map<string, RunMetrics[]>()
  for (const run of runs) tasks.set(run.task, [...(tasks.get(run.task) ?? []), run])
  const calls = (from: RunMetrics[]) => from.reduce((total, run) => total + Object.values(run.tools).reduce((count, tool) => count + tool.calls, 0), 0)

  const value = {
    totals: {
      cost: sum(run => run.cost),
      input: sum(run => run.input),
      cacheRead: sum(run => run.cacheRead),
      cacheWrite: sum(run => run.cacheWrite),
      output: sum(run => run.output),
      turns: sum(run => run.turns),
      answers: sum(run => run.answers),
      toolCalls: calls(runs),
      toolErrors: [...tools.values()].reduce((total, tool) => total + tool.errors, 0),
      runs: runs.length,
      failedRuns: runs.filter(run => run.failed).length,
      tasks: tasks.size,
      seconds: sum(run => run.seconds),
    },
    series: [...slots.values()],
    stages: [...stages.values()].map((group): StageFigures => ({
      id: group[0].stage,
      title: group[0].title,
      repo: titles.get(group[0].task)?.repo ?? '',
      runs: group.length,
      cost: sum(run => run.cost, group),
      tokens: sum(tokens, group),
      output: sum(run => run.output, group),
      turns: median(group.map(run => run.turns)),
      seconds: median(group.map(run => run.seconds)),
      longest: Math.max(...group.map(run => run.seconds)),
      failed: group.filter(run => run.failed).length,
      ...detailOf(group),
    })),
    tools: [...tools.entries()]
      .map(([name, tool]) => ({
        name,
        calls: tool.calls,
        errors: tool.errors,
        results: tool.seconds.length,
        chars: tool.chars,
        seconds: tool.seconds.reduce((total, value) => total + value, 0),
        median: median(tool.seconds),
        longest: Math.max(0, ...tool.seconds),
      }))
      .sort((a, b) => b.calls - a.calls),
    models: [...new Set(runs.map(run => run.model).filter(Boolean))],
    byModel: [...models.entries()].map(([model, usage]) => ({ model, ...usage })).sort((a, b) => b.cost - a.cost),
    tasks: [...tasks.entries()]
      .map(([id, group]) => ({
        id,
        title: titles.get(id)?.title ?? id,
        repo: titles.get(id)?.repo ?? '',
        at: new Date(Math.min(...group.map(run => run.at))).toISOString(),
        runs: group.length,
        cost: sum(run => run.cost, group),
        tokens: sum(tokens, group),
        cacheRead: sum(run => run.cacheRead, group),
        output: sum(run => run.output, group),
        turns: sum(run => run.turns, group),
        toolCalls: calls(group),
        seconds: sum(run => run.seconds, group),
        failed: group.some(run => run.failed),
      }))
      .sort((a, b) => b.cost - a.cost),
  }
  cached = { key, at: Date.now(), value }
  return value
}
