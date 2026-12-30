import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { addEvent, eventsAfter, getTask, updateTask } from './db.ts'
import { forTask, loadFactory } from './definition.ts'
import { record } from './journal.ts'
import { stageRuns } from './runs.ts'
import { sendRun, tracing } from './traces.ts'
import { runsWith } from '../core/factory.ts'
import { each, inLanguage } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import type { Task } from '../core/task.ts'

/**
 * A task's record and its row as the server changes them, and what else hears of each change: the page, the
 * journal, and the trace viewer when there is one.
 */

/** Emits each task's events under the task id, every changed task under `task`, and what a task is doing right now under `progress`. */
export const bus = new EventEmitter()

bus.setMaxListeners(0)

/** The runs of stages already sent as traces, by task and the run's first event. */
const traced = new Set<string>()

/** When each task's stage began and what the task had cost by then, to say how long the stage took and what it cost. */
const stageBegan = new Map<
  string,
  { stage: string; at: number; cost: number; version: { instructions: string; model: string | null; effort: string | null } | null }
>()

/** Which instructions, model and effort a stage of a task runs with now: what a later comparison of runs is made by. */
function versionOf(task: Task | undefined, stage: string) {
  const factory = loadFactory()
  const own = task ? forTask(factory, task).stages.find(entry => entry.id === stage) : undefined
  // A stage actor runs itself has no instructions and no model: nothing a later comparison of runs could be made by.
  if (own?.check) return null
  const prompt = own?.prompt ?? ''
  return { instructions: createHash('sha256').update(prompt).digest('hex').slice(0, 10), ...runsWith(factory, own, task) }
}

/** Add an event to a task's record. actor's own notes about errors and about stages go to the journal as well. */
export function emit(taskId: string, stage: string | null, data: unknown): void {
  bus.emit(taskId, addEvent(taskId, stage, data))
  const said = data as { type?: string; level?: string; text?: Localized }
  if (said.type !== 'actor' || !said.text) return
  const task = getTask(taskId)
  const source = task?.node ?? 'server'
  const titled = (text: Localized): Localized => each(language => `${task?.title ?? taskId}: ${inLanguage(text, language)}`)
  if (said.level === 'error') record('error', source, 'error', titled(said.text), { task: taskId, data: { stage } })
  // A stage that has ended, well or not, goes to the trace viewer as it stands in the record.
  if (tracing && task && stage && (said.level === 'report' || said.level === 'error')) {
    const run = stageRuns(eventsAfter(taskId, 0)).findLast(candidate => candidate.stage === stage)
    if (run && !traced.has(`${taskId}:${run.seq}`)) {
      traced.add(`${taskId}:${run.seq}`)
      void sendRun(task, run)
    }
  }
  if (said.level === 'stage' && stage) stageBegan.set(taskId, { stage, at: Date.now(), cost: task?.cost_usd ?? 0, version: versionOf(task, stage) })
  if (said.level === 'report' && stage) {
    const began = stageBegan.get(taskId)
    const seconds = began?.stage === stage ? Math.round((Date.now() - began.at) / 1000) : null
    const cost = began?.stage === stage ? Math.max(0, (task?.cost_usd ?? 0) - began.cost) : null
    const title = inLanguage(said.text, 'ja'),
      titleEn = inLanguage(said.text, 'en')
    const took = seconds === null ? '' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
    record(
      'info',
      source,
      'stage',
      titled({
        ja: `${title}が終わりました${took ? `（${took}、$${cost!.toFixed(2)}）` : ''}`,
        en: `${titleEn} ended${took ? ` (${took}, $${cost!.toFixed(2)})` : ''}`,
      }),
      {
        task: taskId,
        data: { stage, title: said.text, seconds, cost, repo: task?.repo, version: began?.stage === stage ? began.version : null },
      },
    )
  }
}

/** A note of actor's own in a task's record. */
export function note(taskId: string, stage: string | null, text: Localized, level: 'info' | 'error' = 'info'): void {
  emit(taskId, stage, { type: 'actor', level, text })
}

const STATUS: Record<Task['status'], Localized> = {
  queued: { ja: '待機中', en: 'queued' },
  preparing: { ja: '環境の準備中', en: 'preparing its environment' },
  running: { ja: '実行中', en: 'running' },
  review: { ja: '確認待ち', en: 'waiting for review' },
  publishing: { ja: 'PR 作成中', en: 'opening its pull request' },
  done: { ja: 'PR を作成', en: 'pull request opened' },
  failed: { ja: '失敗', en: 'failed' },
  discarded: { ja: '破棄', en: 'discarded' },
}

const ENDED: Localized = { ja: 'PR なしで終了', en: 'ended without a pull request' }

/** Change a task's row; a change of its status goes to the journal. */
export function set(taskId: string, patch: Parameters<typeof updateTask>[1]): Task {
  const before = patch.status ? getTask(taskId)?.status : undefined
  const task = updateTask(taskId, patch)
  bus.emit('task', task)
  if (patch.status && patch.status !== before) {
    record(
      task.status === 'failed' ? 'error' : 'info',
      task.node ?? 'server',
      'status',
      // Done without a pull request: a goal's own run, or a task of a goal that changed no file.
      each(language => `${task.title}: ${inLanguage(task.status === 'done' && !task.pr_url ? ENDED : STATUS[task.status], language)}`),
      {
        task: taskId,
        data: { from: before ?? null, to: task.status, stage: task.stage, repo: task.repo, cost: task.cost_usd },
      },
    )
  }
  return task
}
