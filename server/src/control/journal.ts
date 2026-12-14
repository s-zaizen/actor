import { addLog } from './db.ts'
import type { LogEntry } from './db.ts'
import type { Localized } from '../core/i18n.ts'

/**
 * The factory's journal: one line for each thing that happened, whichever task it belongs to and also when it
 * belongs to none (the server started, a node went away). A task's own record has what Claude Code did; the
 * journal has what actor did with tasks and nodes, in one place and in order.
 */
export function record(level: LogEntry['level'], source: string, kind: string, text: Localized, more: { task?: string; data?: unknown } = {}): void {
  try {
    addLog({ level, source, task_id: more.task ?? null, kind, text, data: more.data })
  } catch {
    // The journal is told about work; it never stops it.
  }
}
