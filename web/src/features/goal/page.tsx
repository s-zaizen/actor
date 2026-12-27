import { useEffect, useId, useRef, useState } from "react"
import { ArrowRightIcon, CheckIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { StatusPill } from "@/components/status"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { Conditions } from "@/features/goal/conditions"
import { Cost } from "@/features/goal/cost"
import { Standing } from "@/features/goal/standing"
import { Work } from "@/features/goal/work"
import { useFactory, useNow } from "@/hooks/use-factory"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { clock, cost, duration } from "@/lib/format"
import { accountOf, figuresOf, runsItself } from "@/lib/goals"
import type { Goal, GoalDetail, Status, Task } from "@/lib/types"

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
              {state === "done" && <CheckIcon aria-hidden className="size-3" />}
              {state === "current" && <span className="size-1.5 animate-pulse bg-brand-foreground" />}
            </a>
          </li>
        )
      })}
    </ol>
  )
}

/** One of the header's small figures: what it counts, the count, and a few words or a bar after it. */
function Meter({ label, value, children }: { label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5 whitespace-nowrap">
      <dt>{label}</dt>
      <dd className="flex items-center gap-1.5">
        <b className="font-medium text-foreground tabular-nums">{value}</b>
        {children}
      </dd>
    </div>
  )
}

/**
 * The goal's figures, each said once, beside its rounds: where it works, how many of its tasks are done and at
 * work, what it has cost of what it may, and how long it has been going. What every figure is stands written
 * beside it, and not in a tooltip.
 */
function Meters({ goal, detail, parts, own }: { goal: Goal; detail: GoalDetail; parts: Task[]; own: boolean }) {
  const figures = figuresOf(detail, parts)
  const going = goal.status === "active" || goal.status === "waiting"
  const now = useNow(1000, going)
  const elapsed = (going ? now : new Date(goal.updated_at).getTime()) - new Date(goal.created_at).getTime()
  const held = detail.parts.filter(part => part.held && !part.own).length
  const working = Math.max(0, figures.active - held)
  return (
    <dl className="ml-auto flex flex-wrap items-center gap-x-[1.125rem] gap-y-1.5 text-xs text-muted-foreground">
      <div>
        <dt className="sr-only">{t("goal.meters.repository")}</dt>
        <dd className="border px-1.5 py-0.5 font-mono">{goal.repo}</dd>
      </div>
      {figures.total > 0 && (
        <Meter label={t("goal.meters.tasks")} value={t("goal.score", { passed: figures.done, total: figures.total })}>
          {working > 0 && <span>{t("goal.meters.working", { count: working })}</span>}
          {held > 0 && <span>{t("goal.meters.held", { count: held })}</span>}
        </Meter>
      )}
      <Meter label={t("goal.meters.cost")} value={cost(figures.spent)}>
        {own && (
          <>
            <span className="tabular-nums">{t("goal.meters.costOf", { limit: `$${detail.limits.cost}` })}</span>
            <meter
              className="gauge"
              aria-label={t("goal.meters.costGauge", { limit: `$${detail.limits.cost}` })}
              min={0}
              max={detail.limits.cost}
              value={Math.min(figures.spent, detail.limits.cost)}
            />
          </>
        )}
      </Meter>
      <Meter label={t("goal.meters.elapsed")} value={duration(elapsed)}>
        <span className="tabular-nums">{t("goal.meters.started", { at: clock(goal.created_at, now) })}</span>
      </Meter>
    </dl>
  )
}

/** What the factory did, oldest first, folded away until it is asked for: a search of the page still reaches it. */
function Events({ happened, now }: { happened: { at: string; task: string; text: string }[]; now: number }) {
  return (
    <details className="disclosure group">
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-2.5 gap-y-0.5 py-1 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 self-center text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        <span className="text-sm group-hover:underline group-hover:underline-offset-4">{t("goal.events.heading")}</span>
        <span className="label tabular-nums">{happened.length}</span>
        <span className="ml-auto text-xs text-muted-foreground">{t("goal.events.note")}</span>
      </summary>
      <div className="pt-1.5">
        {happened.length === 0 ? (
          <p className="border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">{t("goal.events.none")}</p>
        ) : (
          <ol role="list" className="flex flex-col divide-y border bg-card text-[0.8125rem]">
            {happened.map((entry, index) => (
              // A long record is laid out as it is come to.
              <li key={index} className="flex gap-3.5 px-3.5 py-1.5 [contain-intrinsic-size:auto_2rem] [content-visibility:auto]">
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
      </div>
    </details>
  )
}

function GoalBody({ goal, detail, parts }: { goal: Goal; detail: GoalDetail; parts: Task[] }) {
  const { refresh } = useFactory()
  const work = useId()
  const byId = new Map(parts.map(task => [task.id, task]))
  // The factory carries it through, or it is a group of tasks started by hand: only the first has rounds and conditions.
  const own = runsItself(parts, goal)
  const going = goal.status === "active" || goal.status === "waiting"
  // What is held up says for how long, to the minute.
  const now = useNow(30_000, going)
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
          <Meters goal={goal} detail={detail} parts={parts} own={own} />
        </div>
      </header>

      <div className="@container min-h-0 flex-1">
        {/* Two sides, as a task's page has them: the work, and what has come of it, each scrolling by itself and keeping its width whether or not a scrollbar shows. On a narrow screen one under the other, scrolling together. */}
        <div className="h-full min-h-0 @max-4xl:overflow-y-auto @4xl:grid @4xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <section aria-labelledby={work} className="relative [scrollbar-gutter:stable] overscroll-contain @4xl:min-h-0 @4xl:overflow-y-auto">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6 sm:px-6">
              <Standing goal={goal} detail={detail} parts={parts} own={own} now={now} />
              <h2 id={work} className="sr-only">
                {t("goal.work.heading")}
              </h2>
              <Work goal={goal} detail={detail} byId={byId} />
            </div>
          </section>
          <aside
            aria-label={t("goal.outcome")}
            className="relative [scrollbar-gutter:stable] overscroll-contain bg-muted/20 @max-4xl:border-t @4xl:min-h-0 @4xl:overflow-y-auto @4xl:border-l"
          >
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-6 sm:px-5">
              {detail.conditions.length === 0 ? (
                <section className="flex flex-col gap-2">
                  <h2 className="text-sm">{t("goal.conditions.heading")}</h2>
                  <p className="border border-dashed px-4 py-5 text-center text-sm text-muted-foreground">
                    {own ? t("goal.conditions.settling") : t("goal.conditions.none")}
                  </p>
                </section>
              ) : (
                <Conditions detail={detail} />
              )}
              <Cost account={accountOf(detail)} limit={own ? detail.limits.cost : undefined} />
              <Events happened={happened} now={now} />
            </div>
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
  const [read, setRead] = useState<{ id: string; detail: GoalDetail }>()
  // The goal the page is on, with how many times it was asked for and which answer was taken last.
  const on = useRef({ id, asked: 0, taken: 0 })
  useEffect(() => {
    on.current = { id, asked: 0, taken: 0 }
    return () => {
      on.current = { id: "", asked: 0, taken: 0 }
    }
  }, [id])
  useEffect(() => {
    const load = () => {
      const goal = on.current
      const turn = ++goal.asked
      void api.goal(id).then(
        detail => {
          // Left out only where the page has gone to another goal or was left, or a later answer is in already.
          // Asking again does not throw away the answer that is on its way: while tasks are at work the stamp
          // changes with nearly every look, and an answer slower than that would never be taken.
          if (on.current !== goal || turn < goal.taken) return
          goal.taken = turn
          setRead({ id, detail })
        },
        () => {},
      )
    }
    load()
    const timer = live ? setInterval(load, 10000) : undefined
    return () => clearInterval(timer)
  }, [id, stamp, live])
  // What was read of another goal is not this one's.
  return read?.id === id ? read.detail : undefined
}

/**
 * One goal: everything of its runs and tasks in one place, each thing said once. How it stands and what holds it
 * up, the work round by round, and beside that what has come of it: its conditions, what it cost and where that
 * went, and what the factory did. A task's own page has the rest.
 */
export function GoalPage({ id }: { id: string }) {
  const { goals, tasks, goalsLoaded } = useFactory()
  const goal = goals.find(candidate => candidate.id === id)
  const parts = tasks.filter(task => task.goal === id)
  // What only the records say is asked for again whenever the goal or one of its tasks has changed.
  const stamp = `${goal?.updated_at ?? ""} ${parts.map(task => `${task.id}:${task.status}:${task.stage}:${task.updated_at}`).join(" ")}`
  const detail = useGoal(id, stamp, goal?.status === "active")
  // Said only once the goals have been read: they arrive apart from the tasks, and may be a moment behind them.
  if (goalsLoaded && !goal) {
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
