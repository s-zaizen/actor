import { useCallback, useState } from "react"
import { cn } from "cn"

import { Page, ViewTab, ViewTabs } from "@/components/page"
import { Tabs, TabsContent } from "@/components/ui/tabs"
import { Events } from "@/features/journal/events"
import { Factory } from "@/features/journal/factory"
import { Llm } from "@/features/journal/llm"
import { NodeCharts } from "@/features/journal/nodes"
import { Scorers } from "@/features/journal/scorers"
import { FOLD } from "@/features/journal/shared"
import type { Range } from "@/features/journal/shared"
import { usePolling } from "@/hooks/use-polling"
import { t } from "@/i18n"
import { api } from "@/lib/api"
import type { FactoryAnalytics, LlmMetrics, LogEntry, Scores, Telemetry } from "@/lib/types"

/** As many lines of the journal as the server hands out at a time. */
const PAGE = 200

/** What Claude Code did in the factory's tasks, in numbers; under them, folded, the factory's own journal and its nodes. */
export function JournalPage() {
  const [metrics, setMetrics] = useState<LlmMetrics>()
  const [analytics, setAnalytics] = useState<FactoryAnalytics>()
  const [scores, setScores] = useState<Scores>()
  const [view, setView] = useState<"factory" | "llm">("factory")
  const [entries, setEntries] = useState<LogEntry[]>()
  // Whether there are older lines than the ones read: a full page came back. Not known before the first reading.
  const [older, setOlder] = useState<boolean>()
  const [telemetry, setTelemetry] = useState<Telemetry>()
  const [errors, setErrors] = useState(false)
  const [range, setRange] = useState<Range>("7d")
  const [failed, setFailed] = useState<string>()
  const load = useCallback(() => {
    api.llm(range).then(
      next => (setMetrics(next), setFailed(undefined)),
      cause => setFailed((cause as Error).message),
    )
    api.factoryAnalytics(range).then(setAnalytics, () => undefined)
    api.scores().then(setScores, () => undefined)
    api.journal(errors ? "error" : undefined).then(
      // Only the newest lines are read again: the older ones the operator asked for with "more" stay under them.
      next => {
        setOlder(known => known ?? next.entries.length >= PAGE)
        setEntries(current => {
          const oldest = next.entries.at(-1)?.seq
          return oldest === undefined ? next.entries : [...next.entries, ...(current ?? []).filter(entry => entry.seq < oldest)]
        })
      },
      () => undefined,
    )
    api.telemetry(range).then(setTelemetry, () => undefined)
  }, [errors, range])
  usePolling(load, 15000, { hiddenMs: 120000 })

  const more = () => {
    const before = entries?.at(-1)?.seq
    if (before)
      void api.journal(errors ? "error" : undefined, before).then(next => {
        setOlder(next.entries.length >= PAGE)
        setEntries(current => [...(current ?? []), ...next.entries])
      })
  }
  return (
    <Page wide>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-2">
          <h1 tabIndex={-1} className="text-3xl">
            {t("journal.title")}
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">{t("journal.lead")}</p>
        </div>
        <div role="group" aria-label={t("journal.range.label")} className="flex gap-1.5">
          {(["24h", "7d", "14d"] as const).map(option => (
            <button
              key={option}
              type="button"
              aria-pressed={range === option}
              onClick={() => setRange(option)}
              className={cn(
                "border px-3 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
                range === option
                  ? "border-foreground bg-foreground text-background forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]"
                  : "hover:bg-muted",
              )}
            >
              {t(`journal.range.${option}`)}
            </button>
          ))}
        </div>
      </div>

      <Tabs value={view} onValueChange={next => setView(next as typeof view)} className="gap-10">
        <ViewTabs label={t("journal.views.label")}>
          {(["factory", "llm"] as const).map(option => (
            <ViewTab key={option} value={option}>
              {t(`journal.views.${option}`)}
            </ViewTab>
          ))}
        </ViewTabs>
        {failed && !metrics && (
          <p role="alert" className="text-sm text-destructive">
            {failed}
          </p>
        )}
        <TabsContent value="factory" className="flex flex-col gap-10 text-base">
          {analytics && <Factory analytics={analytics} />}
          {scores && (
            <Scorers
              scores={scores}
              onRun={() => void api.runScores().then(load, cause => setFailed((cause as Error).message))}
              onStop={() => void api.stopScores().then(load, () => undefined)}
            />
          )}
        </TabsContent>
        <TabsContent value="llm" className="flex flex-col gap-10 text-base">
          {metrics && <Llm metrics={metrics} range={range} />}
        </TabsContent>
      </Tabs>

      <section className="flex flex-col gap-3 border-t pt-6">
        <details>
          <summary className={FOLD}>{t("journal.log.title")}</summary>
          <Events
            entries={entries}
            errors={errors}
            older={older ?? false}
            onErrors={only => (setEntries(undefined), setOlder(undefined), setErrors(only))}
            onMore={more}
          />
        </details>
        {telemetry && Object.keys(telemetry.nodes).length > 0 && (
          <details>
            <summary className={FOLD}>{t("journal.nodes.title")}</summary>
            <ul className="mt-3 flex flex-col divide-y border">
              {Object.entries(telemetry.nodes).map(([node, samples]) => (
                <NodeCharts key={node} node={node} samples={samples} range={range} />
              ))}
            </ul>
          </details>
        )}
      </section>
    </Page>
  )
}
