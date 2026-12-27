import { isActive, needsAttention } from "@/lib/status"
import type { Goal, GoalDetail, Task } from "@/lib/types"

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

/** Whether the factory itself carries a goal through: it has a run of its own. One without is a group of tasks, each started by hand. */
export const runsItself = (parts: Task[]): boolean => parts.some(task => task.role === "factory")

/**
 * The goals that are still being worked on, each with its tasks: one the factory carries through until it has come
 * to its end, stopped ones among them; a group of tasks while one of them has not come to its end.
 */
export const workedOn = (tasks: Task[], goals: Goal[]): { goal: Goal; parts: Task[] }[] =>
  goals
    .map(goal => ({ goal, parts: tasks.filter(task => task.goal === goal.id) }))
    .filter(({ goal, parts }) => (runsItself(parts) ? goal.status !== "done" : parts.some(task => task.status !== "done")))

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
  const queued = detail.parts.filter(part => !part.task).length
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
