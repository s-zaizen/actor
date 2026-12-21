import { cn } from "cn"

import { clock, day } from "@/features/journal/shared"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import type { LogEntry } from "@/lib/types"

const LEVEL: Record<LogEntry["level"], string> = {
  info: "border border-foreground/40",
  warn: "bg-highlight outline outline-foreground/50",
  error: "bg-destructive",
}

/** What happened in the factory, line by line: kept below the figures, for when a number needs its story. */
export function Events({
  entries,
  errors,
  older,
  onErrors,
  onMore,
}: {
  entries: LogEntry[] | undefined
  errors: boolean
  /** Whether there are older lines to ask for. */
  older: boolean
  onErrors: (only: boolean) => void
  onMore: () => void
}) {
  return (
    <div className="flex flex-col gap-2 pt-3">
      <div className="flex gap-1.5">
        {[false, true].map(only => (
          <button
            key={String(only)}
            type="button"
            aria-pressed={errors === only}
            onClick={() => onErrors(only)}
            className={cn(
              "border px-2.5 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
              errors === only ? "border-foreground bg-foreground text-background" : "hover:bg-muted",
            )}
          >
            {only ? t("journal.log.errors") : t("journal.log.all")}
          </button>
        ))}
      </div>
      {entries?.length === 0 && <p className="border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">{t("journal.log.none")}</p>}
      {entries && entries.length > 0 && (
        <ol className="flex flex-col border">
          {entries.map((entry, index) => {
            const date = day(entry.at)
            const head = index === 0 || date !== day(entries[index - 1].at)
            const [first, ...rest] = localize(entry.text).split("\n")
            return (
              <li key={entry.seq} className="border-b last:border-b-0">
                {head && <p className="label border-b bg-muted/50 px-4 py-1.5">{date}</p>}
                <div className="grid grid-cols-[auto_auto_1fr] items-baseline gap-x-3 px-4 py-2 text-sm">
                  <span aria-hidden className={cn("size-2 self-center", LEVEL[entry.level])} />
                  <time dateTime={entry.at} className="font-mono text-xs text-muted-foreground tabular-nums">
                    {clock(entry.at)}
                  </time>
                  <div className="min-w-0">
                    <span className="sr-only">{t(`journal.level.${entry.level}`)} </span>
                    {entry.task_id ? (
                      <a href={href({ page: "task", id: entry.task_id })} className="break-words underline-offset-4 hover:underline">
                        {first}
                      </a>
                    ) : (
                      <span className="break-words">{first}</span>
                    )}
                    <span className="ml-2 font-mono text-xs text-muted-foreground">{entry.source}</span>
                    {rest.length > 0 && (
                      <details className="mt-1">
                        <summary className="w-fit cursor-pointer text-xs text-muted-foreground underline underline-offset-4">{t("journal.log.detail")}</summary>
                        <pre className="mt-1.5 overflow-x-auto bg-muted/60 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">{rest.join("\n")}</pre>
                      </details>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ol>
      )}
      {entries && older && (
        <button type="button" onClick={onMore} className="w-fit border px-3 py-1.5 text-xs hover:bg-muted">
          {t("journal.log.more")}
        </button>
      )}
    </div>
  )
}
