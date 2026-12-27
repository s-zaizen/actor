import { useEffect, useState } from "react"
import { ArrowRightIcon, CheckIcon, ChevronLeftIcon, MinusIcon, XIcon } from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { StatusIcon, StatusPill } from "@/components/status"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Heading } from "@/features/tasks/heading"
import { useTaskLine } from "@/features/tasks/task-row"
import { useFactory, useNow } from "@/hooks/use-factory"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { clock, cost, duration } from "@/lib/format"
import { conditionParts, figuresOf, runsItself } from "@/lib/goals"
import { STATUS_LABEL as TASK_STATUS } from "@/lib/status"
import type { Goal, GoalDetail, GoalPart, Status, Task } from "@/lib/types"

/** How a goal stands, as a task's state would be shown: at work, waiting for the operator, or come to its end. */
const AS_STATUS: Record<Goal["status"], Status> = { active: "running", waiting: "review", stopped: "review", done: "done" }

const STATUS_LABEL = (status: Goal["status"]) =>
  status === "active"
    ? t("goal.status.active")
    : status === "waiting"
      ? t("goal.status.waiting")
      : status === "stopped"
        ? t("goal.status.stopped")
        : t("goal.status.done")

/** The number of a pull request, from its address. */
const pullNumber = (task: Task) => task.pr_url?.match(/\/pull\/(\d+)/)?.[1]

/**
 * The goal's rounds, where a task's page has its stages: what each look found, each leading to the run that
 * looked. The round it is in stands out as a task's current stage does.
 */
function Rounds({ goal, detail, parts }: { goal: Goal; detail: GoalDetail; parts: Map<string, Task> }) {
  // A run of the goal's own that has not looked yet: its round is under way.
  const next = detail.parts.find(part => part.round > detail.rounds.length && part.task && parts.get(part.task)?.role)
  const steps = [
    ...detail.rounds.map((round, index) => ({ round: index + 1, task: round.task, passed: round.passed as number | undefined })),
    ...(next?.task ? [{ round: next.round, task: next.task, passed: undefined }] : []),
  ]
  if (steps.length === 0) return null
  return (
    <ol role="list" aria-label={t("goal.rounds")} className="relative no-scrollbar flex max-w-full scroll-fade-x items-center gap-1.5 overflow-x-auto p-0.5">
      {steps.map((step, index) => {
        const last = index === steps.length - 1
        const state = !last || goal.status === "done" ? "done" : goal.status === "active" ? "current" : "waiting"
        return (
          <li key={step.round} className="flex shrink-0 items-center gap-1.5">
            {index > 0 && <ArrowRightIcon aria-hidden className="size-3 shrink-0 text-foreground/60" />}
            <a
              href={href({ page: "task", id: step.task })}
              aria-current={last ? "step" : undefined}
              className={cn(
                "label flex h-7 shrink-0 items-center gap-1.5 border px-2 whitespace-nowrap outline-none",
                "transition-[background-color,color] focus-visible:ring-2 focus-visible:ring-ring",
                state === "done" && "bg-background text-foreground hover:bg-muted",
                state === "current" && "border-brand bg-brand text-brand-foreground",
                state === "waiting" && "border-foreground/60 bg-highlight text-highlight-foreground",
              )}
            >
              <span>{t("goal.round", { round: step.round })}</span>
              {step.passed !== undefined && (
                <span className="tabular-nums opacity-70">{t("goal.score", { passed: step.passed, total: detail.conditions.length })}</span>
              )}
              {state === "done" && <CheckIcon className="size-3" />}
              {state === "current" && <span className="size-1.5 animate-pulse bg-brand-foreground" />}
            </a>
          </li>
        )
      })}
    </ol>
  )
}

/** One of the goal's figures: what it counts, the count, and a few words under it. */
function Figure({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-[1_1_9.5rem] flex-col gap-1.5 px-4 py-3 shadow-[1px_0_0_var(--border),0_1px_0_var(--border)]">
      <dt className="label">{label}</dt>
      <dd className="flex flex-col gap-1">
        <b className="text-lg leading-snug font-semibold tracking-tight tabular-nums">{value}</b>
        {children && <small className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">{children}</small>}
      </dd>
    </div>
  )
}

/** All of the goal in one band: its conditions, its round, its tasks, what it cost and how long it has taken. */
function Figures({ goal, detail, parts, own }: { goal: Goal; detail: GoalDetail; parts: Task[]; own: boolean }) {
  const figures = figuresOf(detail, parts)
  const going = goal.status === "active" || goal.status === "waiting"
  const now = useNow(1000, going)
  const elapsed = (going ? now : new Date(goal.updated_at).getTime()) - new Date(goal.created_at).getTime()
  const said = [
    figures.active > 0 && t("shell.home.goalActive", { count: figures.active }),
    figures.waiting > 0 && t("shell.home.goalWaiting", { count: figures.waiting }),
    figures.queued > 0 && t("shell.home.goalQueued", { count: figures.queued }),
    figures.merged > 0 && t("goal.figures.merged", { count: figures.merged }),
  ].filter(Boolean)
  return (
    <dl className="flex flex-wrap overflow-hidden border bg-card">
      {own && (
        <Figure
          label={t("goal.conditions.heading")}
          value={figures.conditions ? t("goal.score", { passed: figures.passed, total: figures.conditions }) : t("goal.none")}
        >
          {figures.conditions === 0 ? (
            t("shell.home.goalSettling")
          ) : (
            <>
              {/* A square a condition, filled where it held at the last look. */}
              <span aria-hidden className="inline-flex gap-0.5">
                {detail.conditions.map(condition => (
                  <i
                    key={condition.id}
                    className={cn("size-2 border", condition.results.at(-1) === "passed" ? "border-foreground bg-foreground" : "border-(--field)")}
                  />
                ))}
              </span>
              {goal.rounds.length > 1 && <span className="font-mono text-[0.6875rem] tabular-nums">{goal.rounds.join(" → ")}</span>}
            </>
          )}
        </Figure>
      )}
      {own && (
        <Figure label={t("goal.figures.round")} value={t("goal.round", { round: figures.round })}>
          {t("goal.figures.roundLimit", { limit: detail.limits.rounds })}
        </Figure>
      )}
      <Figure
        label={t("goal.figures.tasks")}
        value={figures.total ? t("goal.figures.tasksDone", { done: figures.done, total: figures.total }) : t("goal.none")}
      >
        {said.length > 0 && said.join(" · ")}
      </Figure>
      <Figure label={t("goal.figures.cost")} value={cost(figures.spent)}>
        {own &&
          [t("goal.figures.costLimit", { limit: `$${detail.limits.cost}` }), figures.own > 0 && t("goal.figures.costOwn", { cost: cost(figures.own) })]
            .filter(Boolean)
            .join(" · ")}
      </Figure>
      <Figure label={t("goal.figures.elapsed")} value={duration(elapsed)}>
        {t("goal.figures.started", { at: clock(goal.created_at, now) })}
      </Figure>
    </dl>
  )
}

/** A run of the goal's own, or a task it asked for: what became of it on one line, with what it took. */
function PartRow({ part, task, detail }: { part: GoalPart; task: Task; detail: GoalDetail }) {
  const line = useTaskLine(task)
  const looked = detail.rounds.find(round => round.task === task.id)
  const number = pullNumber(task)
  const said = task.role
    ? looked
      ? t(looked.asked ? "goal.parts.looked" : "goal.parts.lookedNone", { passed: looked.passed, total: detail.conditions.length, asked: looked.asked })
      : line
    : [
        part.sentBack > 0 && t("goal.parts.sentBack", { count: part.sentBack }),
        part.retries > 0 && t("goal.parts.retries", { count: part.retries }),
        number && t("goal.parts.pull", { number }),
        line,
      ]
        .filter(Boolean)
        .join(" · ")
  return (
    <a href={href({ page: "task", id: task.id })} className="group flex items-center gap-3.5 bg-background px-4 py-3 transition-colors hover:bg-muted/60">
      <StatusIcon status={task.status} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="w-fit max-w-full truncate text-sm font-medium" style={{ viewTransitionName: `task-${task.id}` }}>
          {task.role ? t("goal.parts.ownRun", { round: part.round }) : task.title}
        </span>
        <span className="truncate text-xs text-muted-foreground">{said}</span>
      </span>
      <span className="flex shrink-0 items-center gap-3 font-mono text-xs text-muted-foreground tabular-nums">
        {part.worked >= 1000 && <span className="font-sans whitespace-nowrap">{duration(part.worked)}</span>}
        <span className="min-w-12 text-right">{task.cost_usd > 0 ? cost(task.cost_usd) : t("goal.none")}</span>
      </span>
    </a>
  )
}

/** A part whose task the list of tasks does not have, as a discarded one: how it stood and what it took, as the server last knew. */
function GoneRow({ part }: { part: GoalPart & { task: string; status: Status } }) {
  return (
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
  )
}

/** A task the goal has asked for and not started: no task to open, only what is to come and what it waits for. */
function QueuedRow({ part }: { part: GoalPart }) {
  return (
    <div className="flex items-center gap-3.5 bg-background px-4 py-3 text-muted-foreground">
      <span role="img" aria-label={t("goal.parts.queuedLabel")} className="size-2.5 shrink-0 border border-dashed border-current" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="w-fit max-w-full truncate text-sm">{part.title}</span>
        <span className="truncate text-xs">
          {part.after.length ? t("goal.parts.queuedAfter", { after: part.after.join(t("common.list.separator")) }) : t("goal.parts.queued")}
        </span>
      </span>
    </div>
  )
}

const MARK = {
  passed: { icon: CheckIcon, tone: "text-added", label: () => t("goal.conditions.passed") },
  failed: { icon: XIcon, tone: "text-destructive", label: () => t("goal.conditions.failed") },
  skipped: { icon: MinusIcon, tone: "text-muted-foreground", label: () => t("goal.conditions.skipped") },
}

/** The conditions with what each round found of them: a column a round. */
function Conditions({ detail }: { detail: GoalDetail }) {
  return (
    // Positioned, so that what is hidden for screen readers inside the table stays inside its scrolling box.
    <div className="relative overflow-x-auto border bg-card">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b bg-muted">
            <th scope="col" className="label px-3.5 py-1.5 text-left font-normal">
              {t("goal.conditions.column")}
            </th>
            {detail.rounds.map((_, index) => (
              <th key={index} scope="col" className="label w-14 px-1 py-1.5 text-center font-normal whitespace-nowrap">
                {t("goal.round", { round: index + 1 })}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {detail.conditions.map(condition => {
            const { text, check } = conditionParts(condition.text)
            return (
              <tr key={condition.id}>
                <th scope="row" className="px-3.5 py-2.5 text-left align-top font-normal">
                  <span className="flex items-start gap-3">
                    <span className="label mt-0.5 shrink-0">{condition.id}</span>
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="wrap-anywhere">{text}</span>
                      {check && <code className="code-text text-xs wrap-anywhere text-muted-foreground">{check}</code>}
                    </span>
                  </span>
                </th>
                {condition.results.map((result, index) => {
                  const { icon: Icon, tone, label } = MARK[result]
                  return (
                    <td key={index} className="px-1 py-2.5 text-center align-top">
                      <span className={cn("inline-flex", tone)}>
                        <Icon aria-hidden className="size-3.5" />
                        <span className="sr-only">{label()}</span>
                      </span>
                    </td>
                  )
                })}
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function GoalBody({ goal, detail, parts }: { goal: Goal; detail: GoalDetail; parts: Task[] }) {
  const { refresh } = useFactory()
  const byId = new Map(parts.map(task => [task.id, task]))
  // The factory carries it through, or it is a group of tasks started by hand: only the first has rounds and conditions.
  const own = runsItself(parts)
  const figures = figuresOf(detail, parts)
  const going = goal.status === "active" || goal.status === "waiting"
  const now = useNow(1000, going)
  const elapsed = (going ? now : new Date(goal.updated_at).getTime()) - new Date(goal.created_at).getTime()
  const act = (what: "stopGoal" | "resumeGoal" | "closeGoal") => void api[what](goal.id).then(refresh, cause => toast.error((cause as Error).message))
  const nameOf = (id: string) => {
    const task = byId.get(id)
    const part = detail.parts.find(candidate => candidate.task === id)
    return task?.role && part ? t("goal.parts.ownRun", { round: part.round }) : (task?.title ?? part?.title ?? id)
  }
  // What happened, oldest first: each look of the goal's own, and what the factory did with a task.
  const happened = [
    ...detail.rounds.map((round, index) => ({
      at: round.at,
      task: round.task,
      text: t(round.asked ? "goal.events.round" : "goal.events.roundNone", {
        round: index + 1,
        passed: round.passed,
        total: detail.conditions.length,
        asked: round.asked,
      }),
    })),
    ...detail.events.map(event => ({ at: event.at, task: event.task, text: `${nameOf(event.task)}: ${localize(event.text).split("\n")[0]}` })),
  ].sort((one, other) => (one.at < other.at ? -1 : one.at > other.at ? 1 : 0))
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-col gap-3 border-b px-4 pt-4 pb-3.5 sm:px-6">
        {/* On a narrow screen the title takes a line of its own under the controls; beside them it would be cut to a word. */}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button variant="ghost" size="icon-sm" className="-ml-2" render={<a href={href({ page: "home" })} aria-label={t("task.header.home")} />}>
                  <ChevronLeftIcon />
                </Button>
              }
            />
            <TooltipContent>{t("task.header.home")}</TooltipContent>
          </Tooltip>
          <h1
            tabIndex={-1}
            title={goal.title}
            className="order-last min-w-0 grow basis-full pt-0.5 font-sans text-base leading-snug font-semibold tracking-tight sm:order-none sm:basis-0 sm:text-lg"
          >
            <span className="line-clamp-2 w-fit max-w-full">{goal.title}</span>
          </h1>
          <div className="ml-auto flex items-center gap-2">
            <StatusPill status={AS_STATUS[goal.status]} label={STATUS_LABEL(goal.status)} />
            {own && goal.status === "stopped" && (
              <>
                <Button size="xs" variant="outline" onClick={() => act("resumeGoal")}>
                  {t("shell.home.goalResume")}
                </Button>
                <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => act("closeGoal")}>
                  {t("shell.home.goalClose")}
                </Button>
              </>
            )}
            {own && going && (
              <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => act("stopGoal")}>
                {t("shell.home.goalStop")}
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Rounds goal={goal} detail={detail} parts={byId} />
          <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="border px-1.5 py-0.5 font-mono">{goal.repo}</span>
            <Tooltip>
              <TooltipTrigger render={<span className="tabular-nums" />}>{duration(elapsed)}</TooltipTrigger>
              <TooltipContent>{t("goal.header.elapsed")}</TooltipContent>
            </Tooltip>
            {figures.spent > 0 && (
              <Tooltip>
                <TooltipTrigger render={<span className="tabular-nums" />}>{cost(figures.spent)}</TooltipTrigger>
                <TooltipContent>{t("goal.header.cost")}</TooltipContent>
              </Tooltip>
            )}
          </span>
        </div>
      </header>

      <div className="@container min-h-0 flex-1">
        {/* Two sides, as a task's page has them: how it is getting on, and what has come of it, each scrolling by itself. On a narrow screen one under the other, scrolling together. */}
        <div className="h-full min-h-0 @max-4xl:overflow-y-auto @4xl:grid @4xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <section className="relative @4xl:min-h-0 @4xl:overflow-y-auto">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-7 px-4 py-6 sm:px-6">
              {goal.status !== "active" && goal.reason && (
                <p role="status" className="border bg-muted/30 px-4 py-3 text-sm text-pretty">
                  {localize(goal.reason)}
                </p>
              )}
              <Figures goal={goal} detail={detail} parts={parts} own={own} />
              <section className="flex flex-col gap-2">
                <Heading index="01" count={detail.parts.length} note={t("goal.parts.note", { time: duration(figures.worked), cost: cost(figures.spent) })}>
                  {t("goal.parts.heading")}
                </Heading>
                <div className="flex flex-col divide-y border">
                  {detail.parts.map(part => {
                    const task = part.task ? byId.get(part.task) : undefined
                    return task ? (
                      <PartRow key={task.id} part={part} task={task} detail={detail} />
                    ) : part.task && part.status ? (
                      <GoneRow key={part.task} part={{ ...part, task: part.task, status: part.status }} />
                    ) : (
                      <QueuedRow key={`${part.round} ${part.title}`} part={part} />
                    )
                  })}
                </div>
              </section>
              <section className="flex flex-col gap-2">
                <Heading index="02" count={happened.length} note={t("goal.events.note")}>
                  {t("goal.events.heading")}
                </Heading>
                {happened.length === 0 ? (
                  <p className="border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">{t("goal.events.none")}</p>
                ) : (
                  <ol role="list" className="flex flex-col divide-y border bg-card text-[0.8125rem]">
                    {happened.map((entry, index) => (
                      <li key={index} className="flex gap-3.5 px-3.5 py-1.5">
                        <time dateTime={entry.at} className="shrink-0 font-mono text-xs leading-5 text-muted-foreground tabular-nums">
                          {clock(entry.at, now)}
                        </time>
                        <a href={href({ page: "task", id: entry.task })} className="min-w-0 wrap-anywhere underline-offset-4 hover:underline">
                          {entry.text}
                        </a>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            </div>
          </section>
          <aside className="relative bg-muted/20 @max-4xl:border-t @4xl:min-h-0 @4xl:overflow-y-auto @4xl:border-l">
            <section className="mx-auto flex w-full max-w-3xl flex-col gap-2 px-4 py-6 sm:px-5">
              <Heading index="03" count={detail.conditions.length} note={detail.rounds.length > 0 ? t("goal.conditions.note") : undefined}>
                {t("goal.conditions.heading")}
              </Heading>
              {detail.conditions.length === 0 ? (
                <p className="border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">
                  {own ? t("goal.conditions.settling") : t("goal.conditions.none")}
                </p>
              ) : (
                <Conditions detail={detail} />
              )}
            </section>
          </aside>
        </div>
      </div>
    </div>
  )
}

/**
 * A goal in full, as the server has it: asked for when the page opens, again whenever `stamp` changes (what the
 * page already knows of the goal and its tasks), and every ten seconds while the goal is at work, since a task's
 * time at work goes on without anything else of it changing. A failure to read it leaves what was read before
 * standing, and says nothing.
 */
function useGoal(id: string, stamp: string, live: boolean): GoalDetail | undefined {
  const [detail, setDetail] = useState<GoalDetail>()
  useEffect(() => {
    let left = false
    const load = () =>
      void api.goal(id).then(
        next => {
          if (!left) setDetail(next)
        },
        () => {},
      )
    load()
    const timer = live ? setInterval(load, 10000) : undefined
    return () => {
      left = true
      clearInterval(timer)
    }
  }, [id, stamp, live])
  return detail
}

/**
 * One goal: everything of its runs and tasks in one place. What it has cost and taken, how its tasks stand, what
 * the factory did with them, and what each round found of its conditions. A task's own page has the rest.
 */
export function GoalPage({ id }: { id: string }) {
  const { goals, tasks, loaded } = useFactory()
  const goal = goals.find(candidate => candidate.id === id)
  const parts = tasks.filter(task => task.goal === id)
  // What only the records say is asked for again whenever the goal or one of its tasks has changed.
  const stamp = `${goal?.updated_at ?? ""} ${parts.map(task => `${task.id}:${task.status}:${task.stage}:${task.updated_at}`).join(" ")}`
  const detail = useGoal(id, stamp, goal?.status === "active")
  if (loaded && !goal) {
    return (
      <div className="grid h-full place-items-center text-sm text-muted-foreground">
        <p>
          {t("goal.missing.text")}
          <a href={href({ page: "home" })} className="text-foreground underline underline-offset-4">
            {t("task.missing.home")}
          </a>
        </p>
      </div>
    )
  }
  if (!goal || !detail) {
    return (
      <div className="flex flex-col gap-3 p-6">
        <Skeleton className="h-7 w-1/2" />
        <Skeleton className="h-7 w-2/3" />
      </div>
    )
  }
  return <GoalBody goal={goal} detail={detail} parts={parts} />
}
