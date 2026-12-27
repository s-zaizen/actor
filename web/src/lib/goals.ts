import { isActive, needsAttention } from "@/lib/status"
import type { Localized } from "@/i18n"
import type { Goal, GoalDetail, Spent, Task, ToolCost } from "@/lib/types"

/** A line of the recent tasks: a task that stands alone, or a goal with its tasks under it. */
export type Recent = { task: Task } | { goal: Goal; parts: Task[] }

/**
 * The recent tasks as the side panel lists them, newest first. The tasks of a goal stand together under the goal,
 * where the newest of them would stand alone; a task whose goal is not known (yet) stands alone.
 */
export function recentOf(tasks: Task[], goals: Goal[]): Recent[] {
  const known = new Map(goals.map(goal => [goal.id, goal]))
  const lines: Recent[] = []
  const placed = new Set<string>()
  for (const task of tasks) {
    const goal = task.goal ? known.get(task.goal) : undefined
    if (!goal) lines.push({ task })
    else if (!placed.has(goal.id)) {
      placed.add(goal.id)
      lines.push({ goal, parts: tasks.filter(other => other.goal === goal.id) })
    }
  }
  return lines
}

/** The task of a goal to look at first: one that waits for the operator, else one at work, else the newest. */
export const leadOf = (parts: Task[]): Task => parts.find(needsAttention) ?? parts.find(task => isActive(task.status)) ?? parts[0]

/**
 * Whether the factory itself carries a goal through: it has a run of its own. One without is a group of tasks,
 * each started by hand. The goal says so itself; its tasks do where it does not, as long as the run is among them
 * (a discarded one is not in the list of tasks).
 */
export const runsItself = (parts: Task[], goal?: Goal): boolean => goal?.carried ?? parts.some(task => task.role === "factory")

/**
 * The goals that are still being worked on, each with its tasks: one the factory carries through until it has come
 * to its end, stopped ones among them, and one whose only run was discarded too, which is stopped and can be let
 * go on; a group of tasks while one of them has not come to its end.
 */
export const workedOn = (tasks: Task[], goals: Goal[]): { goal: Goal; parts: Task[] }[] =>
  goals
    .map(goal => ({ goal, parts: tasks.filter(task => task.goal === goal.id) }))
    .filter(({ goal, parts }) => (runsItself(parts, goal) ? goal.status !== "done" : parts.some(task => task.status !== "done")))

/**
 * Whether a task waits on the operator. One that stands alone, or in a group started by hand, does when it waits
 * for its review or has failed. One of a goal the factory carries through is then the factory's own to take up (it
 * approves, merges in turn, runs again), and waits for nobody: unless the factory has left it to the operator, or
 * it is the goal's own run and the goal waits for the operator, or the goal has ended and nothing of it moves.
 */
export function waitsOnOperator(goals: Goal[]): (task: Pick<Task, "id" | "status" | "goal" | "role">) => boolean {
  const byId = new Map(goals.map(goal => [goal.id, goal]))
  return task => {
    if (!needsAttention(task)) return false
    const goal = task.goal ? byId.get(task.goal) : undefined
    if (!goal?.carried || goal.status === "done") return true
    return task.role === "factory" ? goal.status === "waiting" : (goal.handed ?? []).includes(task.id)
  }
}

/** A condition as a goal's run wrote it, `<what has to hold> | check: <how it is checked>`, in its two halves. */
export function conditionParts(text: string): { text: string; check?: string } {
  const [what, ...how] = text.split(/\s*[|｜]\s*check\s*[:：]\s*/i)
  return { text: what.trim(), check: how.join(" | ").trim() || undefined }
}

/**
 * A goal's figures, over all of its runs and tasks: how many conditions hold, which round it is in, what became
 * of the tasks it asked for, what all of it cost (and its own runs of that), and how long they were at work.
 * How the tasks stand is read from the list of tasks, which is the freshest; a task that list does not have
 * (a discarded one) stands as the goal's page was told.
 */
export function figuresOf(detail: GoalDetail, parts: Task[]) {
  const byId = new Map(parts.map(task => [task.id, task]))
  const stands = detail.parts.flatMap((part): Pick<Task, "status" | "role" | "pr_state">[] => {
    if (!part.task) return []
    const task = byId.get(part.task)
    return task ? [task] : part.status ? [{ status: part.status, role: part.own ? "factory" : null, pr_state: null }] : []
  })
  const tasks = stands.filter(task => !task.role && task.status !== "discarded")
  // Asked for and still to be started: one that never will be is no part of what is to come.
  const queued = detail.parts.filter(part => !part.task && !part.barred).length
  return {
    passed: detail.rounds.at(-1)?.passed ?? 0,
    conditions: detail.conditions.length,
    round: Math.max(1, detail.rounds.length, ...detail.parts.map(part => part.round)),
    done: tasks.filter(task => task.status === "done").length,
    total: tasks.length + queued,
    active: tasks.filter(task => isActive(task.status)).length,
    waiting: tasks.filter(needsAttention).length,
    queued,
    merged: tasks.filter(task => task.pr_state === "merged").length,
    spent: detail.cost.all,
    own: detail.cost.own,
    worked: detail.parts.reduce((sum, part) => sum + part.worked, 0),
  }
}

/**
 * A line of a cost taken apart: what it stands for, what it came to, and how much of that was run again. `label`
 * is the name the record has for it (a stage's title, a model's name, a tool's); null where the page has the
 * word, by `key`: `tools` (what the tools paid, in a list of stages), `other` (what nothing accounts for),
 * `model:` (answers that named no model), `round:0` (tasks made a part of the goal by hand). A stage's line is
 * `stage:<id>`.
 */
export interface CostLine {
  key: string
  label: Localized | null
  cost: number
  again: number
}

/** The tokens of some runs: sent fresh, read from the cache, written to it, and written by the model. */
export interface Tokens {
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
}

/** The tokens over the stages of one cost. */
export const tokensOf = (spent: Spent): Tokens =>
  spent.stages.reduce(
    (sum, line) => ({
      input: sum.input + line.input,
      cacheRead: sum.cacheRead + line.cacheRead,
      cacheWrite: sum.cacheWrite + line.cacheWrite,
      output: sum.output + line.output,
    }),
    { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
  )

/** What some tools paid, with the payments of one tool for one thing in one line. */
function toolsOf(lines: ToolCost[]): ToolCost[] {
  const merged = new Map<string, ToolCost>()
  for (const line of lines) {
    const held = merged.get(`${line.tool} ${line.asked}`)
    if (!held) merged.set(`${line.tool} ${line.asked}`, { ...line })
    else Object.assign(held, { count: held.count + line.count, cost: held.cost + line.cost, unknown: held.unknown + line.unknown, why: held.why ?? line.why })
  }
  return [...merged.values()]
}

/**
 * What a goal cost, taken apart three ways over all of its runs and tasks: by the stage the money went into (in
 * the order the stages were first gone through, then what the tools paid and what nothing accounts for), by the
 * round, and by the model that was asked (the dearest first, a tool standing beside the models). With it, the
 * tools' payments one by one, what was run again in all, and the tokens. Every way comes to the same sum.
 */
export function accountOf(detail: Pick<GoalDetail, "parts">) {
  const spents = detail.parts.flatMap(part => (part.spent ? [{ part, spent: part.spent }] : []))
  const total = detail.parts.reduce((sum, part) => sum + part.cost, 0)
  const add = (lines: Map<string, CostLine>, key: string, label: Localized | null, cost: number, again = 0) => {
    if (cost <= 0) return
    const line = lines.get(key) ?? { key, label, cost: 0, again: 0 }
    line.cost += cost
    line.again += again
    lines.set(key, line)
  }
  const stages = new Map<string, CostLine>()
  const models = new Map<string, CostLine>()
  const rounds = new Map<string, CostLine>()
  let paid = 0
  let other = 0
  for (const { part, spent } of spents) {
    const again = spent.stages.reduce((sum, line) => sum + line.again, 0)
    add(rounds, `round:${part.round}`, null, part.cost, again)
    for (const line of spent.stages) {
      // Under a name of its own kind: a stage may be called `tools` or `other`, which are lines of this list too.
      add(stages, `stage:${line.stage}`, line.title, line.cost, line.again)
      add(models, `model:${line.model ?? ""}`, line.model, line.cost, line.again)
    }
    for (const line of spent.tools) {
      paid += line.cost
      add(models, `tool:${line.tool ?? ""}`, line.title ?? line.tool, line.cost)
    }
    other += spent.other
  }
  // A part the page was told nothing of (a record that could not be read) is still a part of the sum.
  other += Math.max(0, total - spents.reduce((sum, { part }) => sum + part.cost, 0))
  add(stages, "tools", null, paid)
  add(stages, "other", null, other)
  add(models, "other", null, other)
  return {
    total,
    stages: [...stages.values()],
    rounds: [...rounds.values()].sort((one, another) => Number(one.key.slice(6)) - Number(another.key.slice(6))),
    models: [...models.values()].sort((one, another) => another.cost - one.cost),
    tools: toolsOf(spents.flatMap(({ spent }) => spent.tools)),
    again: spents.reduce((sum, { spent }) => sum + spent.stages.reduce((all, line) => all + line.again, 0), 0),
    tokens: spents.reduce<Tokens>(
      (sum, { spent }) => {
        const tokens = tokensOf(spent)
        return {
          input: sum.input + tokens.input,
          cacheRead: sum.cacheRead + tokens.cacheRead,
          cacheWrite: sum.cacheWrite + tokens.cacheWrite,
          output: sum.output + tokens.output,
        }
      },
      { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
    ),
  }
}

export type Account = ReturnType<typeof accountOf>
