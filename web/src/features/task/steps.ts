import { localize, t } from "@/i18n"

import { stagesOf } from "@/lib/api"
import type { FactoryConfig, Task, TaskEvent } from "@/lib/types"

export interface Step {
  id: string
  title: string
}

/** The task's path from environment to pull request: its repository's stages between actor's own steps. */
export const stepsOf = (config: FactoryConfig, repository: string): Step[] => [
  { id: "prepare", title: t("common.steps.prepare") },
  ...stagesOf(config, repository).map(({ id, title }) => ({ id, title: localize(title) })),
  { id: "review", title: t("common.steps.review") },
  { id: "publish", title: t("common.steps.publish") },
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
