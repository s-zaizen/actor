import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Task } from '../core/task.ts'
import { emit, getTask, set, workDir } from './job.ts'

/**
 * What a tool spent while a stage ran. A tool that pays for something writes a line for each payment to
 * `.actor/spend.jsonl` in the task's clone (git there ignores `.actor/`): what it paid for, and the amount in
 * dollars where it knows it. After a stage the node counts the lines that are new into the task's cost, which is
 * how a goal's limit comes to hold for them too, and says so in the record. The file is the task's own to write:
 * what it says is taken as a tool's account of itself, as the agent's own figure is.
 */

/** No one payment is taken for more than this many dollars. */
const MOST = 50

interface Payment {
  what?: string
  /** What the tool asked to have it made: a model, or an endpoint of the service it pays. */
  model?: string
  usd?: number | null
  /** Why the tool could not say the amount, in its own words. */
  unpriced?: string
}

/** The payments of one tool for one thing it asked: how many, what they come to, and how many of them name no amount. */
export interface Paid {
  tool: string | null
  asked: string | null
  count: number
  sum: number
  unknown: number
  why?: string
}

/**
 * The payments written in a clone since this was last asked: how many, what they come to, and how many of them
 * name no amount. It remembers in the clone how far it has read, so each payment is counted once.
 */
export function newSpend(clone: string): { count: number; sum: number; unknown: number; why?: string; lines: Paid[] } | undefined {
  const file = join(clone, '.actor', 'spend.jsonl')
  if (!existsSync(file)) return undefined
  const counted = join(clone, '.actor', 'spend.counted')
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const before = existsSync(counted) ? Number(readFileSync(counted, 'utf8')) || 0 : 0
  if (lines.length <= before) return undefined
  writeFileSync(counted, String(lines.length))
  const fresh = lines.slice(before).flatMap(line => {
    try {
      return [JSON.parse(line) as Payment]
    } catch {
      return []
    }
  })
  const priced = (entry: Payment): entry is Payment & { usd: number } => typeof entry.usd === 'number' && entry.usd >= 0
  const known = fresh.filter(priced)
  const why = fresh.find(entry => !priced(entry) && typeof entry.unpriced === 'string')?.unpriced
  // The same payments by the tool that made them and what it asked, for whoever takes the task's cost apart.
  const byTool = new Map<string, Paid>()
  for (const entry of fresh) {
    const tool = typeof entry.what === 'string' && entry.what ? entry.what.slice(0, 80) : null
    const asked = typeof entry.model === 'string' && entry.model ? entry.model.slice(0, 120) : null
    const line = byTool.get(`${tool} ${asked}`) ?? { tool, asked, count: 0, sum: 0, unknown: 0 }
    line.count++
    if (priced(entry)) line.sum += Math.min(entry.usd, MOST)
    else {
      line.unknown++
      if (typeof entry.unpriced === 'string') line.why ??= entry.unpriced.slice(0, 200)
    }
    byTool.set(`${tool} ${asked}`, line)
  }
  return {
    count: fresh.length,
    sum: known.reduce((all, entry) => all + Math.min(entry.usd, MOST), 0),
    unknown: fresh.length - known.length,
    ...(why ? { why: why.slice(0, 200) } : {}),
    lines: [...byTool.values()],
  }
}

/** Count what the task's tools have paid since this was last asked, and say it. Never fails a stage. */
export function takeSpend(task: Task, stage: string): void {
  try {
    const spent = newSpend(workDir(task))
    if (!spent) return
    if (spent.sum > 0) set(task.id, { cost_usd: getTask(task.id)!.cost_usd + spent.sum })
    // The note says it in words; `paid` says the same by tool, for the page that takes a cost apart.
    emit(task.id, stage, {
      type: 'actor',
      level: 'info',
      text: {
        ja: `道具が支払った費用: ${spent.count} 件、$${spent.sum.toFixed(4)}${spent.unknown ? `（うち ${spent.unknown} 件は金額が分かりません${spent.why ? `: ${spent.why}` : ''}）` : ''}。タスクの費用に入れました。`,
        en: `What the tools paid: ${spent.count} payment${spent.count === 1 ? '' : 's'}, $${spent.sum.toFixed(4)}${spent.unknown ? ` (${spent.unknown} of unknown amount${spent.why ? `: ${spent.why}` : ''})` : ''}. Counted into the task's cost.`,
      },
      paid: spent.lines,
    })
  } catch {
    // A file that cannot be read costs the count, not the stage.
  }
}
