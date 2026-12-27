import { useEffect, useId, useRef, useState } from "react"
import { ArrowUpRightIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react"
import { cn } from "cn"

import { StatusIcon } from "@/components/status"
import { PartCost } from "@/features/goal/cost"
import { useTaskLine } from "@/features/tasks/task-row"
import { useFactory } from "@/hooks/use-factory"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { stagesFor } from "@/lib/api"
import { cost, duration } from "@/lib/format"
import { isActive, STATUS_LABEL as TASK_STATUS } from "@/lib/status"
import type { Goal, GoalDetail, GoalPart, Stage, Status, Task } from "@/lib/types"

/** The number of a pull request, from its address. */
const pullNumber = (task: Task) => task.pr_url?.match(/\/pull\/(\d+)/)?.[1]

/** The mark of a part that waits on something outside: its shape, two bars, tells it from one at work. */
export const HeldMark = () => <span role="img" aria-label={t("goal.standing.heldLabel")} className="held-mark size-2.5 shrink-0" />

/**
 * Where a task at work is among its stages: each stage a small box, the one it is in filled. Where there is no
 * room for all of them, the one it is in and its place among them.
 */
function Steps({ stages, at, held }: { stages: Stage[]; at: number; held: boolean }) {
  return (
    <span
      role="img"
      aria-label={t("goal.parts.stage", { stage: localize(stages[at].title), index: at + 1, count: stages.length })}
      className="my-0.5 flex min-w-0 flex-wrap items-center gap-[0.1875rem]"
    >
      {stages.map((stage, index) => (
        <i
          key={stage.id}
          className={cn(
            "max-w-full truncate border px-1.5 font-mono text-[0.625rem] leading-[1.125rem] tracking-[0.04em] not-italic @max-xl:max-w-[calc(100%-2.75rem)]",
            index < at && "border-foreground/55 text-foreground",
            index > at && "border-dashed text-muted-foreground",
            index === at && (held ? "border-foreground/60 bg-highlight text-highlight-foreground" : "border-brand bg-brand text-brand-foreground"),
            index !== at && "@max-xl:hidden",
          )}
        >
          {localize(stage.title)}
        </i>
      ))}
      <b aria-hidden className="ml-1 hidden shrink-0 font-mono text-[0.625rem] font-normal whitespace-nowrap text-muted-foreground tabular-nums @max-xl:inline">
        {at + 1} / {stages.length}
      </b>
    </span>
  )
}

/**
 * What a row opens: shut, it is hidden until found, so that a search of the page still reaches what is in it and
 * opens it; where a browser does not know that, it is plainly hidden. Its box carries no padding or line of its
 * own, which would show while it is shut.
 */
function Opened({ id, open, onFound, children }: { id: string; open: boolean; onFound: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = box.current
    if (!element) return
    if (open) element.removeAttribute("hidden")
    else element.setAttribute("hidden", "until-found")
  }, [open])
  useEffect(() => {
    const element = box.current
    element?.addEventListener("beforematch", onFound)
    return () => element?.removeEventListener("beforematch", onFound)
  }, [onFound])
  return (
    <div ref={box} id={id} hidden={!open}>
      {children}
    </div>
  )
}

/**
 * A run of the goal's own, or a task it asked for. Its name opens the task; its pull request opens by itself; its
 * time and cost are a button that opens what it cost, taken apart, under the row.
 */
function PartRow({ part, task, detail }: { part: GoalPart; task: Task; detail: GoalDetail }) {
  const { config } = useFactory()
  const [open, setOpen] = useState(false)
  const panel = useId()
  const line = useTaskLine(task)
  const looked = detail.rounds.find(round => round.task === task.id)
  const number = pullNumber(task)
  const title = task.role ? t("goal.parts.ownRun", { round: part.round }) : task.title
  const stages = stagesFor(config, task)
  const at = stages.findIndex(stage => stage.id === task.stage)
  const going = task.status === "queued" || task.status === "preparing" || task.status === "running"
  const said = task.role
    ? looked
      ? t(looked.asked ? "goal.parts.looked" : "goal.parts.lookedNone", { passed: looked.passed, total: detail.conditions.length, asked: looked.asked })
      : line
    : [
        part.held && t("goal.parts.refused", { place: localize(part.held.place) }),
        part.sentBack > 0 && t("goal.parts.sentBack", { count: part.sentBack }),
        part.retries > 0 && t("goal.parts.retries", { count: part.retries }),
        // The boxes of the stages say where a task at work is; in words it would be said twice.
        !(going && !part.held && at >= 0 && stages.length > 1) && !part.held && line,
      ]
        .filter(Boolean)
        .join(" · ")
  return (
    <li className="bg-background">
      <div className="group/row relative flex items-center gap-3.5 px-4 py-3 transition-colors hover:bg-muted/60">
        {part.held ? <HeldMark /> : <StatusIcon status={task.status} />}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-2">
            {/* The link is the whole row: what else can be pressed in it stands above it. */}
            <a
              href={href({ page: "task", id: task.id })}
              className={cn(
                "min-w-0 truncate text-sm outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring",
                task.role ? "text-muted-foreground" : "font-medium",
              )}
              style={{ viewTransitionName: `task-${task.id}` }}
            >
              {title}
            </a>
            {number && task.pr_url && (
              <a
                href={task.pr_url}
                target="_blank"
                rel="noreferrer"
                aria-label={t("goal.parts.pull", { number, title })}
                className="relative z-10 inline-flex shrink-0 items-center gap-0.5 border px-1.5 font-mono text-[0.6875rem] leading-[1.125rem] text-muted-foreground outline-none hover:border-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1.5 pointer-coarse:after:-inset-y-3"
              >
                #{number}
                <ArrowUpRightIcon aria-hidden className="size-3" />
              </a>
            )}
          </span>
          {!task.role && going && at >= 0 && stages.length > 1 && <Steps stages={stages} at={at} held={Boolean(part.held)} />}
          {said && <span className="truncate text-xs text-muted-foreground">{said}</span>}
        </span>
        {part.spent ? (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panel}
            aria-label={t("goal.parts.costOpen", { title, cost: cost(task.cost_usd) })}
            onClick={() => setOpen(!open)}
            className="relative z-10 -mr-1.5 inline-flex min-h-7 shrink-0 cursor-pointer items-center gap-3 px-1.5 py-1 font-mono text-xs text-muted-foreground tabular-nums outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-expanded:text-foreground pointer-coarse:min-h-11"
          >
            {part.worked >= 1000 && <span className="font-sans whitespace-nowrap">{duration(part.worked)}</span>}
            <span className="min-w-12 text-right">{task.cost_usd > 0 ? cost(task.cost_usd) : t("goal.none")}</span>
            <ChevronDownIcon aria-hidden className={cn("size-3 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
          </button>
        ) : (
          <span className="flex shrink-0 items-center gap-3 font-mono text-xs text-muted-foreground tabular-nums">
            {part.worked >= 1000 && <span className="font-sans whitespace-nowrap">{duration(part.worked)}</span>}
            <span className="min-w-12 text-right">{task.cost_usd > 0 ? cost(task.cost_usd) : t("goal.none")}</span>
          </span>
        )}
      </div>
      {part.spent && (
        <Opened id={panel} open={open} onFound={() => setOpen(true)}>
          <PartCost spent={part.spent} total={task.cost_usd} />
        </Opened>
      )}
    </li>
  )
}

/** A part whose task the list of tasks does not have, as a discarded one: how it stood and what it took, as the server last knew. */
function GoneRow({ part }: { part: GoalPart & { task: string; status: Status } }) {
  return (
    <li>
      <a
        href={href({ page: "task", id: part.task })}
        className="group flex items-center gap-3.5 bg-background px-4 py-3 text-muted-foreground transition-colors hover:bg-muted/60"
      >
        <StatusIcon status={part.status} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="w-fit max-w-full truncate text-sm">{part.own ? t("goal.parts.ownRun", { round: part.round }) : part.title}</span>
          <span className="truncate text-xs">{TASK_STATUS[part.status]}</span>
        </span>
        <span className="flex shrink-0 items-center gap-3 font-mono text-xs tabular-nums">
          {part.worked >= 1000 && <span className="font-sans whitespace-nowrap">{duration(part.worked)}</span>}
          <span className="min-w-12 text-right">{part.cost > 0 ? cost(part.cost) : t("goal.none")}</span>
        </span>
      </a>
    </li>
  )
}

/** A task the goal has asked for and not started: no task to open, only what is to come and what it waits for. */
function QueuedRow({ part }: { part: GoalPart }) {
  return (
    <li className="flex items-center gap-3.5 bg-background px-4 py-3 text-muted-foreground">
      <span
        role="img"
        aria-label={part.barred ? t("goal.parts.barredLabel") : t("goal.parts.queuedLabel")}
        className={cn("size-2.5 shrink-0 border border-current", part.barred ? "hatch" : "border-dashed")}
      />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="w-fit max-w-full truncate text-sm">{part.title}</span>
        <span className="truncate text-xs">
          {part.barred
            ? t("goal.parts.barred")
            : part.after.length
              ? t("goal.parts.queuedAfter", { after: part.after.join(t("common.list.separator")) })
              : t("goal.parts.queued")}
        </span>
      </span>
    </li>
  )
}

/**
 * The work, round by round, the latest first. The round the goal is in is open, and every round once the goal has
 * come to its end; one that is over folds to a line that says what its look found, how its tasks stand, and what
 * it took. A round the operator opened or shut stays as they left it.
 */
export function Work({ goal, detail, byId }: { goal: Goal; detail: GoalDetail; byId: Map<string, Task> }) {
  const [chosen, setChosen] = useState<Record<number, boolean>>({})
  const numbers = [...new Set(detail.parts.map(part => part.round))].sort((one, other) => (one === 0 ? 1 : other === 0 ? -1 : other - one))
  const current = Math.max(0, ...numbers)
  return (
    <>
      {numbers.map(number => {
        const parts = detail.parts.filter(part => part.round === number)
        const asked = parts.filter(part => !part.own)
        // Merged, or done with no pull request to merge: a task that is done while its pull request is open, or was closed, is not.
        const merged = asked.filter(part => {
          const task = part.task ? byId.get(part.task) : undefined
          return task?.status === "done" && (task.pr_state === "merged" || !task.pr_url)
        }).length
        const looked = detail.rounds[number - 1]
        const open = chosen[number] ?? (goal.status === "done" || number === current)
        // Its own run is looking while it is at work; one that failed or was stopped is not.
        const looking = parts.some(part => part.own && part.task && isActive(byId.get(part.task)?.status ?? "done"))
        const note = [
          number > 0 && (looked ? t("goal.work.looked", { passed: looked.passed, total: detail.conditions.length }) : looking && t("goal.work.looking")),
          asked.length === 0
            ? looked && t("goal.work.noneAsked")
            : merged === asked.length
              ? t("goal.work.allMerged")
              : t("goal.work.merged", { merged, total: asked.length }),
          duration(parts.reduce((sum, part) => sum + part.worked, 0)),
          cost(parts.reduce((sum, part) => sum + part.cost, 0)),
        ]
          .filter(Boolean)
          .join(" · ")
        return (
          <details
            key={number}
            className="disclosure group"
            open={open}
            onToggle={event => {
              // Read here: what is given to `setChosen` runs later, when the event has let go of its element.
              const now = event.currentTarget.open
              // The browser says so too of a round that is drawn open, or that the page folds: the operator's choice is only what differs from what was drawn.
              if (now !== open) setChosen(held => ({ ...held, [number]: now }))
            }}
          >
            <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-2.5 gap-y-0.5 py-1 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              <ChevronRightIcon
                aria-hidden
                className="size-3.5 shrink-0 self-center text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
              />
              <span className="text-sm group-hover:underline group-hover:underline-offset-4">
                {number === 0 ? t("goal.work.byHand") : t("goal.round", { round: number })}
              </span>
              <span className="ml-auto text-xs text-muted-foreground tabular-nums">{note}</span>
            </summary>
            <ul role="list" className="mt-1.5 flex flex-col divide-y border">
              {parts.map(part => {
                const task = part.task ? byId.get(part.task) : undefined
                return task ? (
                  <PartRow key={task.id} part={part} task={task} detail={detail} />
                ) : part.task && part.status ? (
                  <GoneRow key={part.task} part={{ ...part, task: part.task, status: part.status }} />
                ) : (
                  <QueuedRow key={`${part.round} ${part.title}`} part={part} />
                )
              })}
            </ul>
          </details>
        )
      })}
    </>
  )
}
