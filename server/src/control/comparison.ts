import { eventsAfter, getTask, listLogs, repeatsOf, scoresOf } from './db.ts'
import type { ScoreRow } from './db.ts'
import { isArrival } from './flows.ts'
import { runsOf } from './metrics.ts'
import { scorerTitles } from './scorers.ts'
import type { Localized } from '../core/i18n.ts'
import type { Filled } from '../core/report.ts'
import type { Task } from '../core/task.ts'

/**
 * A comparison: a task and its repeats, side by side. A repeat is a task like any other that names the task
 * it repeats: the same request from the same commit, under another model or effort. The figures are read
 * from what each task left behind; nothing is kept for the comparison itself.
 */

/** One run of the request: the original task, or a repeat of it. */
export interface ComparedRun {
  id: string
  /** False for the original. */
  repeat: boolean
  status: Task['status']
  pr_url: Task['pr_url']
  pr_state: Task['pr_state']
  /** Whether it came before the operator with every stage done. A repeat is discarded afterwards whatever it was worth, so its status does not say. */
  reviewed: boolean
  /** What it ran with: its own where one was chosen for it, else what its last stage is on record as having run with. */
  model: string | null
  effort: string | null
  cost: number
  /** Seconds Claude Code was at work, its turns, and every token sent and written. */
  seconds: number
  turns: number
  tokens: number
  /** How the checks went in the last report of a stage that listed any; null when none did. */
  checks: { passed: number; failed: number; skipped: number } | null
  scores: { scorer: string; title: Localized; label: ScoreRow['label']; reason: Localized }[]
  created_at: string
}

type Note = { type?: string; level?: string; sections?: Filled[] }

function compared(task: Task, scores: ScoreRow[], titles: Record<string, Localized>): ComparedRun {
  const runs = runsOf(task.id)
  const checks = eventsAfter(task.id, 0)
    .filter(event => event.stage !== null && event.stage !== 'prepare' && event.stage !== 'publish')
    .map(event => event.data as Note)
    .filter(data => data.type === 'actor' && data.level === 'report')
    .map(data => (data.sections ?? []).flatMap(section => (section.type === 'checks' ? section.value : [])))
    .findLast(found => found.length > 0)
  // The journal has each change of the task's state and what each stage ran with, the newest first.
  const logs = listLogs({ task: task.id, limit: 1000 })
  const version = logs
    .filter(entry => entry.kind === 'stage')
    .map(entry => (entry.data as { version?: { model: string | null; effort: string | null } | null }).version)
    .find(Boolean)
  const count = (result: 'passed' | 'failed' | 'skipped') => checks!.filter(check => check.result === result).length
  const sum = (pick: (run: (typeof runs)[number]) => number) => runs.reduce((total, run) => total + pick(run), 0)
  return {
    id: task.id,
    repeat: Boolean(task.repeats),
    status: task.status,
    pr_url: task.pr_url,
    pr_state: task.pr_state,
    reviewed: task.status === 'done' || logs.some(isArrival),
    model: task.model ?? version?.model ?? runs.findLast(run => run.model)?.model ?? null,
    effort: task.effort ?? version?.effort ?? null,
    cost: task.cost_usd,
    seconds: sum(run => run.seconds),
    turns: sum(run => run.turns),
    tokens: sum(run => run.input + run.cacheRead + run.cacheWrite + run.output),
    checks: checks ? { passed: count('passed'), failed: count('failed'), skipped: count('skipped') } : null,
    scores: scores
      .filter(row => row.task_id === task.id)
      .map(row => ({ scorer: row.scorer, title: titles[row.scorer] ?? row.scorer, label: row.label, reason: JSON.parse(row.reason) as Localized })),
    created_at: task.created_at,
  }
}

/** The task a task's comparison is about: the one it repeats, or itself. */
export const originalOf = (task: Task): Task => (task.repeats ? (getTask(task.repeats) ?? task) : task)

/** The runs of a task's request: the original first, then its repeats, oldest first. Asked of a repeat, it answers for the original. */
export function comparison(task: Task): { original: string; repeatable: boolean; runs: ComparedRun[] } {
  const original = originalOf(task)
  const tasks = [original, ...repeatsOf(original.id)]
  const scores = scoresOf(tasks.map(entry => entry.id))
  const titles = scorerTitles()
  return { original: original.id, repeatable: Boolean(original.base_sha), runs: tasks.map(entry => compared(entry, scores, titles)) }
}
