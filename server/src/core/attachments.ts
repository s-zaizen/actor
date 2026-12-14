import type { Task } from './task.ts'

/**
 * Files the operator hands a task with its request: a spreadsheet to import,
 * a screenshot of the bug. The server keeps them until the task is done or
 * discarded; the task's node fetches them into the clone, under `.actor/`,
 * which git there ignores.
 */
export interface Attachment {
  /** Where the file goes under the attachments folder; `/` between folders. */
  path: string
  size: number
}

/** Where a task's attachments are inside its clone, as the request names it to Claude Code. */
export const ATTACHMENTS = '.actor/attachments'

export const attachmentsOf = (task: Pick<Task, 'attachments'>): Attachment[] => (task.attachments ? (JSON.parse(task.attachments) as Attachment[]) : [])
