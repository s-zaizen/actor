import { ArrowRightIcon } from "lucide-react"

import { StatusIcon } from "@/components/status"
import { useFactory } from "@/hooks/use-factory"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { stagesOf } from "@/lib/api"
import type { Task } from "@/lib/types"
import { cost, timeAgo } from "@/lib/format"
import { STATUS_LABEL } from "@/lib/status"

/** What a task is doing right now, in a few words. */
export function useTaskLine(task: Task): string {
  const { config } = useFactory()
  const stage = localize(stagesOf(config, task.repo).find(candidate => candidate.id === task.stage)?.title)
  switch (task.status) {
    case "running":
      return stage ? t("task.row.running", { stage }) : STATUS_LABEL.running
    case "review":
      return stage ? t("task.row.stageReview", { stage }) : t("task.row.review")
    case "failed":
      return task.error == null ? t("task.row.failed") : localize(task.error).split("\n")[0]
    case "done":
      return !task.pr_url
        ? STATUS_LABEL.done
        : task.pr_state === "merged"
          ? t("task.row.merged")
          : task.pr_state === "closed"
            ? t("task.row.closed")
            : t("task.row.done")
    default:
      return STATUS_LABEL[task.status]
  }
}

/** One line of a task table; the rows share their borders. */
export function TaskRow({ task }: { task: Task }) {
  const line = useTaskLine(task)
  return (
    <a href={href({ page: "task", id: task.id })} className="group flex items-center gap-3.5 bg-background px-4 py-3 transition-colors hover:bg-muted/60">
      <StatusIcon status={task.status} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="w-fit max-w-full truncate text-sm font-medium" style={{ viewTransitionName: `task-${task.id}` }}>
          {task.title}
        </span>
        <span className="truncate text-xs text-muted-foreground">
          {task.repeats && <span className="mr-1.5 bg-highlight px-1 text-highlight-foreground">{t("task.row.repeat")}</span>}
          {line}
        </span>
      </span>
      <span className="hidden shrink-0 items-center gap-3 font-mono text-xs text-muted-foreground tabular-nums @xl/page:flex">
        <span className="border px-1.5 py-0.5">{task.repo}</span>
        {task.cost_usd > 0 && <span>{cost(task.cost_usd)}</span>}
        <span className="min-w-16 text-right font-sans whitespace-nowrap">{timeAgo(task.updated_at)}</span>
      </span>
      <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground/50 transition-[translate,color] group-hover:translate-x-0.5 group-hover:text-foreground" />
    </a>
  )
}
