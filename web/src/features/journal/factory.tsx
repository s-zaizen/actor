import { TableRegion } from "@/components/page"
import { cn } from "cn"

import { Bars } from "@/features/journal/charts"
import { Tile, day, share, span, took } from "@/features/journal/shared"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { cost } from "@/lib/format"
import type { FactoryAnalytics } from "@/lib/types"

const OUTCOME: Record<FactoryAnalytics["tasks"][number]["outcome"], string> = {
  merged: "bg-foreground/45",
  open: "bg-foreground",
  closed: "border border-foreground/40",
  review: "bg-highlight outline outline-foreground/50",
  working: "bg-brand",
  failed: "bg-destructive",
  discarded: "hatch border border-foreground/25",
}

/** How the factory is doing: what came of the requests, where the time went, what was done twice, what was lost. */
export function Factory({ analytics }: { analytics: FactoryAnalytics }) {
  const { funnel, standing, quality, time, cost: money, causes } = analytics
  if (funnel.requested === 0) return <p className="border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{t("journal.factory.none")}</p>
  const total = time.worked + time.waited
  // What the numbers point at, most telling first; each is a reading of the figures below, not a new measurement.
  const findings = [
    ...(total > 0 && time.waited / total >= 0.5
      ? [t("journal.factory.findWait", { share: share(time.waited, total), wait: span(time.waited), work: span(time.worked) })]
      : []),
    ...(money.total > 0 && money.lost / money.total >= 0.15
      ? [
          t("journal.factory.findLost", {
            share: share(money.lost, money.total),
            cost: cost(money.lost),
            count: standing.discarded + standing.failed + standing.closed,
          }),
        ]
      : []),
    ...(quality.published > 0
      ? [t("journal.factory.findFirstPass", { share: share(quality.firstPass, quality.published), passed: quality.firstPass, published: quality.published })]
      : []),
    ...(money.total > 0 && money.rework / money.total >= 0.1
      ? [t("journal.factory.findRework", { share: share(money.rework, money.total), cost: cost(money.rework) })]
      : []),
    ...(standing.review > 0 ? [t("journal.factory.findReview", { count: standing.review })] : []),
    ...(causes[0] ? [t("journal.factory.findCause", { cause: t(`journal.factory.cause.${causes[0].cause}`), count: causes[0].count })] : []),
  ]
  return (
    <>
      {findings.length > 0 && (
        <section className="flex flex-col gap-2 border bg-muted/30 px-4 py-3.5">
          <h2 className="label">{t("journal.factory.findings")}</h2>
          <ul className="flex flex-col gap-1.5 text-sm">
            {findings.map(finding => (
              <li key={finding} className="grid grid-cols-[auto_1fr] gap-x-2.5">
                <span aria-hidden className="mt-[0.4375rem] size-1.5 bg-foreground" />
                {finding}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="grid grid-cols-2 gap-2 @xl/page:grid-cols-3 @3xl/page:grid-cols-6">
        <Tile
          label={t("journal.factory.firstPass")}
          value={share(quality.firstPass, quality.published)}
          note={t("journal.factory.firstPassNote", { passed: quality.firstPass, published: quality.published })}
        />
        <Tile label={t("journal.factory.sendBacks")} value={String(quality.sendBacks)} note={t("journal.factory.sendBacksNote", { tasks: quality.sentBack })} />
        <Tile
          label={t("journal.factory.perPull")}
          value={money.perPull === null ? "—" : cost(money.perPull)}
          note={t("journal.factory.perPullNote", { merged: money.perMerged === null ? "—" : cost(money.perMerged) })}
        />
        <Tile label={t("journal.factory.rework")} value={share(money.rework, money.total)} note={cost(money.rework)} />
        <Tile label={t("journal.factory.lost")} value={share(money.lost, money.total)} note={t("journal.factory.lostNote", { cost: cost(money.lost) })} />
        <Tile label={t("journal.factory.toReview")} value={span(time.toReview)} note={t("journal.factory.toReviewNote", { wait: span(time.waitPerTask) })} />
      </section>

      <section className="grid gap-x-8 gap-y-6 @2xl/page:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="text-sm">{t("journal.factory.funnel")}</h2>
          <Bars
            label={t("journal.factory.funnel")}
            bars={(["requested", "reviewed", "published", "merged"] as const).map(step => ({
              label: t(`journal.factory.step.${step}`),
              value: funnel[step],
              detail: t("journal.factory.stepDetail", { count: funnel[step], share: share(funnel[step], funnel.requested) }),
            }))}
            format={value => String(value)}
          />
          <p className="text-xs text-muted-foreground">{t("journal.factory.standing", standing)}</p>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <h2 className="text-sm">{t("journal.factory.time")}</h2>
          <Bars
            label={t("journal.factory.time")}
            bars={[
              {
                label: t("journal.factory.worked"),
                value: time.worked,
                detail: t("journal.factory.timeDetail", { time: span(time.worked), share: share(time.worked, total) }),
              },
              {
                label: t("journal.factory.waited"),
                value: time.waited,
                detail: t("journal.factory.timeDetail", { time: span(time.waited), share: share(time.waited, total) }),
              },
            ]}
            format={span}
          />
          {causes.length > 0 && (
            <>
              <h2 className="mt-3 text-sm">{t("journal.factory.causes")}</h2>
              <Bars
                label={t("journal.factory.causes")}
                bars={causes.map(entry => ({
                  label: t(`journal.factory.cause.${entry.cause}`),
                  value: entry.count,
                  detail: t("journal.factory.causeDetail", { count: entry.count }),
                }))}
                format={value => String(value)}
              />
            </>
          )}
        </div>
      </section>

      {analytics.versions.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm">{t("journal.factory.versions")}</h2>
          <TableRegion label={t("journal.factory.versions")}>
            <table className="w-full text-sm">
              <thead>
                <tr className="label border-b text-left [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal [&>th]:whitespace-nowrap">
                  <th>{t("journal.week.stage")}</th>
                  <th>{t("journal.factory.version")}</th>
                  <th className="text-right">{t("journal.week.runs")}</th>
                  <th className="text-right">{t("journal.week.median")}</th>
                  <th className="text-right">{t("journal.factory.costEach")}</th>
                </tr>
              </thead>
              <tbody className="divide-y tabular-nums">
                {analytics.versions.map(entry => (
                  <tr
                    key={`${entry.repo}/${entry.stage}/${entry.version.instructions}/${entry.version.model}/${entry.version.effort}`}
                    className="[&>td]:px-3 [&>td]:py-2"
                  >
                    <td>
                      {localize(entry.title)} <span className="font-mono text-xs text-muted-foreground">{entry.repo}</span>
                    </td>
                    <td className="font-mono text-xs">
                      {entry.version.instructions} · {entry.version.model ?? "—"} · {entry.version.effort ?? "—"}
                    </td>
                    <td className="text-right">{entry.runs}</td>
                    <td className="text-right">{took(entry.seconds)}</td>
                    <td className="text-right">{cost(entry.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableRegion>
          <p className="text-xs text-muted-foreground">{t("journal.factory.versionsNote")}</p>
        </section>
      )}

      <section className="flex flex-col gap-2">
        <h2 className="flex items-baseline gap-2.5 text-sm">
          {t("journal.factory.tasks")}
          <span className="label tabular-nums">{analytics.tasks.length}</span>
        </h2>
        <TableRegion label={t("journal.factory.tasks")}>
          <table className="w-full text-sm">
            <thead>
              <tr className="label border-b text-left [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal [&>th]:whitespace-nowrap">
                <th>{t("journal.llm.task")}</th>
                <th>{t("journal.factory.outcome")}</th>
                <th className="text-right">{t("journal.factory.sendBacks")}</th>
                <th className="text-right">{t("journal.factory.worked")}</th>
                <th className="text-right">{t("journal.factory.waited")}</th>
                <th className="text-right">{t("journal.llm.cost")}</th>
                <th className="text-right">{t("journal.factory.reworkCost")}</th>
              </tr>
            </thead>
            <tbody className="divide-y tabular-nums">
              {analytics.tasks.map(task => (
                <tr key={task.id} className="[&>td]:px-3 [&>td]:py-2 [&>td]:whitespace-nowrap">
                  <td className="max-w-72 !whitespace-normal">
                    <a href={href({ page: "task", id: task.id })} className="line-clamp-1 underline-offset-4 hover:underline">
                      {task.title}
                    </a>
                    <span className="font-mono text-xs text-muted-foreground">
                      {task.repo} · {day(task.at)}
                    </span>
                  </td>
                  <td>
                    <span className="flex items-center gap-2">
                      <span aria-hidden className={cn("size-2 shrink-0", OUTCOME[task.outcome])} />
                      {t(`journal.factory.outcomes.${task.outcome}`)}
                      {task.causes.length > 0 && (
                        <span className="text-xs text-muted-foreground">
                          {task.causes.map(cause => t(`journal.factory.cause.${cause}`)).join(t("journal.factory.separator"))}
                        </span>
                      )}
                    </span>
                  </td>
                  <td className="text-right">{task.sendBacks || "—"}</td>
                  <td className="text-right">{task.worked ? span(task.worked) : "—"}</td>
                  <td className="text-right">{task.waited ? span(task.waited) : "—"}</td>
                  <td className="text-right">{cost(task.cost)}</td>
                  <td className="text-right">{task.rework ? cost(task.rework) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      </section>
    </>
  )
}
