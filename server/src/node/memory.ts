import { containerEnv } from '../core/credentials.ts'
import { run } from '../core/exec.ts'
import type { Localized } from '../core/i18n.ts'
import type { Task } from '../core/task.ts'
import { containers } from './containers.ts'
import { getTask, limits, note, pool, report, underway, workDir } from './job.ts'

/**
 * What the task's containers hold: memory as measured, the kernel ending a
 * process for want of it, a full disk. And what they do: a command that sits
 * there while they use no CPU.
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

/** How long a command may sit there, with the task's containers doing next to nothing, before the operator is told (ms). */
export const STILL = 10 * 60_000

/**
 * The CPU the task's containers use together, in percent of one core, from which they count as at work. Services
 * that wait for a request use a little, and a command that works uses a core or more.
 */
const AT_WORK = 25

/** What `docker stats` said of the task's containers: the most memory one of them holds, in bytes, and the CPU they use together, in percent of one core. */
export interface Reading {
  memory: number
  cpu: number
}

/** The task's containers in what `docker stats` printed. Undefined when it names none of them; the CPU is not a number when one of them has no figure. */
export function reading(stats: string, task: Task): Reading | undefined {
  let found: Reading | undefined
  for (const line of stats.split('\n')) {
    const [name, usage = '', share = ''] = line.split('\t')
    if (!name.startsWith(`actor-${task.id.toLowerCase()}-`)) continue
    found ??= { memory: 0, cpu: 0 }
    found.memory = Math.max(found.memory, bytes(usage.split('/')[0]) ?? 0)
    found.cpu += Number.parseFloat(share)
  }
  return found
}

/** The commands that have sat there for `STILL` with the containers not at work since `worked`, and that the operator was not told of. */
export function still<Command extends { since: number; told?: boolean }>(commands: Iterable<Command>, worked: number, now: number): Command[] {
  return [...commands].filter(command => !command.told && now - Math.max(command.since, worked) >= STILL)
}

/** What a watch of the task's containers has seen: the most memory one of them held, in bytes, and when they were last at work. */
export interface Seen {
  most: number
  worked: number
}

/**
 * Take a reading in: report a new high of the memory, and tell the operator of a command that sits there while
 * the containers use next to no CPU. Such a command waits for something that may never come, and the agent waits
 * with it for as long as the command was given. It is not ended here: one that waits for a download, or for
 * another machine, looks the same.
 */
export function observe(task: Task, seen: Seen, found: Reading | undefined): void {
  if (found && found.memory > seen.most * 1.02) report({ type: 'usage', memory: (seen.most = found.memory) })
  // Without a figure nothing is known of the containers: taken as work, so that no command is called still on a guess.
  if (!found || !(found.cpu < AT_WORK)) seen.worked = Date.now()
  for (const command of still(underway.values(), seen.worked, Date.now())) {
    command.told = true
    const minutes = Math.round((Date.now() - command.since) / 60_000)
    // With a time limit the stage goes on by itself when that is reached; the operator may not want to wait for it.
    const limit = command.limit ? Math.round(command.limit / 60) : undefined
    note(task.id, getTask(task.id)?.stage ?? null, {
      ja: `コマンドが始まって ${minutes} 分たちますが、この ${STILL / 60_000} 分、環境のコンテナはほとんど CPU を使っていません。止まっているかもしれません${limit ? `（このコマンドの制限時間は ${limit} 分）` : ''}: ${command.text}`,
      en: `A command has been running for ${minutes} minutes, and the containers of the environment have used next to no CPU for the last ${STILL / 60_000}. It may be stuck${limit ? ` (its time limit is ${limit} minutes)` : ''}: ${command.text}`,
    })
  }
}

/** Watch the task's containers: how much memory they hold, and whether they are at work while a command runs. */
export function measure(task: Task): () => void {
  const seen = { most: 0, worked: Date.now() }
  const timer = setInterval(async () => {
    const stats = await run('docker', ['stats', '--no-stream', '--format', '{{.Name}}\t{{.MemUsage}}\t{{.CPUPerc}}'], { env: containerEnv() }).catch(
      () => undefined,
    )
    observe(task, seen, reading(stats?.stdout ?? '', task))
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
