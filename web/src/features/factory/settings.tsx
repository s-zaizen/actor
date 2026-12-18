import { useId } from "react"
import { cn } from "cn"

import { t } from "@/i18n"

/**
 * What the tabs of the factory's settings are built of, so that each reads as the others do: a field's button as
 * high as the field and as wide as every other, standing in one column at the right; and a part of a panel under a
 * line of its own.
 */

/** A field's button, as high as the field and as wide as every other, so that the buttons stand in one column. */
export const ACTION = "h-8 w-24 shrink-0"

/** One part of a panel's settings, under a line of its own, as a repository's parts are. */
export function Part({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-2.5 border-t px-4 py-4">{children}</div>
}

/** One entry of a list beside a panel: what it is, how it stands, and what stands for it, where something does. */
export interface Entry {
  key: string
  title: string
  status: string
  /** Green once set as it has to be, yellow where the operator is needed, hollow where there is nothing to set. */
  ok?: boolean
  mark?: React.ReactNode
}

/**
 * A list beside the panel of the entry chosen in it, as the repositories, the connections and the nodes are. An entry
 * shows its mark where it has one, its name and how it stands, and its state in a square at its end, apart from the
 * mark: a mark is shown as its owner made it, with nothing laid on it. `below` stands under the list.
 */
export function ListAndPanel({
  label,
  entries,
  current,
  onChoose,
  below,
  children,
}: {
  label: string
  entries: Entry[]
  current: string
  onChoose: (key: string) => void
  below?: React.ReactNode
  children: React.ReactNode
}) {
  const marked = entries.some(entry => entry.mark !== undefined)
  return (
    <div className="grid items-start gap-6 @3xl/page:grid-cols-[16rem_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-3">
        <nav aria-label={label}>
          <ul className="flex flex-col border">
            {entries.map(entry => (
              <li key={entry.key} className="border-b last:border-b-0">
                <button
                  type="button"
                  aria-current={entry.key === current ? "true" : undefined}
                  onClick={() => onChoose(entry.key)}
                  className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left hover:bg-muted/50 aria-[current]:bg-muted"
                >
                  {marked && (
                    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
                      {entry.mark}
                    </span>
                  )}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">{entry.title}</span>
                    <span className="truncate text-xs text-muted-foreground">{entry.status}</span>
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      "size-2 shrink-0",
                      entry.ok === undefined ? "border border-foreground/40" : entry.ok ? "bg-added" : "border border-foreground/60 bg-highlight",
                    )}
                  />
                  {entry.ok === false && <span className="sr-only">{t("common.attention")}</span>}
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {below}
      </div>
      {children}
    </div>
  )
}

/** The panel of the entry chosen: its name and how it stands, over its parts. Keyed by the entry where it is used. */
export function Panel({ entry, children }: { entry: Entry; children: React.ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0 border">
      <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2 pr-2 pl-3">
        <h2 id={id} className="text-sm font-medium">
          {entry.title}
        </h2>
        <span role="status" className={cn("min-w-0 flex-1 text-xs", entry.ok === false ? "text-foreground" : "text-muted-foreground")}>
          {entry.status}
        </span>
      </div>
      {children}
    </section>
  )
}
