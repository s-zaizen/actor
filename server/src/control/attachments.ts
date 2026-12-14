import { cpSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { attachmentsOf } from '../core/attachments.ts'
import type { Attachment } from '../core/attachments.ts'
import { DATA } from '../core/paths.ts'
import type { Task } from '../core/task.ts'

export const MAX_BYTES = 200 * 2 ** 20

export const MAX_FILES = 200

const folder = (taskId: string) => join(DATA, 'attachments', taskId)

/** A path as a browser gives it, made safe to write under a folder; undefined when nothing usable is left. */
export function cleanPath(input: string): string | undefined {
  const parts = input
    .replaceAll('\\', '/')
    .split('/')
    // Control characters and names that mean something to a file system are dropped, not escaped.
    .map(part => part.replace(/[\u0000-\u001f\u007f]/g, '').trim())
    .filter(part => part && part !== '.' && part !== '..')
  return parts.length ? parts.join('/').slice(0, 400) : undefined
}

export function saveAttachment(taskId: string, path: string, bytes: Uint8Array): Attachment {
  const file = join(folder(taskId), path)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, bytes)
  return { path, size: bytes.byteLength }
}

/** The file of one of a task's attachments, if the task has it. */
export function attachmentFile(task: Task, path: string): string | undefined {
  if (!attachmentsOf(task).some(attachment => attachment.path === path)) return undefined
  const file = join(folder(task.id), path)
  return existsSync(file) && statSync(file).isFile() ? file : undefined
}

/** Give another task the same files. False, and nothing copied, when they are no longer all here: they go when their task is done or discarded. */
export function copyAttachments(from: Task, toId: string): boolean {
  if (!attachmentsOf(from).every(attachment => attachmentFile(from, attachment.path))) return false
  cpSync(folder(from.id), folder(toId), { recursive: true })
  return true
}

export function removeAttachments(taskId: string): void {
  rmSync(folder(taskId), { recursive: true, force: true })
}
