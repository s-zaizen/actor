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

/**
 * Keep files the operator sends a task after its request, beside the ones it has. A path the task has already
 * gets a number before its extension, so that what a stage may have read stays as it was. Answers the ones kept.
 */
export async function addAttachments(task: Task, files: File[], paths: string[]): Promise<Attachment[]> {
  const taken = new Set(attachmentsOf(task).map(attachment => attachment.path))
  const added: Attachment[] = []
  for (const [index, file] of files.entries()) {
    const wanted = cleanPath(paths[index] ?? file.name)
    if (!wanted) continue
    let path = wanted
    for (let count = 2; taken.has(path); count++) path = wanted.replace(/(\.[^./]*)?$/, `-${count}$1`)
    taken.add(path)
    added.push(saveAttachment(task.id, path, new Uint8Array(await file.arrayBuffer())))
  }
  return added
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
