import { t } from "@/i18n"

/** What the parts of the journal page share: the span it looks at, and how its figures are written. */

export type Range = "24h" | "7d" | "14d"

/** A time of day, to the second. */
export const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })

/** A day as the page names it: month, day and weekday. */
export const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "numeric", day: "numeric", weekday: "short" })

/** The name of a moment on a chart's axis: the time of day over a span of a day, else the date. */
export const slotLabel = (range: Range, time: number | string) =>
  range === "24h"
    ? new Date(time).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })
    : new Date(time).toLocaleDateString(undefined, { month: "numeric", day: "numeric" })

/** A length of time as m:ss, or h:mm:ss from an hour up. */
export const took = (seconds: number) => {
  const whole = Math.round(seconds)
  const pad = (value: number) => String(value).padStart(2, "0")
  return whole >= 3600
    ? `${Math.floor(whole / 3600)}:${pad(Math.floor((whole % 3600) / 60))}:${pad(whole % 60)}`
    : `${Math.floor(whole / 60)}:${pad(whole % 60)}`
}

/** A count as a person says it: 1,234 / 12.3K / 4.56M. */
export const count = (value: number) =>
  value >= 1e6 ? `${(value / 1e6).toFixed(value >= 1e7 ? 1 : 2)}M` : value >= 1e4 ? `${(value / 1e3).toFixed(1)}K` : Math.round(value).toLocaleString()

/** A part of a whole as a percentage; a dash where there is no whole. */
export const share = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : "—")

/** A figure with its name, and a line under it that says more. */
export function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 border px-4 py-3">
      <span className="label truncate">{label}</span>
      <span className="font-mono text-2xl tabular-nums">{value}</span>
      {note && <span className="truncate text-xs text-muted-foreground tabular-nums">{note}</span>}
    </div>
  )
}

/** A length of time in the largest unit that fits: 45 seconds, 12 minutes, 3.5 hours, 2.1 days. */
export const span = (seconds: number) =>
  seconds < 90
    ? t("journal.factory.seconds", { count: Math.round(seconds) })
    : seconds < 5400
      ? t("journal.factory.minutes", { count: Math.round(seconds / 60) })
      : seconds < 2 * 86400
        ? t("journal.factory.hours", { count: (seconds / 3600).toFixed(1) })
        : t("journal.factory.days", { count: (seconds / 86400).toFixed(1) })

/** The look of the line that opens a folded part. */
export const FOLD = "w-fit cursor-pointer text-sm underline-offset-4 hover:underline"
