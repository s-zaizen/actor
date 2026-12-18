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

/**
 * A task in its lane, laid out by the lane's width rather than the window's: in a narrow lane its ID, title and state;
 * from 10rem its age, the action and the cost too, and from 14rem its repository. A task that waits on the operator
 * shows its action at any width.
 */
function Card({ task }: { task: Task }) {
  const line = useTaskLine(task)
  const raised = task.status === "review"
  return (
    <a
      href={href({ page: "task", id: task.id })}
      className={cn(
        "group flex shrink-0 flex-col gap-1.5 border bg-background p-2.5 transition-[border-color,scale] hover:border-foreground active:scale-[0.99] @min-[10rem]/lane:gap-2.5 @min-[10rem]/lane:p-3",
        task.status === "failed" && "border-destructive/50",
      )}
    >
      <span className="label flex items-center gap-1.5 normal-case">
        <span className="min-w-0 truncate">
          {task.id}
          <span className="hidden @min-[14rem]/lane:inline"> · {task.repo}</span>
        </span>
        {task.repeats && <span className="bg-highlight px-1 font-sans tracking-normal text-highlight-foreground">{t("task.row.repeat")}</span>}
        <span className="ml-auto hidden shrink-0 font-sans tracking-normal @min-[10rem]/lane:inline">{timeAgo(task.updated_at)}</span>
      </span>
      <span className="line-clamp-3 text-[0.8125rem] leading-snug font-medium text-balance @min-[10rem]/lane:text-sm">{task.title}</span>
      <span className="flex items-baseline gap-2 text-xs text-muted-foreground">
        <StatusIcon status={task.status} className="size-2 shrink-0" />
        <span className="line-clamp-2 @min-[10rem]/lane:line-clamp-1">{line}</span>
      </span>
      <span className={cn("items-center gap-2", raised ? "flex" : "hidden @min-[10rem]/lane:flex")}>
        <span className={cn("label flex h-6 items-center gap-1.5 px-2 normal-case", raised ? "bg-brand text-brand-foreground" : "border text-foreground")}>
          {action(task.status)}
          <ArrowRightIcon className="size-3 transition-[translate] group-hover:translate-x-0.5" />
        </span>
        {task.cost_usd > 0 && (
          <span className="ml-auto hidden font-mono text-xs text-muted-foreground tabular-nums @min-[10rem]/lane:inline">{cost(task.cost_usd)}</span>
        )}
      </span>
    </a>
  )
}

/**
 * The line as lanes: one per station a task goes through, in order; a failed task stays where it failed. Every lane
 * shares the width, the operator's review half again as much, so the line fits the page whatever holds tasks; a lane
 * keeps its place when it empties. Below 6.5rem a lane, the line scrolls in its own box, never the page.
 */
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
      <div
        tabIndex={0}
        role="region"
        aria-label={t("shell.board.line")}
        className="min-h-0 flex-1 scroll-fade-x snap-x scroll-px-4 overflow-x-auto p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        {/* The headings share a row, so a heading that wraps in a narrow lane keeps the cards level across the line. */}
        <div
          style={{ gridTemplateColumns: lanes.map(lane => (lane.gate ? "minmax(10rem, 1.5fr)" : "minmax(6.5rem, 1fr)")).join(" ") }}
          className="grid h-full grid-rows-[auto_minmax(0,1fr)] gap-x-2 gap-y-2"
        >
          {lanes.map(({ id, title, note, gate, items }) => {
            const empty = items.length === 0
            const number = gate ? undefined : String(++station).padStart(2, "0")
            return (
              <section key={id} aria-label={title} className="row-span-2 grid min-w-0 snap-start grid-rows-subgrid">
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <h2
                        tabIndex={0}
                        className={cn(
                          "label flex min-h-9 items-center gap-1.5 border px-2.5 py-1.5",
                          empty ? "border-dashed" : gate ? "border-foreground/60 bg-highlight text-highlight-foreground" : "bg-muted text-foreground",
                        )}
                      />
                    }
                  >
                    {number && <span className={cn("shrink-0", !empty && "opacity-60")}>{number}</span>}
                    <span className="min-w-0">{gate ? `[ ${title} ]` : title}</span>
                    {!empty && <span className="ml-auto shrink-0 tabular-nums">{items.length}</span>}
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{note}</TooltipContent>
                </Tooltip>
                {/* The cards measure the lane here, not on the section: a size container cannot be a subgrid. */}
                <div className="@container/lane flex min-h-0 flex-col gap-2 overflow-y-auto">
                  {items.map(task => (
                    <Card key={task.id} task={task} />
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}
