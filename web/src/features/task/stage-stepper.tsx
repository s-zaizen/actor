import { Fragment, useEffect, useRef } from "react"
import { cn } from "cn"
import { ArrowRightIcon, CheckIcon, XIcon } from "lucide-react"

import type { StageRun } from "@/features/task/record/items"
import type { Step } from "@/features/task/steps"
import { useNow } from "@/hooks/use-factory"
import { t } from "@/i18n"
import type { Task } from "@/lib/types"
import { duration } from "@/lib/format"

type StepState = "done" | "skipped" | "current" | "failed" | "waiting" | "pending"

/** actor's own steps: they leave no run of a stage behind. */
const OWN = ["prepare", "review", "publish"]

/**
 * The line a task moves down: numbered stations, and the review as a gate between them.
 * Picking a station shows its record.
 */
export function StageStepper({
  task,
  steps,
  position,
  runs,
  selected,
  onSelect,
}: {
  task: Task
  steps: Step[]
  position: number
  runs: Map<string, StageRun>
  selected: string
  onSelect: (id: string) => void
}) {
  const live = task.status === "preparing" || task.status === "running"
  const now = useNow(1000, live)

  const stateOf = (index: number): StepState => {
    // A stage the task went past without running it: the stage before found its condition for being skipped to hold.
    if (index < position) return OWN.includes(steps[index].id) || runs.has(steps[index].id) ? "done" : "skipped"
    // A discarded task stands at no step; the steps it went through show as done.
    if (index > position) return task.status === "discarded" && runs.has(steps[index].id) ? "done" : "pending"
    if (task.status === "failed") return "failed"
    return task.status === "review" ? "waiting" : "current"
  }

  // On a narrow screen the line scrolls; the step being looked at is brought into view.
  const line = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // A frame later: on the first render the steps are not laid out yet.
    const frame = requestAnimationFrame(() => {
      const line_ = line.current
      const step = line_?.querySelector<HTMLElement>('[aria-selected="true"]')
      // By hand, not `scrollIntoView`: that would also scroll the page behind the line.
      if (line_ && step) line_.scrollTo({ left: step.offsetLeft - (line_.clientWidth - step.offsetWidth) / 2 })
    })
    return () => cancelAnimationFrame(frame)
    // Again when a step gets its time: the steps before it grow wider.
  }, [selected, runs.size])

  let station = 0
  return (
    <div
      ref={line}
      role="tablist"
      aria-label={t("task.stepper.label")}
      className="relative no-scrollbar flex max-w-full scroll-fade-x items-center gap-1.5 overflow-x-auto p-0.5"
    >
      {steps.map((step, index) => {
        const state = stateOf(index)
        const gate = step.id === "review"
        const number = gate ? undefined : String(++station).padStart(2, "0")
        const run = runs.get(step.id)
        const spent = run ? (run.endedAt ?? (state === "current" ? now : run.startedAt)) - run.startedAt : 0
        // A check actor ran that found a failure in the work as it stands: its station says so wherever the task went from there.
        const broke = step.retries !== undefined && run?.broken === true && (state === "done" || state === "pending")
        // The number and the time stand back only on ink strong enough to be thinned and still read.
        const quiet = !broke && (state === "done" || state === "waiting")
        return (
          <Fragment key={step.id}>
            {index > 0 && <ArrowRightIcon aria-hidden className={cn("size-3 shrink-0", index <= position ? "text-foreground/60" : "text-border")} />}
            <button
              type="button"
              role="tab"
              aria-selected={step.id === selected}
              aria-current={state === "current" || state === "waiting" ? "step" : undefined}
              onClick={() => onSelect(step.id)}
              className={cn(
                "label flex h-7 shrink-0 cursor-pointer items-center gap-1.5 border px-2 whitespace-nowrap outline-none",
                "transition-[box-shadow,background-color,color] focus-visible:ring-2 focus-visible:ring-ring",
                // The selected station stands on a rule, as a tab does; where the browser paints its own colours and drops the shadow, it is underlined.
                "aria-selected:shadow-[0_2px_0_0_var(--foreground)] forced-colors:aria-selected:underline",
                broke && "border-destructive bg-background text-destructive hover:bg-muted",
                !broke && state === "done" && "bg-background text-foreground hover:bg-muted",
                state === "current" && "border-brand bg-brand text-brand-foreground",
                state === "waiting" && "border-foreground/60 bg-highlight text-highlight-foreground",
                state === "failed" && "border-destructive bg-destructive/10 text-destructive",
                !broke && state === "pending" && "border-dashed hover:bg-muted",
                state === "skipped" && "border-dashed text-muted-foreground line-through hover:bg-muted",
              )}
            >
              {number && <span className={cn(quiet && "opacity-60")}>{number}</span>}
              <span>{gate ? `[ ${step.title} ]` : step.title}</span>
              {!broke && state === "done" && <CheckIcon className="size-3" />}
              {(broke || state === "failed") && <XIcon className="size-3" />}
              {state === "current" && <span className="size-1.5 animate-pulse bg-brand-foreground" />}
              {/* How many of the times it may send the work back the check has used, and which run of a stage this is. */}
              {broke && (
                <span className="font-sans tracking-normal normal-case tabular-nums">
                  <span aria-hidden>
                    {run.broke} / {step.retries}
                  </span>
                  <span className="sr-only">{t("task.stepper.broke", { count: run.broke, most: step.retries })}</span>
                </span>
              )}
              {state === "current" && run && run.times > 1 && (
                <span className="font-sans tracking-normal normal-case tabular-nums">{t("task.stepper.again", { times: run.times })}</span>
              )}
              {!broke && spent >= 1000 && (
                <span className={cn("font-sans tracking-normal normal-case tabular-nums", quiet && "opacity-70")}>{duration(spent)}</span>
              )}
            </button>
          </Fragment>
        )
      })}
    </div>
  )
}
