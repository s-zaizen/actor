import { useId, useState } from "react"
import { cn } from "cn"

import { HeldMark } from "@/features/goal/work"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { clock, duration } from "@/lib/format"
import { useFactory } from "@/hooks/use-factory"
import { figuresOf, waitsOnOperator } from "@/lib/goals"
import type { Goal, GoalDetail, GoalPart, Task } from "@/lib/types"

type Held = GoalPart & { task: string; held: NonNullable<GoalPart["held"]> }

/**
 * How the goal stands, in words, and under them what keeps it from going on: which task waits, on what, since
 * when, and what ends the wait. It is always in its place at the head of the work, so nothing above the list
 * comes and goes while the page is read. What is seen here is not announced as it changes: the page has one
 * quiet region for that, which says a change of state once, and never the figures that tick.
 */
export function Standing({ goal, detail, parts, own, now }: { goal: Goal; detail: GoalDetail; parts: Task[]; own: boolean; now: number }) {
  const heading = useId()
  const { goals } = useFactory()
  const figures = figuresOf(detail, parts)
  const byId = new Map(parts.map(task => [task.id, task]))
  const held = detail.parts.filter((part): part is Held => Boolean(part.task && part.held))
  const failed = parts.filter(task => !task.role && task.status === "failed").length
  // Waiting for the operator's review; one the factory will approve and merge when its turn comes waits for that turn.
  const waits = waitsOnOperator(goals)
  const inReview = parts.filter(task => !task.role && task.status === "review")
  const review = inReview.filter(waits).length
  const turn = figures.queued + inReview.length - review
  const working = Math.max(0, figures.active - held.filter(part => !part.own).length)
  const nameOf = (part: GoalPart) => (part.own ? t("goal.parts.ownRun", { round: part.round }) : (byId.get(part.task ?? "")?.title ?? part.title))
  const counts = [
    working > 0 && t("goal.standing.working", { count: working }),
    held.length > 0 && t("goal.standing.held", { count: held.length }),
    review > 0 && t("goal.standing.review", { count: review }),
    failed > 0 && t("goal.standing.failed", { count: failed }),
    turn > 0 && t("goal.standing.queued", { count: turn }),
  ].filter(Boolean)
  const lead = !own
    ? t("goal.standing.group")
    : goal.status === "done"
      ? t("goal.standing.done", { rounds: figures.round })
      : t("goal.standing.round", { round: figures.round })
  const rest =
    goal.status === "done"
      ? own && figures.conditions > 0
        ? t(figures.passed === figures.conditions ? "goal.standing.doneAll" : "goal.standing.doneSome", {
            passed: figures.passed,
            total: figures.conditions,
            merged: figures.merged,
          })
        : ""
      : [
          `${counts.length ? counts.join(t("common.list.separator")) : t("goal.standing.idle")}${t("goal.standing.end")}`,
          own && (figures.conditions === 0 ? t("goal.standing.settling") : t("goal.standing.left", { count: figures.conditions - figures.passed })),
        ]
          .filter(Boolean)
          .join("")
  // Why the goal waits or was stopped, in the factory's own words.
  const reason = goal.status !== "active" && goal.status !== "done" && goal.reason ? localize(goal.reason) : undefined
  // Said to a screen reader once whenever it changes after the page was opened, a wait that ends among the
  // changes, and not when the page opens: what was last said stays in the region until the next change.
  const state = `${goal.status} ${held.map(part => part.task).join(",")}`
  const words = [
    lead,
    rest,
    reason,
    ...held.map(part => `${nameOf(part)}: ${t("goal.standing.heldWhy", { place: localize(part.held.place), why: localize(part.held.why) })}`),
  ]
    .filter(Boolean)
    .join(" ")
  const [last, setLast] = useState(state)
  const [said, setSaid] = useState("")
  if (state !== last) {
    setLast(state)
    setSaid(words)
  }
  return (
    <section
      aria-labelledby={heading}
      className={cn(
        "flex flex-col gap-2.5",
        (held.length > 0 || reason) && "border border-foreground/60 bg-[color-mix(in_oklab,var(--highlight)_30%,var(--card))] px-4 pt-3 pb-3.5",
      )}
    >
      <h2 id={heading} className="sr-only">
        {t("goal.standing.heading")}
      </h2>
      <p className="text-sm leading-relaxed text-pretty">
        <b className="font-semibold">{lead}</b>
        {rest}
      </p>
      {reason && <p className="text-sm text-pretty">{reason}</p>}
      {held.length > 0 && (
        <ul role="list" className="flex flex-col gap-2 border-t border-foreground/25 pt-2.5">
          {held.map(part => (
            <li key={part.task} className="flex items-baseline gap-2.5 text-[0.8125rem]">
              <HeldMark />
              <span className="flex min-w-0 flex-col gap-0.5">
                <a href={href({ page: "task", id: part.task })} className="w-fit max-w-full font-medium wrap-anywhere underline underline-offset-4">
                  {nameOf(part)}
                </a>
                <span className="text-pretty text-foreground/80">
                  {t("goal.standing.heldWhy", { place: localize(part.held.place), why: localize(part.held.why) })} {t("goal.standing.heldThen")}
                  <span className="ml-2 font-mono text-[0.6875rem] whitespace-nowrap tabular-nums">
                    {t("goal.standing.since", { at: clock(part.held.since, now), time: duration(now - new Date(part.held.since).getTime()) })}
                  </span>
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="sr-only">
        {said}
      </p>
    </section>
  )
}
