import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, resolve, sep } from 'node:path'
import type { Filled } from '../core/report.ts'
import type { Task } from '../core/task.ts'
import { workDir } from './job.ts'

/**
 * The pictures a stage lists in its report are files in the task's clone, which goes away with the task. The node
 * hands each one to the server, which keeps it with the task; the report then names the file as the server has it.
 */
const TYPES = new Set(['.png', '.jpg', '.jpeg', '.webp'])
const MOST_BYTES = 5 * 2 ** 20

/** Send the pictures of a report's `images` sections to the server, and note in each entry the name it is kept under. */
export async function sendShots(task: Task, stage: string, sections: Filled[]): Promise<Filled[]> {
  const server = process.env.ACTOR_SERVER?.replace(/\/+$/, '')
  const root = resolve(workDir(task))
  let count = 0
  for (const section of sections) {
    if (section.type !== 'images') continue
    for (const entry of section.value) {
      const file = resolve(root, entry.path)
      const type = extname(file).toLowerCase()
      // Only a picture, only from inside the clone, and not a large one.
      if (!server || !file.startsWith(root + sep) || !TYPES.has(type) || !existsSync(file) || statSync(file).size > MOST_BYTES) continue
      const name = `${stage}-${count++}${type}`
      const sent = await fetch(`${server}/agent/shots/${encodeURIComponent(task.id)}/${name}`, {
        method: 'PUT',
        headers: { authorization: `Bearer ${process.env.ACTOR_NODE_KEY ?? ''}` },
        body: readFileSync(file),
      }).catch(() => undefined)
      if (sent?.ok) entry.name = name
    }
  }
  return sections
}
