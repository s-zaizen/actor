import { useId, useState } from "react"
import { CheckIcon, MinusIcon, XIcon } from "lucide-react"
import { cn } from "cn"

import { Choice } from "@/features/goal/choice"
import { t } from "@/i18n"
import { conditionParts } from "@/lib/goals"
import type { GoalDetail } from "@/lib/types"

const MARK = {
  passed: { icon: CheckIcon, tone: "text-added", label: () => t("goal.conditions.passed") },
  failed: { icon: XIcon, tone: "text-destructive", label: () => t("goal.conditions.failed") },
  skipped: { icon: MinusIcon, tone: "text-muted-foreground", label: () => t("goal.conditions.skipped") },
}

type Show = "unmet" | "all"

/**
 * The conditions with what each round found of them, a column a round. While some do not hold, those are what is
 * shown, and the rest by a switch; one that holds takes one line, which opens to its whole wording and its check.
 * A line that is cut is cut by the browser, with an ellipsis, and takes no more room than the table has for it.
 */
export function Conditions({ detail }: { detail: GoalDetail }) {
  const name = useId()
  const caption = useId()
  const met = (condition: GoalDetail["conditions"][number]) => condition.results.at(-1) === "passed"
  const unmet = detail.conditions.filter(condition => !met(condition)).length
  const [chosen, setChosen] = useState<Show>()
  // Before any round has looked there is nothing to tell apart; once all hold, all are shown.
  const looked = detail.rounds.length > 0
  const show: Show = !looked || unmet === 0 ? "all" : (chosen ?? "unmet")
  const shown = detail.conditions.filter(condition => show === "all" || !met(condition))
  return (
    <section className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <h2 id={caption} className="text-sm">
          {t("goal.conditions.heading")}
        </h2>
        {looked ? (
          <>
            <span className="label tabular-nums">{t("goal.score", { passed: detail.conditions.length - unmet, total: detail.conditions.length })}</span>
            <progress className="bar w-14" aria-label={t("goal.conditions.progress")} value={detail.conditions.length - unmet} max={detail.conditions.length} />
            <span className="ml-auto">
              <Choice
                name={name}
                legend={t("goal.conditions.show")}
                value={show}
                options={[
                  { value: "unmet", label: t("goal.conditions.unmet", { count: unmet }), disabled: unmet === 0 },
                  { value: "all", label: t("goal.conditions.all", { count: detail.conditions.length }) },
                ]}
                onChange={setChosen}
              />
            </span>
          </>
        ) : (
          <span className="label tabular-nums">{detail.conditions.length}</span>
        )}
      </div>
      {looked && unmet === 0 && (
        <p className="flex items-center gap-2 border bg-card px-3.5 py-2.5 text-sm">
          <CheckIcon aria-hidden className="size-3.5 shrink-0 text-added" />
          {t("goal.conditions.allMet", { count: detail.conditions.length })}
        </p>
      )}
      {/* Positioned, so that what is hidden for screen readers inside the table stays inside its scrolling box. */}
      <div className="relative overflow-x-auto border bg-card">
        <table aria-labelledby={caption} className="w-full border-collapse text-sm">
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
            {shown.map(condition => {
              const { text, check } = conditionParts(condition.text)
              const folded = looked && met(condition)
              return (
                <tr key={condition.id}>
                  <th scope="row" className={cn("px-3.5 text-left align-top font-normal", folded ? "py-2" : "py-2.5")}>
                    <span className="flex items-start gap-3">
                      <span className="label mt-0.5 w-6 shrink-0">{condition.id}</span>
                      {folded ? (
                        // Its one line asks the table for no width of its own: it takes what the column has, and is cut there.
                        <details className="group/condition min-w-0 flex-1 contain-inline-size">
                          <summary className="flex min-w-0 cursor-pointer list-none items-baseline gap-1.5 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                            <span
                              aria-hidden
                              className="size-1.5 shrink-0 -translate-y-0.5 rotate-[-45deg] border-r-[1.5px] border-b-[1.5px] border-muted-foreground group-open/condition:rotate-45"
                            />
                            <span className="min-w-0 flex-1 group-not-open/condition:truncate group-open/condition:wrap-anywhere">{text}</span>
                          </summary>
                          {check && <code className="code-text mt-0.5 block pl-3 text-xs wrap-anywhere text-muted-foreground">{check}</code>}
                        </details>
                      ) : (
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span className="wrap-anywhere">{text}</span>
                          {check && <code className="code-text text-xs wrap-anywhere text-muted-foreground">{check}</code>}
                        </span>
                      )}
                    </span>
                  </th>
                  {condition.results.map((result, index) => {
                    const { icon: Icon, tone, label } = MARK[result]
                    return (
                      <td key={index} className={cn("px-1 text-center align-top", folded ? "py-2" : "py-2.5")}>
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
    </section>
  )
}
