import { useState } from "react"
import { ArrowRightIcon } from "lucide-react"
import { toast } from "sonner"

import { Brand, Page, ViewTab, ViewTabs } from "@/components/page"
import { StatusIcon } from "@/components/status"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { Composer } from "@/features/tasks/composer"
import type { Kind } from "@/features/tasks/composer"
import { Compute, useNodes } from "@/features/tasks/compute"
import { Heading } from "@/features/tasks/heading"
import { heatOf, loadOf } from "@/features/tasks/load"
import { Marks } from "@/features/tasks/marks"
import { TaskRow } from "@/features/tasks/task-row"
import { useFactory } from "@/hooks/use-factory"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { cost, timeAgo } from "@/lib/format"
import { leadOf, runsItself, waitsOnOperator, workedOn } from "@/lib/goals"
import type { Goal, Task } from "@/lib/types"
import { awaitsMerge, isActive } from "@/lib/status"

const KIND_KEY = "actor.start"

function Section({ index, title, hint, tasks }: { index: string; title: string; hint?: string; tasks: Task[] }) {
  if (tasks.length === 0) return null
  return (
    <section className="flex flex-col gap-2">
      <Heading index={index} count={tasks.length} note={hint}>
        {title}
      </Heading>
      <div className="flex flex-col divide-y border">
        {tasks.map(task => (
          <TaskRow key={task.id} task={task} />
        ))}
      </div>
    </section>
  )
}

/**
 * One line of the goals: its name, where it stands (the round it is in and how many of its conditions held, round
 * by round), how its tasks stand (a square each, oldest first), what it waits for, and what its tasks cost
 * together. It leads to the task of it to look at first, and can be stopped, or let go on or ended once stopped.
 */
function GoalRow({ goal, parts }: { goal: Goal; parts: Task[] }) {
  const { refresh, goals } = useFactory()
  // The factory carries it through, or it is a group of tasks started by hand.
  const own = runsItself(parts, goal)
  // A group has a task to look at first; a goal whose only run was discarded has no task in the list at all.
  const lead = parts.length ? leadOf(parts) : undefined
  const tasks = parts.filter(task => !task.role)
  const waiting = tasks.filter(waitsOnOperator(goals)).length
  const active = tasks.filter(task => isActive(task.status)).length
  const done = tasks.filter(task => task.status === "done").length
  const spent = parts.reduce((sum, task) => sum + task.cost_usd, 0)
  const latest = parts.reduce((newest, task) => (task.updated_at > newest ? task.updated_at : newest), goal.updated_at)
  const act = (what: "stopGoal" | "resumeGoal" | "closeGoal") => void api[what](goal.id).then(refresh, cause => toast.error((cause as Error).message))
  return (
    <div className="group relative flex items-center gap-3.5 bg-background px-4 py-3 transition-colors hover:bg-muted/60">
      <StatusIcon status={!own && lead ? lead.status : goal.status === "active" ? "running" : "review"} />
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        {/* The whole line leads to the goal's own page, or for a group of tasks started by hand to the task to look at first; the buttons stand above that. */}
        <a
          href={href(own || !lead ? { page: "goal", id: goal.id } : { page: "task", id: lead.id })}
          className="w-fit max-w-full truncate text-sm font-medium after:absolute after:inset-0"
        >
          {goal.title}
        </a>
        <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
          {own && (
            <span className="text-foreground">
              {goal.rounds.length === 0
                ? t("shell.home.goalSettling")
                : `${t("shell.home.goalRound", { round: goal.rounds.length })} · ${t("shell.home.goalScore", { passed: goal.rounds.at(-1), total: goal.conditions })}`}
              {goal.rounds.length > 1 && <span className="ml-1.5 font-mono text-muted-foreground tabular-nums">{goal.rounds.join(" → ")}</span>}
            </span>
          )}
          {(tasks.length > 0 || goal.queued?.length > 0) && (
            <>
              <span aria-hidden className="flex flex-wrap gap-0.5">
                {[...tasks].reverse().map(task => (
                  <StatusIcon key={task.id} status={task.status} className="size-2 animate-none" />
                ))}
              </span>
              <span>
                {[
                  t("shell.home.goalLine", { count: tasks.length }),
                  waiting > 0 && t("shell.home.goalWaiting", { count: waiting }),
                  active > 0 && t("shell.home.goalActive", { count: active }),
                  done > 0 && t("shell.home.goalDone", { count: done }),
                  // Asked for and not started: they wait for the tasks they come after to be merged, or for their turn.
                  goal.queued?.length > 0 && t("shell.home.goalQueued", { count: goal.queued.length }),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </>
          )}
        </span>
        {own && goal.status !== "active" && goal.reason && <span className="text-xs text-pretty">{localize(goal.reason)}</span>}
      </span>
      <span className="hidden shrink-0 items-center gap-3 font-mono text-xs text-muted-foreground tabular-nums @xl/page:flex">
        <span className="border px-1.5 py-0.5">{goal.repo}</span>
        {spent > 0 && <span>{cost(spent)}</span>}
        <span className="min-w-16 text-right font-sans whitespace-nowrap">{timeAgo(latest)}</span>
      </span>
      {own && (
        <span className="relative z-10 flex shrink-0 items-center gap-1">
          {goal.status === "stopped" ? (
            <>
              <Button size="xs" variant="outline" onClick={() => act("resumeGoal")}>
                {t("shell.home.goalResume")}
              </Button>
              <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => act("closeGoal")}>
                {t("shell.home.goalClose")}
              </Button>
            </>
          ) : (
            <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={() => act("stopGoal")}>
              {t("shell.home.goalStop")}
            </Button>
          )}
        </span>
      )}
      <ArrowRightIcon className="size-3.5 shrink-0 text-muted-foreground/50 transition-[translate,color] group-hover:translate-x-0.5 group-hover:text-foreground" />
    </div>
  )
}

export function HomePage() {
  const { config, tasks, goals, loaded } = useFactory()
  const nodes = useNodes()
  // A goal or a task: the kind last started here is the one the page opens with.
  const [kind, setKind] = useState<Kind>(() => (localStorage.getItem(KIND_KEY) === "goal" ? "goal" : "task"))
  const working = workedOn(tasks, goals)
  // The parts of the page keep their numbers; with goals, which come first, each is one further on.
  const index = (place: number) => String(place + (working.length ? 1 : 0)).padStart(2, "0")
  // What waits on the operator: a goal's task that the factory will take up itself is not among it.
  const waiting = tasks.filter(waitsOnOperator(goals))
  const active = tasks.filter(task => isActive(task.status))
  const merging = tasks.filter(awaitsMerge)
  // A goal's own runs end without a pull request, round after round: they are found under their goal, not among what was finished.
  const finished = tasks.filter(task => task.status === "done" && !task.role && !awaitsMerge(task)).slice(0, 10)

  return (
    <Page>
      <Brand heat={heatOf(loadOf(nodes ?? []))} className="self-center text-4xl @xl/page:text-5xl" />
      <div className="flex flex-col gap-5">
        <div className="flex items-end justify-between gap-6">
          <h1 tabIndex={-1} className="text-3xl">
            {t("shell.home.heading")}
          </h1>
          <Compute nodes={nodes} className="hidden shrink-0 py-1.5 @xl/page:block" />
        </div>
        {config && !config.signedIn && (
          <p className="border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {t("shell.home.signedOut.before")}
            <a href="#/factory" className="underline underline-offset-4">
              {t("shell.home.signedOut.link")}
            </a>
            {t("shell.home.signedOut.after")}
          </p>
        )}
        <Tabs
          value={kind}
          onValueChange={next => {
            setKind(next as Kind)
            localStorage.setItem(KIND_KEY, next as Kind)
          }}
          className="gap-3"
        >
          <ViewTabs label={t("shell.home.kinds")}>
            {(["goal", "task"] as const).map(choice => (
              <ViewTab key={choice} value={choice} className="items-baseline gap-2">
                {t(`shell.home.${choice}`)}
                <span className="text-xs font-normal text-muted-foreground">{t(`shell.home.${choice}Note`)}</span>
              </ViewTab>
            ))}
          </ViewTabs>
          {/* One box for both: what was typed stays when the kind is changed. */}
          <TabsContent value={kind}>
            <Composer autoFocus kind={kind} />
          </TabsContent>
        </Tabs>
      </div>

      {!loaded ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : (
        <>
          {tasks.length === 0 && <p className="border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{t("shell.home.empty")}</p>}
          {working.length > 0 && (
            <section className="flex flex-col gap-2">
              <Heading index="01" count={working.length} note={t("shell.home.goalsHint")}>
                {t("shell.home.goals")}
              </Heading>
              <div className="flex flex-col divide-y border">
                {working.map(({ goal, parts }) => (
                  <GoalRow key={goal.id} goal={goal} parts={parts} />
                ))}
              </div>
            </section>
          )}
          <Section index={index(1)} title={t("shell.home.waiting")} hint={t("shell.home.waitingHint")} tasks={waiting} />
          <Section index={index(2)} title={t("shell.home.active")} tasks={active} />
          <Section index={index(3)} title={t("shell.home.merging")} hint={t("shell.home.mergingHint")} tasks={merging} />
          <Marks index={index(4)} tasks={tasks} />
          <Section index={index(5)} title={t("shell.home.finished")} tasks={finished} />
        </>
      )}
    </Page>
  )
}
