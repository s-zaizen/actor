import { Fragment } from "react"
import { cn } from "cn"
import { ArrowRightIcon } from "lucide-react"

import { StatusIcon } from "@/components/status"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useTaskLine } from "@/features/tasks/task-row"
import { useFactory } from "@/hooks/use-factory"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import type { Status, Task } from "@/lib/types"
import { cost, timeAgo } from "@/lib/format"

/** What opening the card is for, by the task's state; only a task that waits on the operator is raised. */
const action = (status: Status): string =>
  status === "review"
    ? t("shell.board.action.review")
    : status === "failed" || status === "done"
      ? t("shell.board.action.record")
      : t("shell.board.action.session")

function Card({ task }: { task: Task }) {
  const line = useTaskLine(task)
  const raised = task.status === "review"
  return (
    <a
      href={href({ page: "task", id: task.id })}
      className={cn(
        "group flex shrink-0 flex-col gap-2.5 border bg-background p-3 transition-[border-color,scale] hover:border-foreground active:scale-[0.99]",
        task.status === "failed" && "border-destructive/50",
      )}
    >
      <span className="label flex items-center gap-1.5 normal-case">
        {task.id} · {task.repo}
        {task.repeats && <span className="bg-highlight px-1 font-sans tracking-normal text-highlight-foreground">{t("task.row.repeat")}</span>}
        <span className="ml-auto font-sans tracking-normal">{timeAgo(task.updated_at)}</span>
      </span>
      <span className="line-clamp-3 text-sm leading-snug font-medium text-balance">{task.title}</span>
      <span className="flex items-center gap-2 text-xs text-muted-foreground">
        <StatusIcon status={task.status} className="size-2" />
        <span className="truncate">{line}</span>
      </span>
      <span className="flex items-center gap-2">
        <span className={cn("label flex h-6 items-center gap-1.5 px-2 normal-case", raised ? "bg-brand text-brand-foreground" : "border text-foreground")}>
          {action(task.status)}
          <ArrowRightIcon className="size-3 transition-[translate] group-hover:translate-x-0.5" />
        </span>
        {task.cost_usd > 0 && <span className="ml-auto font-mono text-xs text-muted-foreground tabular-nums">{cost(task.cost_usd)}</span>}
      </span>
    </a>
  )
}

/** The line as lanes: one per station a task goes through; a failed task stays where it failed. */
export function BoardPage() {
  const { config, tasks } = useFactory()
  // Every stage some repository's tasks go through: the factory's, then the ones only a repository has.
  const stages = [...(config?.stages ?? []), ...(config?.repositories ?? []).flatMap(repository => repository.stages)].filter(
    (stage, index, all) => all.findIndex(other => other.id === stage.id) === index,
  )
  const columnOf = (task: Task): string => {
    if (task.status === "queued") return "queued"
    if (task.status === "review" || task.status === "publishing") return "review"
    if (task.status === "done") return "done"
    return task.stage && stages.some(stage => stage.id === task.stage) ? task.stage : "prepare"
  }
  const columns = [
    { id: "queued", title: t("shell.board.queued"), note: t("shell.board.queuedNote") },
    { id: "prepare", title: t("common.steps.prepare"), note: t("shell.board.prepareNote") },
    ...stages.map(stage => ({ id: stage.id, title: localize(stage.title), note: t("shell.board.stageNote", { stage: localize(stage.title) }) })),
    { id: "review", title: t("common.steps.review"), note: t("shell.board.reviewNote"), gate: true },
    { id: "done", title: t("shell.board.done"), note: t("shell.board.doneNote") },
  ]
  const lanes = columns.map(column => ({ ...column, items: tasks.filter(task => columnOf(task) === column.id) }))
  const anyFilled = lanes.some(lane => lane.items.length > 0)

  let station = 0
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b px-4 sm:px-6">
        <h1 tabIndex={-1} className="text-base">
          {t("shell.board.title")}
        </h1>
        <span className="label">{t("shell.board.line")}</span>
        <span className="label ml-auto tabular-nums">{t("shell.board.count", { count: tasks.length })}</span>
      </header>
      <div className="flex min-h-0 flex-1 scroll-fade-x snap-x scroll-px-4 overflow-x-auto p-4">
        {lanes.map(({ id, title, note, gate, items }, index) => {
          const empty = items.length === 0
          const number = "gate" in lanes[index] && gate ? undefined : String(++station).padStart(2, "0")
          return (
            <Fragment key={id}>
              {index > 0 && <ArrowRightIcon aria-hidden className="mx-1 mt-3 size-3 shrink-0 text-muted-foreground/60" />}
              {/* Lanes with tasks take the room; empty ones are as wide as their heading, whatever the language makes of it. */}
              <section aria-label={title} className={cn("flex snap-start flex-col gap-2", empty && anyFilled ? "shrink-0" : "min-w-60 flex-1")}>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <h2
                        tabIndex={0}
                        className={cn(
                          "label flex h-9 shrink-0 items-center gap-2 border px-3 whitespace-nowrap",
                          empty ? "border-dashed" : gate ? "border-foreground/60 bg-highlight text-highlight-foreground" : "bg-muted text-foreground",
                        )}
                      />
                    }
                  >
                    {number && <span className={cn(!empty && "opacity-60")}>{number}</span>}
                    {gate ? `[ ${title} ]` : title}
                    {!empty && <span className="ml-auto tabular-nums">{items.length}</span>}
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{note}</TooltipContent>
                </Tooltip>
                <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
                  {items.map(task => (
                    <Card key={task.id} task={task} />
                  ))}
                </div>
              </section>
            </Fragment>
          )
        })}
      </div>
    </div>
  )
}
