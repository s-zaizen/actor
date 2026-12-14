import { containerEnv } from '../core/credentials.ts'
import { run } from '../core/exec.ts'
import type { Localized } from '../core/i18n.ts'
import type { Task } from '../core/task.ts'
import { containers } from './containers.ts'
import { limits, pool, report, workDir } from './job.ts'

/**
 * What the task's containers hold: memory as measured, the kernel ending a
 * process for want of it, a full disk.
 */

/**
 * How often the kernel has ended a process in the task's containers for want of memory, and how
 * often one of them was at its own limit. The first without the second is the node's pool running out.
 */
export async function memoryKills(task: Task): Promise<{ kills: number; own: number }> {
  const count = { kills: 0, own: 0 }
  for (const name of await containers(task)) {
    const events = await run('docker', ['exec', name, 'cat', '/sys/fs/cgroup/memory.events'], { env: containerEnv() })
    count.kills += Number(events.stdout.match(/^oom_kill (\d+)/m)?.[1] ?? 0)
    count.own += Number(events.stdout.match(/^oom (\d+)/m)?.[1] ?? 0)
  }
  return count
}

/** What to tell the operator when memory ended something since `before`; undefined when it did not. */
export async function memoryFailure(task: Task, before: { kills: number; own: number }): Promise<Localized | undefined> {
  if (!limits) return undefined
  const now = await memoryKills(task).catch(() => before)
  if (now.kills <= before.kills) return undefined
  if (!pool) {
    return {
      ja: `メモリの上限（${limits.memory} GiB）に達して、処理が止められました。工場の設定でこのリポジトリのメモリを増やしてから「もう一度実行」してください。`,
      en: `A process was ended at the memory limit (${limits.memory} GiB). Give this repository more memory in the factory's settings, then "Run again".`,
    }
  }
  return now.own > before.own
    ? {
        ja: `このタスクのコンテナ 1 つが ${pool.ceiling} GiB（1 タスクの上限）に達して、処理が止められました。工場の設定でこのリポジトリのメモリの見積もりを上げると上限も上がります。そのあと「もう一度実行」してください。`,
        en: `A process was ended when one container of this task reached ${pool.ceiling} GiB (the limit of one task). Raising this repository's memory estimate in the factory's settings raises the limit too. Then "Run again".`,
      }
    : {
        ja: 'このノードでタスク全体が使えるメモリ（共有枠）が尽きて、処理が止められました。ほかのタスクが終わってから「もう一度実行」してください。',
        en: 'A process was ended when the memory all tasks share on this node (the pool) ran out. "Run again" once other tasks have ended.',
      }
}

/** The most memory one of the task's containers has held, its limit, both in GiB, and how often the kernel ended a process there for want of memory. */
export async function memoryFacts(task: Task): Promise<{ peak: number | null; limit: number | null; kills: number }> {
  const facts = { peak: null as number | null, limit: null as number | null, kills: 0 }
  for (const name of await containers(task).catch(() => [] as string[])) {
    const read = await run(
      'docker',
      ['exec', name, 'sh', '-c', 'cat /sys/fs/cgroup/memory.peak; echo; cat /sys/fs/cgroup/memory.max; echo; cat /sys/fs/cgroup/memory.events'],
      { env: containerEnv() },
    )
    if (read.code !== 0) continue
    const [peak, limit] = read.stdout.split('\n').filter(Boolean)
    if (Number(peak) / 2 ** 30 > (facts.peak ?? 0)) facts.peak = Number(peak) / 2 ** 30
    if (Number(limit) > 0) facts.limit = Math.max(facts.limit ?? 0, Number(limit) / 2 ** 30)
    facts.kills += Number(read.stdout.match(/^oom_kill (\d+)/m)?.[1] ?? 0)
  }
  return facts
}

const UNITS: Record<string, number> = { B: 1, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 2 ** 10, MiB: 2 ** 20, GiB: 2 ** 30, TiB: 2 ** 40 }

/** Bytes from the way Docker prints a size: `1.5GiB`, `462MB`. */
export function bytes(text: string): number | null {
  const match = text.trim().match(/^(\d+(?:\.\d+)?)\s*([A-Za-z]+)$/)
  return match && UNITS[match[2]] ? Math.round(Number(match[1]) * UNITS[match[2]]) : null
}

/** Watch how much memory the task's containers hold, and report each new high of the largest one. */
export function measure(task: Task): () => void {
  let most = 0
  const timer = setInterval(async () => {
    const stats = await run('docker', ['stats', '--no-stream', '--format', '{{.Name}}\t{{.MemUsage}}'], { env: containerEnv() }).catch(() => undefined)
    for (const line of stats?.stdout.split('\n') ?? []) {
      const [name, usage = ''] = line.split('\t')
      if (!name.startsWith(`actor-${task.id.toLowerCase()}-`)) continue
      const held = bytes(usage.split('/')[0]) ?? 0
      if (held > most * 1.02) report({ type: 'usage', memory: (most = held) })
    }
  }, 20_000)
  return () => clearInterval(timer)
}

/** Whether Docker's disk, as the task's own container sees it, has less than 1 GiB left. */
export async function diskFull(task: Task): Promise<boolean> {
  const found = await run('docker', ['ps', '-q', '--filter', `label=devcontainer.local_folder=${workDir(task)}`], { env: containerEnv() })
  const id = found.stdout.trim().split('\n')[0]
  if (!id) return false
  const free = await run('docker', ['exec', id, 'df', '-Pk', '/'], { env: containerEnv() })
  const available = Number(free.stdout.trim().split('\n').at(-1)?.split(/\s+/)[3])
  return Number.isFinite(available) && available < 1024 * 1024
}
