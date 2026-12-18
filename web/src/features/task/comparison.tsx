import { useCallback, useEffect, useId, useState } from "react"
import { RotateCwIcon } from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { TableRegion } from "@/components/page"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useFactory } from "@/hooks/use-factory"
import { useModels } from "@/hooks/use-models"
import { href } from "@/hooks/use-route"
import { language, localize, t } from "@/i18n"
import { api, stagesOf } from "@/lib/api"
import type { ComparedRun, Comparison, Task } from "@/lib/types"
import { EFFORTS } from "@/lib/types"
import { cost, duration } from "@/lib/format"
import { effortsOfTask, takes } from "@/lib/models"
import { isActive, statusLabel } from "@/lib/status"

/** One of the two choices a repeat is started with; the empty value leaves it to the definition. */
function Choice({
  label,
  value,
  items,
  onChange,
}: {
  label: string
  value: string
  items: { value: string; label: string; disabled?: boolean }[]
  onChange: (next: string) => void
}) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span id={id} className="label">
        {label}
      </span>
      <Select items={items} value={value} onValueChange={next => onChange((next as string) ?? "")}>
        <SelectTrigger size="sm" aria-labelledby={id} className="max-w-full min-w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {items.map(item => (
              <SelectItem key={item.value} value={item.value} disabled={item.disabled}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  )
}

/** How a run ended, in words. A repeat is discarded whatever it was worth, so one that came to the review says so. */
const outcome = (run: ComparedRun) => (run.repeat && run.status === "discarded" && run.reviewed ? t("task.compare.reviewedDiscarded") : statusLabel(run))

/**
 * The runs of the task's request side by side: the task itself and each repeat of it, the same request from
 * the same commit under another model or effort. On a repeat's page it shows the same table, for the original.
 */
export function ComparisonPanel({ task }: { task: Task }) {
  const { config, refresh } = useFactory()
  const [comparison, setComparison] = useState<Comparison>()
  // Without the list the definition's model is still there to run with.
  const { models = [] } = useModels()
  const [model, setModel] = useState("")
  const [effort, setEffort] = useState("")
  const [starting, setStarting] = useState(false)
  const load = useCallback(() => api.comparison(task.id).then(setComparison, () => {}), [task.id])
  // Read again when this task moves on, and every while as long as one of the runs is at work.
  useEffect(() => void load(), [load, task.status])
  const working = comparison?.runs.some(run => isActive(run.status)) ?? false
  useEffect(() => {
    if (!working) return
    const timer = setInterval(() => void load(), 10_000)
    return () => clearInterval(timer)
  }, [working, load])
  // The efforts every stage of the request takes on the model the repeat would run it on; an effort the model chosen does not take goes back to the definition's.
  const effortsWith = (chosen: string) => effortsOfTask(stagesOf(config, task.repo), chosen || undefined, config?.model, models)
  const chooseModel = (next: string) => {
    setModel(next)
    if (effort && !takes(effortsWith(next), effort)) setEffort("")
  }

  async function start() {
    if (!comparison || starting) return
    setStarting(true)
    try {
      await api.repeat(comparison.original, { model: model || undefined, effort: effort || undefined })
      toast.success(t("task.compare.started"))
      refresh()
      await load()
    } catch (cause) {
      toast.error((cause as Error).message)
    } finally {
      setStarting(false)
    }
  }

  const count = new Intl.NumberFormat(language(), { notation: "compact", maximumFractionDigits: 1 })
  const asDefined = (value: string | null | undefined) => t("task.compare.asDefined", { value: value ?? t("task.compare.claudeDefault") })
  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm leading-relaxed text-muted-foreground">{t("task.compare.intro")}</p>
      {comparison?.repeatable ? (
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={event => {
            event.preventDefault()
            void start()
          }}
        >
          <Choice
            label={t("task.compare.model")}
            value={model}
            onChange={chooseModel}
            items={[{ value: "", label: asDefined(config?.model) }, ...models.map(entry => ({ value: entry.id, label: entry.name }))]}
          />
          <Choice
            label={t("task.compare.effort")}
            value={effort}
            onChange={setEffort}
            items={[
              { value: "", label: asDefined(config?.effort) },
              ...EFFORTS.map(level => ({ value: level, label: level, disabled: !takes(effortsWith(model), level) })),
            ]}
          />
          <Button type="submit" size="sm" disabled={starting}>
            <RotateCwIcon /> {t("task.compare.start")}
          </Button>
        </form>
      ) : (
        comparison && <p className="text-sm text-muted-foreground">{t("task.compare.notYet")}</p>
      )}
      {comparison && (
        <TableRegion label={t("task.panel.compare")}>
          <table className="w-full text-sm">
            <thead>
              <tr className="label border-b text-left [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal [&>th]:whitespace-nowrap">
                <th>{t("task.compare.run")}</th>
                <th>{t("task.compare.model")}</th>
                <th>{t("task.compare.effort")}</th>
                <th>{t("task.compare.status")}</th>
                <th className="text-right">{t("task.compare.cost")}</th>
                <th className="text-right">{t("task.compare.time")}</th>
                <th className="text-right">{t("task.compare.turns")}</th>
                <th className="text-right">{t("task.compare.tokens")}</th>
                <th>{t("task.compare.checks")}</th>
                <th>{t("task.compare.scores")}</th>
              </tr>
            </thead>
            <tbody className="divide-y tabular-nums">
              {comparison.runs.map((run, index) => (
                <tr
                  key={run.id}
                  aria-current={run.id === task.id || undefined}
                  className="aria-[current]:bg-muted/60 [&>td]:px-3 [&>td]:py-2 [&>td]:whitespace-nowrap"
                >
                  <td>
                    <a href={href({ page: "task", id: run.id })} className="underline-offset-4 hover:underline">
                      {run.repeat ? t("task.compare.repeat", { number: index }) : t("task.compare.original")}
                    </a>{" "}
                    <span className="font-mono text-xs text-muted-foreground">{run.id}</span>
                  </td>
                  <td className="font-mono text-xs">{run.model ?? "—"}</td>
                  <td className="font-mono text-xs">{run.effort ?? "—"}</td>
                  <td className={cn(run.status === "failed" && "text-destructive")}>{outcome(run)}</td>
                  <td className="text-right">{run.cost ? cost(run.cost) : "—"}</td>
                  <td className="text-right">{run.seconds ? duration(run.seconds * 1000) : "—"}</td>
                  <td className="text-right">{run.turns || "—"}</td>
                  <td className="text-right">{run.tokens ? count.format(run.tokens) : "—"}</td>
                  <td>
                    {run.checks ? (
                      <span className={cn(run.checks.failed > 0 && "text-destructive")}>
                        {t("task.compare.checksValue", { passed: run.checks.passed, failed: run.checks.failed })}
                      </span>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>
                    {run.scores.length === 0
                      ? "—"
                      : run.scores.map(score => (
                          <span key={score.scorer} title={localize(score.reason)} className="mr-3 last:mr-0">
                            <span className="text-muted-foreground">{localize(score.title)}</span>{" "}
                            <span className={cn(score.label === "fail" && "text-destructive")}>{t(`task.compare.label.${score.label}`)}</span>
                          </span>
                        ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </div>
  )
}
