import { listTasks } from './db.ts'
import { isThere, launch, readNodes } from './nodes.ts'
import type { Handle, NodeDef } from './nodes.ts'
import { Problem, inLanguage, mapped, said } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import type { NodeStatus, Resources } from '../core/protocol.ts'
import type { Task } from '../core/task.ts'

/**
 * Which node a task goes to: what each node has, as it says itself, and what the tasks at work there have
 * been given.
 */

/** A task at work: the node it is on, what it was given there, and the most memory (GiB) one of its containers has held in this run. */
export interface Run {
  node: string
  resources: Resources
  handle: Handle
  peak?: number
}

/** The tasks at work. The scheduler keeps it. */
export const running = new Map<string, Run>()

/**
 * What a task that is not at work holds on its node all the same: its application runs there for the operator to
 * try (`preview.ts`), in the place a run of the task would take.
 */
export const holding = new Map<string, Pick<Run, 'node' | 'resources'>>()

export type Answer = NodeStatus | { error: Localized }

const statuses = new Map<string, { at: number; value: Promise<Answer>; last?: Answer }>()

/**
 * What a node is and has, asked of the node itself. An answer older than
 * twenty seconds is asked again, but still given meanwhile: a task does not wait for
 * what rarely changes. `fresh` waits for the new answer.
 */
export function nodeStatus(node: Omit<NodeDef, 'key'>, fresh = false): Promise<Answer> {
  const key = node.name
  const cached = statuses.get(key)
  if (!fresh && cached && Date.now() - cached.at < 20_000) return cached.value
  const value = launch(node, { op: 'status' }).done.then(
    status => status as NodeStatus,
    error => ({ error: said(error) }),
  )
  const entry: { at: number; value: Promise<Answer>; last?: Answer } = { at: Date.now(), value, last: cached?.last }
  statuses.set(key, entry)
  void value.then(answer => (entry.last = answer))
  return !fresh && cached?.last ? Promise.resolve(cached.last) : value
}

/** Ask every node again before the next placement: the nodes, or what they may use, have changed. */
export const forgetStatuses = () => statuses.clear()

const sizes = new Map<string, { at: number; value: Record<string, number> }>()

/** How large a node's caches are, as last measured. Measuring takes a while, so it goes on behind the answer. */
export function cacheSizes(node: Omit<NodeDef, 'key'>, fresh: boolean): Record<string, number> {
  const known = sizes.get(node.name)
  if (fresh || !known || Date.now() - known.at > 300_000) {
    // Marked as asked right away, so the page's next question does not start a second measurement.
    sizes.set(node.name, { at: Date.now(), value: known?.value ?? {} })
    launch(node, { op: 'cache-sizes' }).done.then(
      value => sizes.set(node.name, { at: Date.now(), value: value as Record<string, number> }),
      () => {},
    )
  }
  return known?.value ?? {}
}

/** Measure a node's caches again at the next question: one of them is gone. */
export const forgetSizes = (node: string) => sizes.delete(node)

export const GIB = 2 ** 30

/** The share of a node's memory that tasks may use when nobody said otherwise, in whole GiB. */
const share = (status: NodeStatus) => Math.floor((status.memory / GIB) * 0.8)

/** What tasks may use on a node in all. A pool holds them to its size, whatever was entered on the page. */
export const capacity = (node: Omit<NodeDef, 'key'>, status: NodeStatus): Resources => {
  const pool = status.pool ? Math.floor(status.pool.memory / GIB) : undefined
  return {
    cpus: node.cpus ?? status.cpus,
    memory: Math.min(node.memory ?? pool ?? share(status), pool ?? Infinity),
  }
}

/** Memory a node keeps free of tasks, in GiB: other things run there, and what a task will hold is an estimate. */
const HEADROOM = 4

/**
 * How much memory has to be free on a node right now for a task to start there: what the task was given and the
 * headroom beside it. A node too small ever to have that much free would wait for ever, so no more is asked than
 * the share of its memory that tasks may use there.
 */
const neededFree = (memory: number, status: NodeStatus) => Math.min(memory + HEADROOM, share(status))

/** Free disk below which a node takes no new task: the smaller of 100 GiB and a tenth of the disk. */
const diskReserve = (total: number) => Math.min(100 * GIB, total / 10)

/** What the tasks at work on a node have been given there, and the ones a preview keeps up. */
export function used(node: string): Resources {
  const total = { cpus: 0, memory: 0 }
  for (const job of [...running.values(), ...holding.values()]) {
    if (job.node !== node) continue
    total.cpus += job.resources.cpus
    total.memory += job.resources.memory
  }
  return total
}

/** Where a task goes: the node, what it is counted as there, and the node's pool where it has one. */
export interface Placement {
  node: NodeDef
  resources: Resources
  pool?: string
  ceiling?: number
}

/** The node that holds a task's checkout and containers. */
export function nodeOf(task: Pick<Task, 'node'>): NodeDef {
  const node = readNodes().find(candidate => candidate.name === task.node)
  if (!node) {
    throw new Problem({
      ja: `ノード ${task.node ?? '（なし）'} は参加していません。このタスクのクローンとコンテナはそのノードにあります。`,
      en: `The node ${task.node ?? '(none)'} has not joined. This task's clone and containers are on that node.`,
    })
  }
  return node
}

/**
 * Find a node with room for a task. A task that has a checkout stays on its
 * node; a new one goes where its repository's caches already are, else where
 * the most memory is free. Returns why it has to wait when no node has room.
 */
export async function place(task: Task, request: Resources): Promise<Placement | { wait: Localized }> {
  const nodes = task.node ? [nodeOf(task)] : readNodes()
  const before = listTasks().find(other => other.repo === task.repo && other.node && other.id !== task.id)?.node
  const fits: (Placement & { free: number })[] = []
  const reasons: Localized[] = []
  if (nodes.length === 0)
    return {
      wait: {
        ja: 'ノードがありません。工場設定の「実行場所」でノードを足してください。',
        en: 'There are no nodes. Add one under "Where tasks run" in the factory\'s settings.',
      },
    }
  for (const node of nodes) {
    if (!isThere(node.name)) {
      reasons.push({ ja: `${node.name}: 応答していません`, en: `${node.name}: not responding` })
      continue
    }
    const status = await nodeStatus(node)
    if ('error' in status) {
      reasons.push(mapped(status.error, text => `${node.name}: ${text.split('\n')[0]}`))
      continue
    }
    // A task clones from GitHub and calls Claude; a node that cannot get out cannot run one.
    if (!status.online) {
      reasons.push({ ja: `${node.name}: 外のネットワーク（GitHub）に出られません`, en: `${node.name}: cannot reach the outside network (GitHub)` })
      continue
    }
    const all = capacity(node, status)
    const taken = used(node.name)
    // A task that asks for more than the node has gets the node to itself.
    const resources = { cpus: Math.min(request.cpus, all.cpus), memory: Math.min(request.memory, all.memory) }
    // What the running tasks were expected to hold is one thing; what the node has left right now is another.
    const available = status.available === null ? undefined : Math.floor(status.available / GIB)
    // A pool's tasks share the node's cores, so there the CPUs asked for are not added up: what counts is how busy the node is.
    const busy = status.pool && status.load !== null && status.load >= all.cpus
    if (status.pool && request.memory > all.memory) {
      // Alone on a node without a pool, a task that asks for more than the node has is held to what the node has. A pool
      // is shared with what the operator keeps beside it, so a task it cannot hold does not go there at all.
      reasons.push({
        ja: `${node.name}: タスク全体の枠は ${all.memory} GiB で、このタスクの見積もり（${request.memory} GiB）が入りません`,
        en: `${node.name}: its pool is ${all.memory} GiB, less than this task is expected to hold (${request.memory} GiB)`,
      })
    } else if (
      status.pool ? taken.memory + resources.memory > all.memory : taken.cpus + resources.cpus > all.cpus || taken.memory + resources.memory > all.memory
    ) {
      reasons.push(
        status.pool
          ? { ja: `${node.name}: ${all.memory} GiB 中 ${taken.memory} GiB を使用中`, en: `${node.name}: ${taken.memory} of ${all.memory} GiB in use` }
          : {
              ja: `${node.name}: ${all.cpus} CPU 中 ${taken.cpus}、${all.memory} GiB 中 ${taken.memory} GiB を使用中`,
              en: `${node.name}: ${taken.cpus} of ${all.cpus} CPUs and ${taken.memory} of ${all.memory} GiB in use`,
            },
      )
    } else if (busy) {
      const load = Math.round(status.load! * 10) / 10
      reasons.push({ ja: `${node.name}: ${all.cpus} CPU に対して負荷が ${load} です`, en: `${node.name}: the load is ${load} on ${all.cpus} CPUs` })
    } else if (available !== undefined && available < neededFree(resources.memory, status)) {
      reasons.push({ ja: `${node.name}: いま空いているメモリは ${available} GiB です`, en: `${node.name}: ${available} GiB of memory is free right now` })
    } else if (!task.node && status.disk && status.disk.free < diskReserve(status.disk.total)) {
      const free = Math.floor(status.disk.free / GIB)
      reasons.push({
        ja: `${node.name}: ディスクの空きが ${free} GiB です。キャッシュや保存した環境を消すと空きます`,
        en: `${node.name}: ${free} GiB of disk is free. Removing caches or saved environments makes room`,
      })
    } else {
      // In a pool a task may grow past what it was expected to hold, up to half the pool.
      const shared = status.pool ? { pool: status.pool.parent, ceiling: Math.max(resources.memory, Math.floor(all.memory / 2)) } : {}
      fits.push({ node, resources, ...shared, free: all.memory - taken.memory })
    }
  }
  const chosen = fits.find(fit => fit.node.name === before) ?? fits.sort((a, b) => b.free - a.free)[0]
  if (chosen) return chosen
  const why = (language: 'ja' | 'en') => reasons.map(reason => inLanguage(reason, language)).join('\n')
  return {
    wait: {
      ja: `ノードの空きを待っています（必要: ${request.cpus} CPU、${request.memory} GiB）\n${why('ja')}`,
      en: `Waiting for room on a node (needed: ${request.cpus} CPUs, ${request.memory} GiB)\n${why('en')}`,
    },
  }
}
