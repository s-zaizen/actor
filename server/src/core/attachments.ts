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

/** The operator's words as the agent is told them: with where the files that came with them are, when some did. */
export function withAttachments(text: string, attachments: Attachment[] = []): string {
  if (!attachments.length) return text
  const files = [
    `The operator attached these files to this message. They are in \`${ATTACHMENTS}/\` in the repository's folder. Git ignores that folder, so a file the change needs has to be copied to its place in the repository.`,
    ...attachments.map(attachment => `- ${ATTACHMENTS}/${attachment.path} (${attachment.size} bytes)`),
  ].join('\n')
  return [text, files].filter(Boolean).join('\n\n')
}
