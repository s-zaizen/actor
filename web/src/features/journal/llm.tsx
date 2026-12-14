import { TableRegion } from "@/components/page"
import { Bars, Columns } from "@/features/journal/charts"
import { Tile, count, day, share, slotLabel, took } from "@/features/journal/shared"
import type { Range } from "@/features/journal/shared"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { cost } from "@/lib/format"
import type { LlmMetrics } from "@/lib/types"

/** What Claude Code did, in numbers: the part of the page the operator comes for. */
export function Llm({ metrics, range }: { metrics: LlmMetrics; range: Range }) {
  const { totals } = metrics
  const prompt = totals.input + totals.cacheRead + totals.cacheWrite
  const all = prompt + totals.output
  const modelCost = metrics.byModel.reduce((total, entry) => total + entry.cost, 0)
  // The tools by how much they gave the model to read, and the stages whose answers said how much they were sent.
  const read = metrics.tools.filter(tool => tool.results > 0 && tool.chars > 0).sort((a, b) => b.chars - a.chars)
  const readChars = read.reduce((total, tool) => total + tool.chars, 0)
  const grown = metrics.stages.filter(stage => stage.context !== null)
  const slotName = (iso: string) => slotLabel(range, iso)
  if (totals.runs === 0) return <p className="border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{t("journal.llm.none")}</p>
  return (
    <>
      <section className="grid grid-cols-2 gap-2 @xl/page:grid-cols-3 @3xl/page:grid-cols-6">
        <Tile label={t("journal.llm.cost")} value={cost(totals.cost)} note={t("journal.llm.costNote", { tasks: totals.tasks, runs: totals.runs })} />
        <Tile label={t("journal.llm.tokens")} value={count(all)} note={t("journal.llm.tokensNote", { output: count(totals.output) })} />
        <Tile
          label={t("journal.llm.cache")}
          value={share(totals.cacheRead, prompt)}
          note={t("journal.llm.cacheNote", { read: count(totals.cacheRead), written: count(totals.cacheWrite) })}
        />
        <Tile label={t("journal.llm.turns")} value={count(totals.turns)} note={t("journal.llm.turnsNote", { answers: count(totals.answers) })} />
        <Tile
          label={t("journal.llm.tools")}
          value={count(totals.toolCalls)}
          note={t("journal.llm.toolsNote", { errors: totals.toolErrors, share: share(totals.toolErrors, totals.toolCalls) })}
        />
        <Tile label={t("journal.llm.time")} value={took(totals.seconds)} note={t("journal.llm.timeNote", { failed: totals.failedRuns })} />
      </section>

      <section className="grid gap-x-8 gap-y-6 @2xl/page:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="text-sm">{t("journal.llm.costOverTime")}</h2>
          <Columns
            label={t("journal.llm.costOverTime")}
            slots={metrics.series.map(slot => ({
              key: slot.at,
              name: slotName(slot.at),
              value: slot.cost,
              detail: t("journal.llm.slotCost", { cost: cost(slot.cost), runs: slot.runs }),
            }))}
            format={cost}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="text-sm">{t("journal.llm.tokensOverTime")}</h2>
          <Columns
            label={t("journal.llm.tokensOverTime")}
            slots={metrics.series.map(slot => ({
              key: slot.at,
              name: slotName(slot.at),
              value: slot.tokens,
              detail: t("journal.llm.slotTokens", { tokens: count(slot.tokens), runs: slot.runs }),
            }))}
            format={count}
          />
        </div>
      </section>

      <section className="grid gap-x-8 gap-y-6 @2xl/page:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="text-sm">{t("journal.llm.composition")}</h2>
          <Bars
            label={t("journal.llm.composition")}
            bars={[
              {
                label: t("journal.llm.cacheRead"),
                value: totals.cacheRead,
                detail: t("journal.llm.compositionDetail", { tokens: count(totals.cacheRead), share: share(totals.cacheRead, all) }),
              },
              {
                label: t("journal.llm.cacheWrite"),
                value: totals.cacheWrite,
                detail: t("journal.llm.compositionDetail", { tokens: count(totals.cacheWrite), share: share(totals.cacheWrite, all) }),
              },
              {
                label: t("journal.llm.input"),
                value: totals.input,
                detail: t("journal.llm.compositionDetail", { tokens: count(totals.input), share: share(totals.input, all) }),
              },
              {
                label: t("journal.llm.output"),
                value: totals.output,
                detail: t("journal.llm.compositionDetail", { tokens: count(totals.output), share: share(totals.output, all) }),
              },
            ]}
            format={count}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="text-sm">{t("journal.llm.byStageCost")}</h2>
          <Bars
            label={t("journal.llm.byStageCost")}
            bars={metrics.stages.map(stage => ({
              label: localize(stage.title),
              note: stage.repo,
              value: stage.cost,
              detail: t("journal.llm.stageDetail", {
                runs: stage.runs,
                cost: cost(stage.cost),
                each: cost(stage.cost / stage.runs),
                tokens: count(stage.tokens),
                turns: stage.turns,
                time: took(stage.seconds),
                failed: stage.failed,
              }),
            }))}
            format={cost}
          />
        </div>
      </section>

      <section className="grid gap-x-8 gap-y-6 @2xl/page:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="text-sm">{t("journal.llm.toolCalls")}</h2>
          <Bars
            label={t("journal.llm.toolCalls")}
            bars={metrics.tools.slice(0, 12).map(tool => ({
              label: tool.name,
              value: tool.calls,
              detail: t("journal.llm.toolDetail", {
                calls: tool.calls,
                errors: tool.errors,
                share: share(tool.errors, tool.calls),
                median: tool.median.toFixed(1),
                longest: took(tool.longest),
                total: took(tool.seconds),
              }),
            }))}
            format={count}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="text-sm">{t("journal.llm.toolTime")}</h2>
          <Bars
            label={t("journal.llm.toolTime")}
            bars={[...metrics.tools]
              // A tool that took no time to speak of has no bar to draw.
              .filter(tool => tool.seconds >= 1)
              .sort((a, b) => b.seconds - a.seconds)
              .slice(0, 12)
              .map(tool => ({
                label: tool.name,
                value: tool.seconds,
                detail: t("journal.llm.toolDetail", {
                  calls: tool.calls,
                  errors: tool.errors,
                  share: share(tool.errors, tool.calls),
                  median: tool.median.toFixed(1),
                  longest: took(tool.longest),
                  total: took(tool.seconds),
                }),
              }))}
            format={took}
          />
        </div>
      </section>

      {metrics.byModel.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm">{t("journal.llm.byModel")}</h2>
          <TableRegion label={t("journal.llm.byModel")}>
            <table className="w-full text-sm">
              <thead>
                <tr className="label border-b text-left [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal [&>th]:whitespace-nowrap">
                  <th>{t("journal.llm.model")}</th>
                  <th className="text-right">{t("journal.llm.input")}</th>
                  <th className="text-right">{t("journal.llm.cacheRead")}</th>
                  <th className="text-right">{t("journal.llm.cacheWrite")}</th>
                  <th className="text-right">{t("journal.llm.output")}</th>
                  <th className="text-right">{t("journal.llm.cost")}</th>
                  <th className="text-right">{t("journal.llm.costShare")}</th>
                </tr>
              </thead>
              <tbody className="divide-y tabular-nums">
                {metrics.byModel.map(entry => (
                  <tr key={entry.model} className="[&>td]:px-3 [&>td]:py-2 [&>td]:whitespace-nowrap">
                    <td className="font-mono text-xs">{entry.model}</td>
                    <td className="text-right">{count(entry.input)}</td>
                    <td className="text-right">{count(entry.cacheRead)}</td>
                    <td className="text-right">{count(entry.cacheWrite)}</td>
                    <td className="text-right">{count(entry.output)}</td>
                    <td className="text-right">{cost(entry.cost)}</td>
                    <td className="text-right">{share(entry.cost, modelCost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
          <p className="text-xs text-muted-foreground">{t("journal.llm.byModelNote")}</p>
        </section>
      )}

      {read.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm">{t("journal.llm.results")}</h2>
          <TableRegion label={t("journal.llm.results")}>
            <table className="w-full text-sm">
              <thead>
                <tr className="label border-b text-left [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal [&>th]:whitespace-nowrap">
                  <th>{t("journal.llm.tool")}</th>
                  <th className="text-right">{t("journal.llm.resultCount")}</th>
                  <th className="text-right">{t("journal.llm.chars")}</th>
                  <th className="text-right">{t("journal.llm.charsEach")}</th>
                  <th className="text-right">{t("journal.llm.charsShare")}</th>
                </tr>
              </thead>
              <tbody className="divide-y tabular-nums">
                {read.map(tool => (
                  <tr key={tool.name} className="[&>td]:px-3 [&>td]:py-2 [&>td]:whitespace-nowrap">
                    <td className="font-mono text-xs">{tool.name}</td>
                    <td className="text-right">{tool.results}</td>
                    <td className="text-right">{count(tool.chars)}</td>
                    <td className="text-right">{count(tool.chars / tool.results)}</td>
                    <td className="text-right">{share(tool.chars, readChars)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
          <p className="text-xs text-muted-foreground">{t("journal.llm.resultsNote")}</p>
        </section>
      )}

      {grown.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm">{t("journal.llm.context")}</h2>
          <TableRegion label={t("journal.llm.context")}>
            <table className="w-full text-sm">
              <thead>
                <tr className="label border-b text-left [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal [&>th]:whitespace-nowrap">
                  <th>{t("journal.week.stage")}</th>
                  <th className="text-right">{t("journal.week.runs")}</th>
                  <th className="text-right">{t("journal.llm.contextStart")}</th>
                  <th className="text-right">{t("journal.llm.contextEnd")}</th>
                  <th className="text-right">{t("journal.llm.contextPeak")}</th>
                  <th className="text-right">{t("journal.llm.subagents")}</th>
                </tr>
              </thead>
              <tbody className="divide-y tabular-nums">
                {grown.map(stage => (
                  <tr key={`${stage.repo}/${stage.id}`} className="[&>td]:px-3 [&>td]:py-2 [&>td]:whitespace-nowrap">
                    <td>
                      {localize(stage.title)} <span className="font-mono text-xs text-muted-foreground">{stage.repo}</span>
                    </td>
                    <td className="text-right">{stage.runs}</td>
                    <td className="text-right">{count(stage.context!.start)}</td>
                    <td className="text-right">{count(stage.context!.end)}</td>
                    <td className="text-right">{count(stage.context!.peak)}</td>
                    <td className="text-right">{stage.subagents === null ? "—" : `${Math.round(stage.subagents * 100)}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
          <p className="text-xs text-muted-foreground">{t("journal.llm.contextNote")}</p>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="flex items-baseline gap-2.5 text-sm">
          {t("journal.llm.tasks")}
          <span className="label tabular-nums">{metrics.tasks.length}</span>
          {metrics.models.length > 0 && <span className="ml-auto font-mono text-xs font-normal text-muted-foreground">{metrics.models.join(" · ")}</span>}
        </h2>
        <TableRegion label={t("journal.llm.tasks")}>
          <table className="w-full text-sm">
            <thead>
              <tr className="label border-b text-left [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal [&>th]:whitespace-nowrap">
                <th>{t("journal.llm.task")}</th>
                <th className="text-right">{t("journal.llm.cost")}</th>
                <th className="text-right">{t("journal.llm.tokens")}</th>
                <th className="text-right">{t("journal.llm.cache")}</th>
                <th className="text-right">{t("journal.llm.outputShort")}</th>
                <th className="text-right">{t("journal.llm.turns")}</th>
                <th className="text-right">{t("journal.llm.tools")}</th>
                <th className="text-right">{t("journal.llm.time")}</th>
              </tr>
            </thead>
            <tbody className="divide-y tabular-nums">
              {metrics.tasks.map(task => (
                <tr key={task.id} className="[&>td]:px-3 [&>td]:py-2 [&>td]:whitespace-nowrap">
                  <td className="max-w-72 !whitespace-normal">
                    <a href={href({ page: "task", id: task.id })} className="line-clamp-1 underline-offset-4 hover:underline">
                      {task.failed && <span aria-label={t("journal.level.error")} className="mr-2 inline-block size-2 bg-destructive" />}
                      {task.title}
                    </a>
                    <span className="font-mono text-xs text-muted-foreground">
                      {task.repo} · {day(task.at)} · {t("journal.llm.runs", { count: task.runs })}
                    </span>
                  </td>
                  <td className="text-right">{cost(task.cost)}</td>
                  <td className="text-right">{count(task.tokens)}</td>
                  <td className="text-right">{share(task.cacheRead, task.tokens - task.output)}</td>
                  <td className="text-right">{count(task.output)}</td>
                  <td className="text-right">{task.turns}</td>
                  <td className="text-right">{task.toolCalls}</td>
                  <td className="text-right">{took(task.seconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
        <p className="text-xs text-muted-foreground">{t("journal.llm.traces")}</p>
      </section>
    </>
  )
}
