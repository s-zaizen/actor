import { localize, t } from "@/i18n"

import { stagesFor } from "@/lib/api"
import { CHECK } from "@/lib/types"
import type { FactoryConfig, Task, TaskEvent } from "@/lib/types"

export interface Step {
  id: string
  title: string
  /** For a stage actor runs itself, with no agent: how many times a failed check may send the work back. */
  retries?: number
}

/**
 * The task's path from environment to pull request: its stages between actor's own steps. A goal's own run has
 * one stage and ends at its review: it changes nothing, and nothing of it is published.
 */
export const stepsOf = (config: FactoryConfig, task: Pick<Task, "repo" | "role">): Step[] => [
  { id: "prepare", title: t("common.steps.prepare") },
  ...stagesFor(config, task).map(({ id, title, check }) => ({ id, title: localize(title), ...(check ? { retries: check.retries ?? CHECK.retries } : {}) })),
  { id: "review", title: t("common.steps.review") },
  ...(task.role ? [] : [{ id: "publish", title: t("common.steps.publish") }]),
]

/** Where the task stands on that path: -1 before it starts and once it is discarded, `steps.length` once it is done. */
export function positionOf(task: Task, steps: Step[]): number {
  const index = (id: string) => steps.findIndex(step => step.id === id)
  if (task.status === "done") return steps.length
  // Its path ended where it was discarded, which the task no longer says: no step is the current one.
  if (task.status === "discarded") return -1
  // Held after a stage, the task stands at that stage until the operator lets it go on.
  if (task.status === "review") return index(task.stage ?? "review")
  if (task.status === "publishing") return index("publish")
  if (task.status === "queued") return -1
  return Math.max(0, index(task.stage ?? "prepare"))
}

/** Events outside a stage (the hand-over to review, what the operator sent back) belong to the review. */
export const stepOfEvent = (event: TaskEvent): string => event.stage ?? "review"
