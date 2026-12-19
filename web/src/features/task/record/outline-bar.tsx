import { useEffect, useRef, useState } from "react"
import { cn } from "cn"
import { ChevronsDownUpIcon, ChevronsUpDownIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import type { OutlineEntry } from "@/features/task/record/blocks"
import { localize, t } from "@/i18n"

/**
 * The part of the record that is being read: the first of the parts that cross a strip under the top edge of the
 * record's view. Each part carries its ID in `data-outline`. A part the operator went to by the bar is the one
 * being read until they scroll: a short part at the record's end never comes up to the strip.
 */
function useCurrent(viewport: React.RefObject<HTMLElement | null>, ids: string[]): [string | undefined, (id: string) => void] {
  const [crossing, setCrossing] = useState<string>()
  const [picked, setPicked] = useState<string>()
  const key = ids.join("\n")
  useEffect(() => {
    const root = viewport.current
    if (!root || !key) return
    const order = key.split("\n")
    const under = new Set<string>()
    // A strip under the heading that stays at the top. Between two parts nothing crosses it, and the part read last stays.
    const strip = new IntersectionObserver(
      entries => {
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.outline ?? ""
          if (entry.isIntersecting) under.add(id)
          else under.delete(id)
        }
        const first = order.find(id => under.has(id))
        if (first) setCrossing(first)
      },
      { root, rootMargin: "-48px 0px -85% 0px" },
    )
    for (const id of order) {
      const part = root.querySelector(`[data-outline="${CSS.escape(id)}"]`)
      if (part) strip.observe(part)
    }
    // Scrolling by hand takes the record away from the part that was gone to; the scrolling that goes there does not.
    const leave = () => setPicked(undefined)
    const BY_HAND = ["wheel", "touchmove", "keydown"] as const
    for (const type of BY_HAND) root.addEventListener(type, leave, { passive: true })
    return () => {
      strip.disconnect()
      for (const type of BY_HAND) root.removeEventListener(type, leave)
    }
  }, [viewport, key])
  return [picked && ids.includes(picked) ? picked : (crossing ?? ids[0]), setPicked]
}

/**
 * The contents of a step's record, above it: the last run's work and each section of the last report. The part being
 * read is marked; picking one goes to it. With them, one button that opens or closes every part.
 */
export function OutlineBar({
  entries,
  viewport,
  allOpen,
  onAll,
  onJump,
}: {
  entries: OutlineEntry[]
  viewport: React.RefObject<HTMLElement | null>
  allOpen: boolean
  onAll: (open: boolean) => void
  onJump: (id: string) => void
}) {
  const [current, pick] = useCurrent(
    viewport,
    entries.map(entry => entry.id),
  )
  // On a narrow pane the line scrolls; the entry being read is brought into view.
  const line = useRef<HTMLUListElement>(null)
  useEffect(() => {
    const line_ = line.current
    const entry = line_?.querySelector<HTMLElement>('[aria-current="true"]')
    // By hand, not `scrollIntoView`: that would also scroll the page behind the line.
    if (line_ && entry) line_.scrollTo({ left: entry.offsetLeft - (line_.clientWidth - entry.offsetWidth) / 2 })
  }, [current])
  return (
    <nav aria-label={t("task.outline.label")} className="shrink-0 border-b bg-card">
      <div className="mx-auto flex h-10 w-full max-w-3xl items-center gap-2 px-6">
        <ul ref={line} role="list" className="relative no-scrollbar flex h-full min-w-0 flex-1 scroll-fade-x items-stretch gap-4 overflow-x-auto">
          {entries.map(entry => (
            <li key={entry.id} className="flex shrink-0">
              <button
                type="button"
                aria-current={entry.id === current ? "true" : undefined}
                onClick={() => {
                  pick(entry.id)
                  onJump(entry.id)
                }}
                className={cn(
                  "flex cursor-pointer items-center gap-1.5 text-[0.8125rem] whitespace-nowrap text-muted-foreground outline-none",
                  "hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  // The entry being read stands on a rule and is set heavier: not told by its colour alone.
                  "aria-[current]:font-semibold aria-[current]:text-foreground aria-[current]:shadow-[inset_0_-2px_0_0_var(--foreground)]",
                  "forced-colors:aria-[current]:underline",
                )}
              >
                {(entry.attention || entry.failed) && (
                  <>
                    <span aria-hidden className={cn("size-1.5 border border-foreground/40", entry.failed ? "bg-destructive" : "bg-highlight")} />
                    <span className="sr-only">{entry.failed ? t("task.report.failedChecks") : t("task.report.attention")}</span>
                  </>
                )}
                <span className={cn(entry.empty && "opacity-60")}>{entry.title === undefined ? t("task.outline.work") : localize(entry.title)}</span>
                {entry.empty ? (
                  <span className="opacity-60">
                    <span aria-hidden>—</span>
                    <span className="sr-only">{t("task.report.none")}</span>
                  </span>
                ) : (
                  entry.count !== undefined && <span className="font-mono text-[0.6875rem] font-normal tabular-nums">{entry.count}</span>
                )}
              </button>
            </li>
          ))}
        </ul>
        {/* One button for both ways: it says what it will do, and is "expanded" once every part is open. */}
        <Button variant="ghost" size="xs" aria-expanded={allOpen} className="shrink-0 text-muted-foreground" onClick={() => onAll(!allOpen)}>
          {allOpen ? <ChevronsDownUpIcon /> : <ChevronsUpDownIcon />}
          {allOpen ? t("task.outline.closeAll") : t("task.outline.openAll")}
        </Button>
      </div>
    </nav>
  )
}
