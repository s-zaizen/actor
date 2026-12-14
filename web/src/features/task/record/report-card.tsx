import { TableRegion } from "@/components/page"
import { cn } from "cn"
import { CheckIcon, MinusIcon, XIcon } from "lucide-react"

import { Prose } from "@/components/prose"
import type { ReportSection } from "@/features/task/record/items"
import { useRoute } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import type { Localized } from "@/i18n"

const RESULT = {
  passed: { label: () => t("task.report.result.passed"), icon: CheckIcon, tone: "text-added" },
  failed: { label: () => t("task.report.result.failed"), icon: XIcon, tone: "text-destructive" },
  skipped: { label: () => t("task.report.result.skipped"), icon: MinusIcon, tone: "text-muted-foreground" },
} as const

const none = () => <p className="text-sm text-muted-foreground">{t("task.report.none")}</p>

/** The pictures a stage took, each with what it shows; a picture opens at its full size in a tab of its own. */
function Shots({ entries }: { entries: Extract<ReportSection, { type: "images" }>["value"] }) {
  const route = useRoute()
  const task = route.page === "task" ? route.id : undefined
  return (
    <ul role="list" className="grid gap-3 sm:grid-cols-2">
      {entries.map((entry, index) => {
        const source = task && entry.name ? `/api/tasks/${task}/shots/${entry.name}` : undefined
        return (
          <li key={index} className="flex min-w-0 flex-col gap-1.5">
            {source ? (
              <a href={source} target="_blank" rel="noreferrer" className="block border bg-background">
                <img src={source} alt={localize(entry.caption)} loading="lazy" decoding="async" className="aspect-video w-full object-contain" />
              </a>
            ) : (
              <p className="code-text border border-dashed px-3 py-6 text-center text-xs break-all text-muted-foreground">
                {t("task.report.noShot", { path: entry.path })}
              </p>
            )}
            <p className="text-xs leading-relaxed text-foreground/75">{localize(entry.caption)}</p>
          </li>
        )
      })}
    </ul>
  )
}

function Body({ section }: { section: ReportSection }) {
  switch (section.type) {
    case "text": {
      const text = localize(section.value)
      return text.trim() ? <Prose>{text}</Prose> : none()
    }
    case "list":
      return section.value.length ? (
        <ul className="flex list-disc flex-col gap-1.5 pl-5 marker:text-muted-foreground">
          {section.value.map((entry, index) => (
            <li key={index} className="pl-0.5">
              <Prose>{localize(entry)}</Prose>
            </li>
          ))}
        </ul>
      ) : (
        none()
      )
    case "files":
      return section.value.length ? (
        <ul role="list" className="flex flex-col divide-y border text-sm">
          {section.value.map((entry, index) => (
            <li key={index} className="flex flex-col gap-1 px-3 py-2.5">
              <span className="code-text text-xs font-medium wrap-anywhere">{entry.path}</span>
              <Prose className="text-foreground/75">{localize(entry.change)}</Prose>
            </li>
          ))}
        </ul>
      ) : (
        none()
      )
    case "table":
      return section.value.length ? (
        <TableRegion label={localize(section.title)}>
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b bg-muted/50 text-xs text-muted-foreground">
                {section.columns.map((column, index) => (
                  <th key={index} scope="col" className="px-3 py-1.5 font-medium whitespace-nowrap">
                    {localize(column)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y">
              {section.value.map((row, index) => (
                <tr key={index} className="align-top">
                  {row.map((cell, column) => (
                    <td key={column} className={cn("px-3 py-2", column === 0 ? "font-mono text-xs break-all" : "text-muted-foreground")}>
                      {cell || "—"}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      ) : (
        none()
      )
    case "images":
      return section.value.length ? <Shots entries={section.value} /> : none()
    case "checks":
      return section.value.length ? (
        <ul role="list" className="flex flex-col divide-y border text-sm">
          {section.value.map((entry, index) => {
            const result = RESULT[entry.result] ?? RESULT.skipped
            return (
              <li key={index} className={cn("flex flex-col gap-1.5 px-3 py-2.5", entry.result === "failed" && "bg-destructive/5")}>
                <span className="flex items-start gap-2">
                  <span className={cn("flex shrink-0 items-center gap-1 pt-px text-xs font-medium", result.tone)}>
                    <result.icon className="size-3.5" />
                    {result.label()}
                  </span>
                  {/* The command as it was run: it wraps at its spaces, and inside a word only when a word is longer than the line. */}
                  <code className="code-text min-w-0 flex-1 text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-foreground/90">{entry.command}</code>
                </span>
                {localize(entry.detail) && <Prose className="text-foreground/75">{localize(entry.detail)}</Prose>}
              </li>
            )
          })}
        </ul>
      ) : (
        none()
      )
  }
}

/** A step's closing report: the same sections in the same order every time. */
export function ReportCard({ title, sections, className }: { title: Localized; sections: ReportSection[]; className?: string }) {
  const failed = sections.some(section => section.type === "checks" && section.value.some(entry => entry.result === "failed"))
  return (
    <article className={cn("border bg-muted/30", failed && "border-destructive/40", className)}>
      <header className="flex items-center gap-2 border-b px-4 py-2">
        <h3 className="label text-foreground">{t("task.report.heading", { title: localize(title) })}</h3>
        {failed && <span className="label ml-auto text-destructive normal-case">{t("task.report.failedChecks")}</span>}
      </header>
      <dl className="flex flex-col divide-y">
        {sections.map((section, index) => (
          <div key={index} className="flex flex-col gap-2 px-4 py-3.5">
            <dt className="text-[0.8125rem] font-semibold text-foreground">{localize(section.title)}</dt>
            <dd>
              <Body section={section} />
            </dd>
          </div>
        ))}
      </dl>
    </article>
  )
}
