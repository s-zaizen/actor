import { addSample, listTasks } from './db.ts'
import { record } from './journal.ts'
import { isThere, launch, readNodes, seenAt } from './nodes.ts'
import type { NodeDef } from './nodes.ts'
import { GIB, cacheSizes, capacity, forgetSizes, nodeStatus, running, used } from './placement.ts'
import type { Answer } from './placement.ts'
import { Problem } from '../core/i18n.ts'
import { log } from '../core/logger.ts'
import type { Localized } from '../core/i18n.ts'
import type { NodeStatus, Resources } from '../core/protocol.ts'

/**
 * The nodes as the operator sees them: what each has and what runs there, its caches and saved environments,
 * when one comes or goes, and what each held minute by minute.
 */

export interface NodeView extends Omit<NodeDef, 'key'> {
  /** Whether its agent is asking for work right now, and when it last did. */
  there: boolean
  seenAt: string | null
  status: NodeStatus | null
  error: Localized | null
  /** What tasks may use there in all, and what the tasks at work have been given. */
  capacity: Resources | null
  used: Resources
  /** The tasks at work there, and how many others keep a checkout and containers there. */
  tasks: { id: string; title: string }[]
  kept: number
}

/** Every node with what it has and what runs on it. */
export async function overview(fresh = false): Promise<NodeView[]> {
  const tasks = listTasks()
  return Promise.all(
    readNodes().map(async ({ key: _key, ...node }) => {
      const there = isThere(node.name)
      const seen = seenAt(node.name)
      const answer: Answer = there
        ? await nodeStatus(node, fresh)
        : {
            error: seen
              ? { ja: '応答していません。', en: 'Not responding.' }
              : { ja: 'このサーバーが起動してから、まだ接続がありません。', en: 'It has not connected since this server started.' },
          }
      const measured = 'error' in answer ? {} : cacheSizes(node, fresh)
      const status = 'error' in answer ? answer : { ...answer, caches: answer.caches.map(cache => ({ ...cache, size: measured[cache.volume] ?? null })) }
      const here = tasks.filter(task => task.node === node.name)
      return {
        ...node,
        there,
        seenAt: seen ? new Date(seen).toISOString() : null,
        status: 'error' in status ? null : status,
        error: 'error' in status ? status.error : null,
        capacity: 'error' in status ? null : capacity(node, status),
        used: used(node.name),
        tasks: here.filter(task => running.has(task.id)).map(task => ({ id: task.id, title: task.title })),
        kept: here.filter(task => !running.has(task.id) && !['done', 'discarded'].includes(task.status)).length,
      }
    }),
  )
}

/** Remove a cache from a node. The next task that wants it starts it empty. */
export async function removeCache(nodeName: string, volume: string): Promise<void> {
  const node = readNodes().find(candidate => candidate.name === nodeName)
  if (!node) throw new Problem({ ja: 'そのノードは設定にありません。', en: 'That node is not in the settings.' })
  await launch(node, { op: 'remove-cache', volume }).done
  forgetSizes(node.name)
  await nodeStatus(node, true)
}

/** Remove a repository's saved environment from a node. Its next task there creates the environment from the start. */
export async function removeSnapshot(nodeName: string, image: string): Promise<void> {
  const node = readNodes().find(candidate => candidate.name === nodeName)
  if (!node) throw new Problem({ ja: 'そのノードは設定にありません。', en: 'That node is not in the settings.' })
  await launch(node, { op: 'remove-snapshot', image }).done
  await nodeStatus(node, true)
}

/** Which nodes were there when last looked, to say when one comes or goes. */
const present = new Map<string, boolean>()

/** Tell the journal of each node that came or went since the last look. */
export function attendance(): void {
  for (const node of readNodes()) {
    const there = isThere(node.name)
    const was = present.get(node.name)
    present.set(node.name, there)
    // A node that is away when first looked at is no news; one that is there, or changes, is.
    if (was === undefined ? !there : was === there) continue
    record(
      there ? 'info' : 'warn',
      node.name,
      'node',
      there ? { ja: 'ノードがつながりました', en: 'The node connected' } : { ja: 'ノードが応答しなくなりました', en: 'The node stopped answering' },
    )
  }
}

/** What each node holds, once a minute, for the journal's charts. */
async function sample(): Promise<void> {
  for (const node of readNodes()) {
    if (!isThere(node.name)) continue
    const answer = await nodeStatus(node)
    if ('error' in answer) continue
    const taken = used(node.name)
    addSample({
      node: node.name,
      memory_total: answer.memory / GIB,
      memory_used: answer.available === null ? taken.memory : (answer.memory - answer.available) / GIB,
      memory_tasks: taken.memory,
      // The load is compared with all the node's CPUs, not with the share tasks may use.
      cpus_total: answer.cpus,
      cpus_tasks: taken.cpus,
      working: [...running.values()].filter(job => job.node === node.name).length,
      load: answer.load ?? null,
      disk_free: answer.disk ? answer.disk.free / GIB : null,
    })
  }
}

/** Look at the nodes every 15 seconds for the journal, and every minute for its charts. */
export function startFleet(): void {
  setInterval(attendance, 15_000).unref()
  setInterval(() => void sample().catch(error => log.warn('samples.failed', { error })), 60_000).unref()
}
