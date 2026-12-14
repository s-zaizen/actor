import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** Where this installation is, where it keeps what it knows, and where the page is served. */
export const ROOT = resolve(process.env.ACTOR_ROOT ?? join(import.meta.dirname, '../../..'))

export const DATA = resolve(process.env.ACTOR_DATA ?? join(ROOT, 'data'))

export const HOST = process.env.ACTOR_HOST ?? '127.0.0.1'

export const PORT = Number(process.env.ACTOR_PORT ?? 12000)

/** Write a file whole or not at all: a server stopped halfway leaves the old one, never half of the new. */
export function save(file: string, content: string | Uint8Array, mode?: number): void {
  mkdirSync(dirname(file), { recursive: true })
  const draft = `${file}.${process.pid}.tmp`
  writeFileSync(draft, content, { mode })
  renameSync(draft, file)
}
