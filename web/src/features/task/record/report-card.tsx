import { TableRegion } from "@/components/page"
import { useId, useRef, useState } from "react"
import { cn } from "cn"
import { CheckIcon, ChevronRightIcon, ExternalLinkIcon, MinusIcon, XIcon } from "lucide-react"

import { Prose } from "@/components/prose"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { countOf, hasFailed, headOf, sectionId, sectionOpens } from "@/features/task/record/blocks"
import { useFold } from "@/features/task/record/folds"
import { isFilled } from "@/features/task/record/items"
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

/** The pictures a stage took, each with what it shows; a picture opens at its full size over the page. */
function Shots({ entries }: { entries: Extract<ReportSection, { type: "images" }>["value"] }) {
  const route = useRoute()
  const task = route.page === "task" ? route.id : undefined
  const dialog = useRef<HTMLDialogElement>(null)
  const [shown, setShown] = useState<{ source: string; caption: string }>()
  return (
    <>
      <ul role="list" className="grid gap-3 sm:grid-cols-2">
        {entries.map((entry, index) => {
          const source = task && entry.name ? `/api/tasks/${task}/shots/${entry.name}` : undefined
          const caption = localize(entry.caption)
          return (
            <li key={index} className="flex min-w-0 flex-col gap-1.5">
              {source ? (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-label={t("task.report.enlarge", { caption })}
                  onClick={() => {
                    setShown({ source, caption })
                    dialog.current?.showModal()
                  }}
                  className="block cursor-zoom-in border bg-background"
                >
                  <img src={source} alt={caption} loading="lazy" decoding="async" className="aspect-video w-full object-contain" />
                </button>
              ) : (
                <p className="code-text border border-dashed px-3 py-6 text-center text-xs break-all text-muted-foreground">
                  {t("task.report.noShot", { path: entry.path })}
                </p>
              )}
              <p className="text-xs leading-relaxed text-foreground/75">{caption}</p>
            </li>
          )
        })}
      </ul>
      {/* A click beside the picture closes it too: `closedby` where the browser has it, the click on the backdrop where not. */}
      <dialog
        ref={dialog}
        {...({ closedby: "any" } as object)}
        aria-label={shown?.caption}
        onClick={event => event.target === event.currentTarget && event.currentTarget.close()}
        onClose={() => setShown(undefined)}
        className="m-auto max-h-[94dvh] max-w-[min(96vw,100rem)] border bg-background p-0 text-foreground backdrop:bg-black/70"
      >
        {shown && (
          <figure className="flex max-h-[94dvh] flex-col">
            <img src={shown.source} alt={shown.caption} className="min-h-0 flex-1 object-contain" />
            <figcaption className="flex items-center gap-3 border-t px-3 py-2 text-xs">
              <span className="min-w-0 flex-1 leading-relaxed">{shown.caption}</span>
              <a
                href={shown.source}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                {t("task.report.openShot")} <ExternalLinkIcon className="size-3" />
              </a>
              <button
                type="button"
                autoFocus
                aria-label={t("common.close")}
                onClick={() => dialog.current?.close()}
                className="shrink-0 cursor-pointer p-1 text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-4" />
              </button>
            </figcaption>
          </figure>
        )}
      </dialog>
    </>
  )
}

/** A list longer than `SHOWN` and `SPARE` more shows its first `SHOWN` entries; the others open under a line that counts them. */
const SHOWN = 6
const SPARE = 2

function parted<Entry>(entries: Entry[]): [Entry[], Entry[]] {
  return entries.length > SHOWN + SPARE ? [entries.slice(0, SHOWN), entries.slice(SHOWN)] : [entries, []]
}

/** The entries a long list holds back. A `details`, so the browser's search finds what is in it and opens it. */
function Rest({ count, children }: { count: number; children: React.ReactNode }) {
  if (count === 0) return null
  return (
    <details className="group/rest mt-2.5">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon aria-hidden className="size-3.5 transition-transform group-open/rest:rotate-90" />
        {t("task.report.more", { count })}
      </summary>
      <div className="mt-2.5">{children}</div>
    </details>
  )
}

function Body({ section }: { section: ReportSection }) {
  switch (section.type) {
    case "text": {
      const text = localize(section.value)
      return text.trim() ? <Prose>{text}</Prose> : none()
    }
    case "list": {
      if (!section.value.length) return none()
      const list = (entries: typeof section.value) => (
        <ul className="flex list-disc flex-col gap-1.5 pl-5 marker:text-muted-foreground">
          {entries.map((entry, index) => (
            <li key={index} className="pl-0.5">
              <Prose>{localize(entry)}</Prose>
            </li>
          ))}
        </ul>
      )
      const [first, rest] = parted(section.value)
      return (
        <>
          {list(first)}
          <Rest count={rest.length}>{list(rest)}</Rest>
        </>
      )
    }
    case "files": {
      if (!section.value.length) return none()
      // Lines under one another, with no box of their own inside the section's.
      const list = (entries: typeof section.value) => (
        <ul role="list" className="flex flex-col divide-y text-sm">
          {entries.map((entry, index) => (
            <li key={index} className="flex flex-col gap-1 py-2.5 first:pt-0 last:pb-0">
              <span className="code-text text-xs font-medium wrap-anywhere">{entry.path}</span>
              <Prose className="text-foreground/75">{localize(entry.change)}</Prose>
            </li>
          ))}
        </ul>
      )
      const [first, rest] = parted(section.value)
      return (
        <>
          {list(first)}
          <Rest count={rest.length}>{list(rest)}</Rest>
        </>
      )
    }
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
        <ul role="list" className="-mx-4 -my-3.5 flex flex-col divide-y text-sm">
          {section.value.map((entry, index) => {
            const result = RESULT[entry.result] ?? RESULT.skipped
            return (
              <li key={index} className={cn("flex flex-col gap-1.5 px-4 py-2.5", entry.result === "failed" && "bg-destructive/5")}>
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

/** The place in the line of sections a section has, as the stations of the task's own line are numbered. */
const numberOf = (index: number) => String(index + 1).padStart(2, "0")

/**
 * One section of a report, in a box of its own: its heading stays at the top of the record while the section is
 * read, and closes the section to one line that says how it starts. An empty section is that one line already.
 */
function Section({ id, section, index, total }: { id: string; section: ReportSection; index: number; total: number }) {
  const [open, setOpen] = useFold(id, prefersClosed => sectionOpens(section, prefersClosed))
  const title = localize(section.title)
  if (!isFilled(section)) {
    return (
      <div data-outline={id} className="flex min-h-10 items-center gap-2.5 border border-dashed px-3.5 text-muted-foreground">
        <span aria-hidden className="w-3.5 shrink-0" />
        <span className="label">{numberOf(index)}</span>
        <h3 className="text-sm font-medium">{title}</h3>
        <span className="text-sm">{t("task.report.none")}</span>
      </div>
    )
  }
  const count = countOf(section)
  const failed = hasFailed(section)
  const marked = Boolean(section.attention)
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      render={<section />}
      data-outline={id}
      className={cn("border bg-card", marked && "border-foreground/40", failed && "border-destructive/50")}
    >
      <h3 className="section-head">
        <CollapsibleTrigger
          className={cn(
            "group/section flex min-h-10 w-full cursor-pointer items-center gap-2.5 bg-muted px-3.5 text-left outline-none",
            "focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-expanded:border-b",
            marked && "bg-highlight text-highlight-foreground",
          )}
        >
          <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 transition-transform group-aria-expanded/section:rotate-90" />
          <span className="label text-current opacity-70">{numberOf(index)}</span>
          <span className="shrink-0 text-sm font-semibold">{title}</span>
          {count !== undefined && <span className="label border border-current/30 px-1.5 text-current tabular-nums opacity-80">{count}</span>}
          {marked && <span className="shrink-0 text-xs">{t("task.report.attention")}</span>}
          {failed && <span className="shrink-0 text-xs font-medium text-destructive">{t("task.report.failedChecks")}</span>}
          {/* Closed, the section says how it starts. */}
          <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-normal opacity-70">{!open && headOf(section, localize)}</span>
          <span className="label shrink-0 text-current tabular-nums opacity-70">
            {index + 1} / {total}
          </span>
        </CollapsibleTrigger>
      </h3>
      <CollapsibleContent
        hiddenUntilFound
        className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-200 data-ending-style:h-0 data-starting-style:h-0"
      >
        <div className="px-4 py-3.5">
          <Body section={section} />
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/**
 * A step's closing report: the same sections in the same order every time, each in a box of its own. `id` names the
 * report among those of a record, so that the record's contents bar finds its sections.
 */
export function ReportCard({ id, title, sections, className }: { id?: string; title: Localized; sections: ReportSection[]; className?: string }) {
  const own = useId()
  const failed = sections.some(hasFailed)
  return (
    <section aria-labelledby={`${own}-title`} className={cn("flex flex-col gap-3", className)}>
      <header className="flex items-baseline gap-3">
        <h2 id={`${own}-title`} className="label text-foreground">
          {t("task.report.heading", { title: localize(title) })}
        </h2>
        <span className="label normal-case">{t("task.report.sections", { count: sections.length })}</span>
        {failed && <span className="label ml-auto text-destructive normal-case">{t("task.report.failedChecks")}</span>}
      </header>
      {sections.map((section, index) => (
        <Section key={index} id={sectionId(id ?? own, index)} section={section} index={index} total={sections.length} />
      ))}
    </section>
  )
}
