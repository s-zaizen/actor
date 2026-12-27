import { Fragment, useId, useState } from "react"
import { ChevronRightIcon } from "lucide-react"

import { Choice } from "@/features/goal/choice"
import { localize, t } from "@/i18n"
import { cost, price, tokenCount } from "@/lib/format"
import { tokensOf } from "@/lib/goals"
import type { Account, CostLine, Tokens } from "@/lib/goals"
import type { Spent, ToolCost } from "@/lib/types"

/** A line of a sum as the page draws it: its name, a few words after it, the amount, and what of it was run again. */
interface Share {
  key: string
  name: React.ReactNode
  note?: string
  cost: number
  again: number
}

const share = (part: number, whole: number) => `${whole > 0 ? Math.round((part / whole) * 100) : 0}%`

/**
 * Lines of one sum: a name, its share of the whole as a bar, the amount, and the share in figures. The figures
 * say everything, so the bar is kept from a screen reader. What was run again is the hatched end of a bar.
 */
export function Shares({ lines, total, label }: { lines: Share[]; total: number; label: string }) {
  return (
    <ul role="list" aria-label={label} className="grid grid-cols-[minmax(0,max-content)_minmax(2.5rem,1fr)_max-content_max-content] gap-x-3.5 text-[0.8125rem]">
      {lines.map(line => (
        <li key={line.key} className="col-span-full grid min-h-7 grid-cols-subgrid items-center">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="wrap-anywhere">{line.name}</span>
            {line.note && <small className="text-[0.6875rem] whitespace-nowrap text-muted-foreground tabular-nums">{line.note}</small>}
          </span>
          <span aria-hidden className="share">
            <i style={{ "--share": total > 0 ? (line.cost - line.again) / total : 0 } as React.CSSProperties} />
            {line.again > 0 && <i className="again" style={{ "--share": line.again / total } as React.CSSProperties} />}
          </span>
          <span className="text-right font-mono text-xs tabular-nums">{cost(line.cost)}</span>
          <span className="min-w-9 text-right font-mono text-[0.6875rem] text-muted-foreground tabular-nums">{share(line.cost, total)}</span>
        </li>
      ))}
    </ul>
  )
}

/** The tokens of some runs in one line. What was written to the cache was sent fresh, and is counted with it. */
export const tokensLine = (tokens: Tokens) =>
  t("goal.cost.tokensLine", {
    input: tokenCount(tokens.input + tokens.cacheWrite),
    cached: tokenCount(tokens.cacheRead),
    output: tokenCount(tokens.output),
  })

/** What marks the part of a cost that was run again, beside the words that say so. */
export const AgainKey = () => <i aria-hidden className="again-key mr-1.5 inline-block h-2 w-3.5 shrink-0" />

/** The name of a tool as the page has it: the settings page's name, else the one the tool gave itself. */
const toolName = (line: Pick<ToolCost, "tool" | "title">) => line.title ?? line.tool ?? t("goal.cost.noTool")

/**
 * What the tools paid, a line a tool and what it asked: how many payments, what one came to, and their sum.
 * Payments that named no amount are said under their line, with the tool's own words for why.
 */
function Tools({ tools }: { tools: ToolCost[] }) {
  const heading = useId()
  return (
    <section aria-labelledby={heading} className="flex flex-col gap-1 border-t pt-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={heading} className="label">
          {t("goal.cost.toolsHeading")}
        </h3>
        <span className="font-mono text-xs tabular-nums">{cost(tools.reduce((sum, line) => sum + line.cost, 0))}</span>
      </div>
      {/* A long endpoint's name may be wider than a phone: the table scrolls in its own box, which the keyboard reaches. */}
      <div
        role="region"
        tabIndex={0}
        aria-labelledby={heading}
        className="overflow-x-auto outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <table className="w-full border-collapse text-[0.8125rem]">
          <thead className="sr-only">
            <tr>
              <th scope="col">{t("goal.cost.tool")}</th>
              <th scope="col">{t("goal.cost.asked")}</th>
              <th scope="col">{t("goal.cost.count")}</th>
              <th scope="col">{t("goal.cost.amount")}</th>
            </tr>
          </thead>
          <tbody>
            {tools.map(line => {
              const priced = line.count - line.unknown
              return (
                <Fragment key={`${line.tool} ${line.asked}`}>
                  <tr>
                    <th scope="row" className="py-1 pr-3 text-left align-baseline font-normal whitespace-nowrap">
                      {toolName(line)}
                    </th>
                    <td className="py-1 align-baseline">
                      <code className="code-text text-xs wrap-anywhere text-muted-foreground">{line.asked ?? t("goal.cost.noAsked")}</code>
                    </td>
                    <td className="py-1 pl-3.5 text-right align-baseline font-mono text-xs whitespace-nowrap tabular-nums">
                      {t("goal.cost.payments", { count: line.count })}
                      {priced > 0 && line.cost > 0 && (
                        <small className="ml-1.5 text-[0.6875rem] text-muted-foreground">{t("goal.cost.each", { price: price(line.cost / priced) })}</small>
                      )}
                    </td>
                    <td className="py-1 pl-3.5 text-right align-baseline font-mono text-xs tabular-nums">{priced > 0 ? cost(line.cost) : t("goal.none")}</td>
                  </tr>
                  {line.unknown > 0 && (
                    <tr>
                      <td colSpan={4} className="pb-1 text-xs text-muted-foreground">
                        {line.why ? t("goal.cost.unknown", { count: line.unknown, why: line.why }) : t("goal.cost.unknownPlain", { count: line.unknown })}
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

const SPLITS = ["stages", "rounds", "models"] as const
type Split = (typeof SPLITS)[number]

/** The name of a line of a goal's cost: the record's own, or the page's word for the few the record does not name. */
function nameOf(line: CostLine, tools: ToolCost[]): Pick<Share, "name" | "note"> {
  if (line.key === "tools") return { name: t("goal.cost.tools"), note: t("goal.cost.payments", { count: tools.reduce((sum, tool) => sum + tool.count, 0) }) }
  if (line.key === "other") return { name: t("goal.cost.other") }
  if (line.key.startsWith("round:")) return { name: line.key === "round:0" ? t("goal.work.byHand") : t("goal.round", { round: Number(line.key.slice(6)) }) }
  if (line.key.startsWith("tool:")) return { name: t("goal.cost.toolNamed", { tool: line.label ? localize(line.label) : t("goal.cost.noTool") }) }
  if (line.key.startsWith("model:")) return { name: line.label ? <code className="code-text text-xs">{localize(line.label)}</code> : t("goal.cost.noModel") }
  return { name: line.label ? localize(line.label) : line.key }
}

/**
 * What the goal cost, taken apart: one sum split one way at a time (by stage, by round, by model), under it what
 * the tools paid line by line, and at its foot what was run again and the tokens. It folds to its one line, which
 * says the sum and how much of the limit that is.
 */
export function Cost({ account, limit }: { account: Account; limit: number | undefined }) {
  const [open, setOpen] = useState(true)
  const [split, setSplit] = useState<Split>("stages")
  const name = useId()
  const lines = account[split].map(line => ({ key: line.key, cost: line.cost, again: line.again, ...nameOf(line, account.tools) }))
  return (
    <details className="disclosure group" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-2.5 gap-y-0.5 py-1 outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon
          aria-hidden
          className="size-3.5 shrink-0 self-center text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
        />
        <span className="text-sm group-hover:underline group-hover:underline-offset-4">{t("goal.cost.heading")}</span>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {limit ? t("goal.cost.ofLimit", { cost: cost(account.total), limit: `$${limit}`, share: share(account.total, limit) }) : cost(account.total)}
        </span>
      </summary>
      <div className="pt-1.5">
        <div className="flex flex-col gap-2.5 border bg-card px-4 py-3">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <span className="label">{t("goal.cost.split")}</span>
            <Choice
              name={name}
              legend={t("goal.cost.splitLegend")}
              value={split}
              options={SPLITS.map(value => ({ value, label: t(`goal.cost.${value}`) }))}
              onChange={setSplit}
            />
          </div>
          {account.total > 0 ? (
            <Shares
              lines={lines}
              total={account.total}
              label={t(split === "stages" ? "goal.cost.byStages" : split === "rounds" ? "goal.cost.byRounds" : "goal.cost.byModels")}
            />
          ) : (
            <p className="text-sm text-muted-foreground">{t("goal.none")}</p>
          )}
          {account.tools.length > 0 && <Tools tools={account.tools} />}
          <p className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t pt-2.5 text-xs text-muted-foreground">
            <span>
              {account.again > 0 ? (
                <>
                  <AgainKey />
                  {t("goal.cost.again", { cost: cost(account.again), share: share(account.again, account.total) })}
                </>
              ) : (
                t("goal.cost.noAgain")
              )}
            </span>
            <span>
              {t("goal.cost.tokens")} {tokensLine(account.tokens)}
            </span>
          </p>
        </div>
      </div>
    </details>
  )
}

/**
 * What one run or task cost, taken apart where it stands in the list: its stages as shares of its own cost, then
 * its tokens, the models that were asked, what of it was run again, and what its tools paid.
 */
export function PartCost({ spent, total }: { spent: Spent; total: number }) {
  const tools = spent.tools.reduce((sum, line) => sum + line.cost, 0)
  const again = spent.stages.reduce((sum, line) => sum + line.again, 0)
  const lines: Share[] = [
    ...spent.stages.filter(line => line.cost > 0).map(line => ({ key: line.stage, name: localize(line.title), cost: line.cost, again: line.again })),
    ...(tools > 0 ? [{ key: " tools", name: t("goal.cost.tools"), cost: tools, again: 0 }] : []),
    ...(spent.other > 0 ? [{ key: " other", name: t("goal.cost.other"), cost: spent.other, again: 0 }] : []),
  ]
  // The models, each with the stages that asked it where more than one was asked.
  const models = new Map<string, string[]>()
  for (const line of spent.stages) if (line.model) models.set(line.model, [...(models.get(line.model) ?? []), localize(line.title)])
  const facts: [string, React.ReactNode][] = [
    [t("goal.cost.tokens"), tokensLine(tokensOf(spent))],
    ...(models.size > 0
      ? [
          [
            t("goal.cost.model"),
            [...models].map(([model, stages], index) => (
              <Fragment key={model}>
                {index > 0 && " · "}
                <code className="code-text">
                  {models.size > 1 ? t("goal.cost.modelOf", { model, stages: stages.join(t("common.list.separator")) }) : model}
                </code>
              </Fragment>
            )),
          ] as [string, React.ReactNode],
        ]
      : []),
    ...(again > 0
      ? [
          [
            t("goal.cost.againRow"),
            <>
              <AgainKey />
              {t("goal.cost.againCost", { cost: cost(again) })}
            </>,
          ] as [string, React.ReactNode],
        ]
      : []),
    ...(spent.tools.length > 0
      ? [
          [
            t("goal.cost.tools"),
            spent.tools.map((line, index) => (
              <Fragment key={`${line.tool} ${line.asked}`}>
                {index > 0 && <br />}
                {toolName(line)} {line.asked && <code className="code-text">{line.asked}</code>}{" "}
                {t("goal.cost.toolLine", { count: line.count, cost: cost(line.cost) })}
                {line.unknown > 0 && `（${t("goal.cost.toolUnknown", { count: line.unknown })}）`}
              </Fragment>
            )),
          ] as [string, React.ReactNode],
        ]
      : []),
  ]
  return (
    <div className="flex flex-wrap items-start gap-x-8 gap-y-2 border-t border-dashed bg-muted/45 py-1.5 pr-4 pb-3.5 pl-[2.625rem]">
      {lines.length > 0 && (
        <div className="min-w-0 flex-[1_1_16rem]">
          <Shares lines={lines} total={total} label={t("goal.cost.byStages")} />
        </div>
      )}
      <dl className="flex min-w-0 flex-[1_1_13rem] flex-col gap-1.5 pt-1.5 text-xs">
        {facts.map(([term, text]) => (
          <div key={term} className="grid grid-cols-[4.25rem_minmax(0,1fr)] items-baseline gap-2">
            <dt className="label">{term}</dt>
            <dd className="wrap-anywhere text-muted-foreground tabular-nums">{text}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}
