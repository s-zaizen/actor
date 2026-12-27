import { useState } from "react"
import { cn } from "cn"
import { CheckIcon, Undo2Icon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Body } from "@/features/improve/proposal"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { cost, duration } from "@/lib/format"
import type { FigureSide, Improvement } from "@/lib/types"

/**
 * Whether an approved change did what it was made for: the figure it should lower, set before and after its approval,
 * and how the factory judged it once enough tasks had come. A change found to do nothing or harm waits here for
 * the operator, who takes it out of the definition or keeps it.
 */

type Measure = NonNullable<Improvement["measure"]>

/** The figure a change is measured by, in words. */
export const metricName = (measure: Measure) =>
  t(`improve.metric.${measure.metric}`, { stage: measure.title ? localize(measure.title) : (measure.stage ?? "") })

/** A figure as it is read: dollars, a time, or a share of the tasks. */
export function figure(measure: Measure, side: FigureSide): string {
  if (side.value === null) return t("improve.effect.none")
  if (measure.metric === "stage_cost" || measure.metric === "task_cost") return cost(side.value)
  if (measure.metric === "stage_seconds") return duration(side.value * 1000)
  return `${Math.round(side.value * 100)}%`
}

/**
 * Whether a change's verdict waits for the operator: it did nothing or harm, and stands in the definition still.
 * One the factory made by itself asks nobody: the factory takes it out.
 */
export const asks = (proposal: Improvement) =>
  !proposal.own &&
  proposal.status === "approved" &&
  proposal.effect !== undefined &&
  !proposal.effect.kept &&
  (proposal.effect.verdict === "unchanged" || proposal.effect.verdict === "worse")

/** Whether a change is among those being watched: approved and not judged yet, or judged and waiting for the operator. */
export const watched = (proposal: Improvement) => proposal.status === "approved" && (proposal.watch !== undefined || asks(proposal))

/** Whose instructions a change the factory made by itself is in: said beside the change, which nobody approved. */
export function Own({ own, className }: { own: NonNullable<Improvement["own"]>; className?: string }) {
  return (
    <span className={cn("label border px-1.5 py-0.5 normal-case", className)}>
      {t("improve.own.chip", { repo: own.repo, stage: localize(own.title) || own.stage })}
    </span>
  )
}

/** How a change stands, in a word: still measured, or the verdict. Told by its words; the colour only adds to them. */
export function Verdict({ proposal }: { proposal: Improvement }) {
  const verdict = proposal.effect?.verdict
  return (
    <span
      className={cn(
        "label w-fit border px-1.5 py-0.5 whitespace-nowrap normal-case",
        verdict === "effective" && "text-added",
        verdict === "unchanged" && "border-transparent bg-highlight text-highlight-foreground",
        verdict === "worse" && "border-destructive text-destructive",
      )}
    >
      {verdict ? t(`improve.effect.verdict.${verdict}`) : t("improve.effect.watching")}
      {proposal.effect?.kept && ` · ${t("improve.effect.kept")}`}
    </span>
  )
}

/** A figure of one side under its name: the name shows where the columns have no heads, and is read out everywhere. */
function Figure({ name, value, strong }: { name: string; value: string; strong?: boolean }) {
  return (
    <span className="flex items-baseline gap-1.5 text-sm tabular-nums @2xl:justify-end">
      <span className="label @2xl:sr-only">{name}</span>
      <span className={cn(strong ? "font-medium" : "text-muted-foreground")}>{value}</span>
    </span>
  )
}

/** One watched change: what it is measured by, the figure before and after, how far the watching is, and how it stands. */
function Watched({ proposal, onDone }: { proposal: Improvement; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  const measure = proposal.measure!
  const asking = asks(proposal)
  const sides = proposal.effect ?? proposal.watch!
  const have = proposal.watch ? proposal.watch.have : proposal.effect!.after.count
  const need = proposal.watch ? proposal.watch.need : proposal.effect!.after.count
  const answer = (send: Promise<unknown>, done: string) => {
    setBusy(true)
    send.then(
      () => (toast.success(done), onDone()),
      cause => (toast.error((cause as Error).message), setBusy(false)),
    )
  }
  return (
    // The one that waits for an answer stands out by a rule at its edge, and by its buttons.
    <li className={cn("flex flex-col gap-3 px-4 py-3.5", asking && "bg-card shadow-[inset_2px_0_0_0_var(--highlight)]")}>
      <div className="grid items-center gap-x-4 gap-y-2 @2xl:grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_6rem_7.5rem]">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 className="font-sans text-sm font-medium tracking-normal">{localize(proposal.title)}</h3>
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
            {proposal.own && <Own own={proposal.own} />}
            {metricName(measure)}
          </span>
        </div>
        <Figure name={t("improve.effect.columns.before")} value={figure(measure, sides.before)} />
        <Figure name={t("improve.effect.columns.after")} value={figure(measure, sides.after)} strong={Boolean(proposal.effect)} />
        <div className="flex flex-col gap-1">
          <span className="flex items-baseline gap-1.5">
            <span className="label @2xl:sr-only">{t("improve.effect.columns.progress")}</span>
            <span className="code-text text-xs tabular-nums">{t("improve.effect.progress", { have: Math.min(have, need), need })}</span>
          </span>
          <div aria-hidden className="h-1 bg-border">
            <div className="h-full bg-foreground" style={{ width: `${need ? (Math.min(have, need) / need) * 100 : 0}%` }} />
          </div>
        </div>
        <Verdict proposal={proposal} />
      </div>
      {proposal.effect && localize(proposal.effect.finding) && <p className="max-w-prose text-sm leading-relaxed">{localize(proposal.effect.finding)}</p>}
      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <details className="min-w-0 flex-1">
          <summary className="w-fit cursor-pointer text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">
            {t("improve.effect.change")}
          </summary>
          <div className="flex flex-col gap-4 pt-4">
            <Body proposal={proposal} />
            {!asking && (
              <Button
                variant="outline"
                size="sm"
                className="w-fit"
                disabled={busy}
                onClick={() => answer(api.revertImprovement(proposal.id), t("improve.reverted"))}
              >
                <Undo2Icon />
                {t("improve.revert")}
              </Button>
            )}
          </div>
        </details>
        {asking && (
          <div className="ms-auto flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => answer(api.keepImprovement(proposal.id), t("improve.effect.keepDone"))}>
              <CheckIcon />
              {t("improve.effect.keep")}
            </Button>
            <Button size="sm" disabled={busy} onClick={() => answer(api.revertImprovement(proposal.id), t("improve.reverted"))}>
              <Undo2Icon />
              {t("improve.effect.revert")}
            </Button>
          </div>
        )}
      </div>
    </li>
  )
}

/**
 * The approved changes being watched, one a row: those that wait for the operator's answer first, then the ones
 * still measured, the furthest along first. Nothing stands here when no change is watched.
 */
export function Ledger({ proposals, onDone }: { proposals: Improvement[]; onDone: () => void }) {
  const rows = proposals.filter(watched)
  if (rows.length === 0) return null
  const far = (proposal: Improvement) => (proposal.watch ? proposal.watch.have / (proposal.watch.need || 1) : 2)
  const waiting = rows.filter(asks).length
  const need = rows.find(row => row.watch)?.watch?.need
  return (
    <section aria-labelledby="watched-heading" className="@container flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id="watched-heading" className="font-sans text-lg tracking-normal">
          {t("improve.effect.heading")}
        </h2>
        {need !== undefined && <p className="text-xs text-muted-foreground">{t("improve.effect.about", { count: need })}</p>}
        {waiting > 0 && (
          <span className="ms-auto bg-highlight px-1.5 font-mono text-xs font-medium text-highlight-foreground">
            {t("improve.effect.asks", { count: waiting })}
          </span>
        )}
      </div>
      <div className="border">
        {/* The heads of the columns, where the row has columns; narrower, each figure carries its name. */}
        <div aria-hidden className="label hidden grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_6rem_7.5rem] gap-x-4 border-b px-4 py-2 @2xl:grid">
          <span>{t("improve.effect.columns.change")}</span>
          <span className="text-right">{t("improve.effect.columns.before")}</span>
          <span className="text-right">{t("improve.effect.columns.after")}</span>
          <span>{t("improve.effect.columns.progress")}</span>
          <span>{t("improve.effect.columns.verdict")}</span>
        </div>
        <ul role="list" className="flex flex-col divide-y">
          {[...rows]
            .sort((a, b) => Number(asks(b)) - Number(asks(a)) || far(b) - far(a))
            .map(proposal => (
              <Watched key={proposal.id} proposal={proposal} onDone={onDone} />
            ))}
        </ul>
      </div>
    </section>
  )
}
