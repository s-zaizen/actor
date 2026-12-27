import { language, t } from "@/i18n"

const formats = new Map<string, Intl.RelativeTimeFormat>()

/** The relative times of the language in use. */
function relative(): Intl.RelativeTimeFormat {
  const code = language()
  let format = formats.get(code)
  if (!format) formats.set(code, (format = new Intl.RelativeTimeFormat(code, { numeric: "auto" })))
  return format
}

export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000)
  if (Math.abs(seconds) < 60) return t("common.format.justNow")
  // The unit is chosen by the rounded count, so that 59.9 minutes are an hour and not "60 minutes".
  const steps: [Intl.RelativeTimeFormatUnit, number, number][] = [
    ["minute", 60, 60],
    ["hour", 3600, 24],
  ]
  for (const [unit, size, most] of steps) {
    const count = Math.round(seconds / size)
    if (Math.abs(count) < most) return relative().format(count, unit)
  }
  return relative().format(Math.round(seconds / 86400), "day")
}

export function duration(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return t("common.format.seconds", { seconds })
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t("common.format.minutes", { minutes, seconds: String(seconds % 60).padStart(2, "0") })
  return t("common.format.hours", { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
}

/** The time of day something happened, with the day where that was not today. */
export function clock(iso: string, now = Date.now()): string {
  const at = new Date(iso)
  const locale = language() === "ja" ? "ja-JP" : "en-US"
  const time = at.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false })
  return at.toDateString() === new Date(now).toDateString() ? time : `${at.toLocaleDateString(locale, { month: "numeric", day: "numeric" })} ${time}`
}

/** A size in bytes, in the unit a person would say it in. */
export function size(bytes: number): string {
  // The unit is chosen by the rounded figure, so that 1023.7 KB is 1 MB and not "1024 KB".
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1023.5 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1023.5 * 2 ** 20) return `${Math.round(bytes / 2 ** 20)} MB`
  const gib = bytes / 2 ** 30
  return gib < 9.95 ? `${gib.toFixed(1)} GB` : `${Math.round(gib)} GB`
}

/** The subscription is not billed per call, so this is what the API would have cost. */
export const cost = (usd: number) => `$${usd.toFixed(2)}`

/** A date as month and day, in the language of the page. */
export const shortDate = (iso: string) => new Date(iso).toLocaleDateString(language() === "ja" ? "ja-JP" : "en-US", { month: "numeric", day: "numeric" })
