import { useCallback, useRef, useState } from "react"
import { cn } from "cn"

/**
 * The charts of the journal page. Each is drawn at the width it is given and answers the pointer and the
 * keyboard: a chart over time has a hairline that snaps to the nearest measurement and reads out every
 * series there; a chart of bars reads out the bar under the pointer. One series is in the accent colour,
 * what it is compared with is grey: the page never asks the reader to tell more than that apart by colour.
 */

/** The width an element has: measured when it is put on the page, and kept current as the page is resized. */
function useWidth<T extends HTMLElement>() {
  const [width, setWidth] = useState(0)
  const observer = useRef<ResizeObserver>(undefined)
  const ref = useCallback((element: T | null) => {
    observer.current?.disconnect()
    if (!element) return
    setWidth(Math.round(element.getBoundingClientRect().width))
    observer.current = new ResizeObserver(entries => setWidth(Math.round(entries[0].contentRect.width)))
    observer.current.observe(element)
  }, [])
  return [ref, width] as const
}

/** A round number at or above a value, for the top of an axis: 1, 2, 2.5 or 5 times a power of ten. */
export function ceiling(value: number): number {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  return [1, 2, 2.5, 5, 10].map(step => step * power).find(step => step >= value) ?? 10 * power
}

export interface Series {
  label: string
  /** The series the chart is about is the accent; what it is read against is the context. */
  tone: "accent" | "context"
  values: (number | null)[]
}

const STROKE = { accent: "stroke-brand", context: "stroke-foreground/45" }
const KEY = { accent: "bg-brand", context: "bg-foreground/45" }

/** Series over time on one axis, with a limit they are read against. */
export function TimeChart({
  label,
  times,
  series,
  limit,
  limitLabel,
  format,
  when,
  height = 132,
}: {
  label: string
  /** When each measurement was taken, in milliseconds, oldest first. */
  times: number[]
  series: Series[]
  /** The most there is of what is measured (all the memory, all the CPUs); the axis reaches at least this far. */
  limit: number
  limitLabel: string
  format: (value: number) => string
  /** A time as the axis and the readout say it. */
  when: (time: number) => string
  height?: number
}) {
  const [ref, width] = useWidth<HTMLDivElement>()
  const [at, setAt] = useState<number>()
  const left = 30
  const right = 12
  const top = 10
  const bottom = 22
  const inner = Math.max(1, width - left - right)
  // The axis ends just above the limit, or above what was measured where that went past it; its lines stand at round numbers.
  const top_ = Math.max(limit, ...series.flatMap(entry => entry.values.map(value => value ?? 0))) * 1.06 || 1
  const step = ceiling(top_ / 3)
  const ticks = Array.from({ length: Math.floor(top_ / step) + 1 }, (_, index) => index * step)
  const from = times[0] ?? 0
  const span = Math.max(1, (times.at(-1) ?? 1) - from)
  const x = (time: number) => left + ((time - from) / span) * inner
  const y = (value: number) => top + (1 - value / top_) * (height - top - bottom)
  const path = (values: (number | null)[]) => {
    let pen = false
    return values
      .map((value, index) => {
        if (value === null) return ((pen = false), "")
        const command = `${pen ? "L" : "M"}${x(times[index]).toFixed(1)},${y(value).toFixed(1)}`
        pen = true
        return command
      })
      .join(" ")
  }
  const nearest = (clientX: number, box: DOMRect) => {
    const time = from + ((clientX - box.left - left) / inner) * span
    let best = 0
    for (let index = 1; index < times.length; index++) if (Math.abs(times[index] - time) < Math.abs(times[best] - time)) best = index
    return best
  }
  const shown = at !== undefined && at < times.length ? at : undefined
  const accent = series.find(entry => entry.tone === "accent")
  return (
    <div ref={ref} className="relative">
      {width > 0 && times.length > 1 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={label}
          tabIndex={0}
          className="block touch-none outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onPointerMove={event => setAt(nearest(event.clientX, event.currentTarget.getBoundingClientRect()))}
          onPointerLeave={() => setAt(undefined)}
          onBlur={() => setAt(undefined)}
          onKeyDown={event => {
            if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
            event.preventDefault()
            setAt(current => Math.min(times.length - 1, Math.max(0, (current ?? times.length - 1) + (event.key === "ArrowLeft" ? -1 : 1))))
          }}
        >
          {ticks.map(tick => (
            <g key={tick}>
              <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} className="stroke-border" />
              <text x={left - 8} y={y(tick) + 4} textAnchor="end" className="fill-muted-foreground font-mono text-[0.625rem] tabular-nums">
                {format(tick)}
              </text>
            </g>
          ))}
          {limit > 0 && (
            <>
              <line x1={left} x2={width - right} y1={y(limit)} y2={y(limit)} className="stroke-foreground/40" />
              <text x={width - right} y={y(limit) - 5} textAnchor="end" className="fill-muted-foreground font-mono text-[0.625rem]">
                {limitLabel}
              </text>
            </>
          )}
          {[0, 0.5, 1].map(share => (
            <text
              key={share}
              x={left + share * inner}
              y={height - 5}
              textAnchor={share === 0 ? "start" : share === 1 ? "end" : "middle"}
              className="fill-muted-foreground font-mono text-[0.625rem] tabular-nums"
            >
              {when(from + share * span)}
            </text>
          ))}
          {accent && <path d={`${path(accent.values)} L${x(times.at(-1)!)},${y(0)} L${x(times[0])},${y(0)} Z`} className="fill-brand/10" />}
          {series.map(entry => (
            <path
              key={entry.label}
              d={path(entry.values)}
              fill="none"
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
              className={STROKE[entry.tone]}
            />
          ))}
          {shown !== undefined && (
            <>
              <line x1={x(times[shown])} x2={x(times[shown])} y1={top} y2={height - bottom} className="stroke-foreground/60" />
              {series.map(entry =>
                entry.values[shown] === null ? null : (
                  <circle
                    key={entry.label}
                    cx={x(times[shown])}
                    cy={y(entry.values[shown]!)}
                    r={4}
                    strokeWidth={2}
                    className={cn("stroke-background", entry.tone === "accent" ? "fill-brand" : "fill-foreground/60")}
                  />
                ),
              )}
            </>
          )}
        </svg>
      )}
      {width > 0 && times.length <= 1 && <p className="grid h-24 place-items-center text-xs text-muted-foreground">—</p>}
      {shown !== undefined && (
        <div
          role="status"
          className="pointer-events-none absolute top-1 z-10 flex min-w-36 flex-col gap-1 border bg-popover px-2.5 py-2 text-xs shadow-sm"
          style={x(times[shown]) > width / 2 ? { right: width - x(times[shown]) + 10 } : { left: x(times[shown]) + 10 }}
        >
          <span className="font-mono text-[0.625rem] text-muted-foreground">{when(times[shown])}</span>
          {series.map(entry => (
            <span key={entry.label} className="flex items-center gap-2">
              <span aria-hidden className={cn("h-0.5 w-3", KEY[entry.tone])} />
              <span className="font-medium tabular-nums">{entry.values[shown] === null ? "—" : format(entry.values[shown]!)}</span>
              <span className="text-muted-foreground">{entry.label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

/** The keys of a chart with more than one series: a short stroke of each colour beside its name. */
export function Legend({ series }: { series: Pick<Series, "label" | "tone">[] }) {
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {series.map(entry => (
        <span key={entry.label} className="flex items-center gap-1.5">
          <span aria-hidden className={cn("h-0.5 w-3", KEY[entry.tone])} />
          {entry.label}
        </span>
      ))}
    </span>
  )
}

export interface Bar {
  label: string
  note?: string
  value: number
  /** What the bar reads out when it is pointed at. */
  detail: string
  /** A span the value lies in (the shortest and the longest of what the bar sums up), drawn as a thin line. */
  range?: [number, number]
}

/** Amounts side by side: a bar each from one baseline, its value at its tip. */
export function Bars({ label, bars, format }: { label: string; bars: Bar[]; format: (value: number) => string }) {
  const [at, setAt] = useState<number>()
  const top = ceiling(Math.max(0, ...bars.map(bar => bar.range?.[1] ?? bar.value)))
  const share = (value: number) => `${Math.min(100, (value / top) * 100)}%`
  return (
    <div role="list" aria-label={label} className="flex flex-col gap-2.5">
      {bars.map((bar, index) => (
        <div
          key={`${bar.label}${bar.note}`}
          role="listitem"
          tabIndex={0}
          aria-label={`${bar.label}${bar.note ? ` (${bar.note})` : ""}: ${bar.detail}`}
          className="grid grid-cols-[7.5rem_1fr] items-center gap-x-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onPointerEnter={() => setAt(index)}
          onPointerLeave={() => setAt(undefined)}
          onFocus={() => setAt(index)}
          onBlur={() => setAt(undefined)}
        >
          <span className="min-w-0 truncate text-xs">
            {bar.label}
            {bar.note && <span className="ml-1.5 font-mono text-[0.625rem] text-muted-foreground">{bar.note}</span>}
          </span>
          <span className="relative flex h-5 items-center">
            <span
              className={cn("h-3.5 rounded-r bg-brand transition-opacity", at !== undefined && at !== index && "opacity-40")}
              style={{ width: share(bar.value), minWidth: bar.value > 0 ? 2 : 0 }}
            />
            {bar.range && (
              <span
                aria-hidden
                className="absolute h-px bg-foreground/60"
                style={{ left: share(bar.range[0]), width: `calc(${share(bar.range[1])} - ${share(bar.range[0])})` }}
              />
            )}
            <span
              className="ml-2 shrink-0 font-mono text-xs whitespace-nowrap text-muted-foreground tabular-nums"
              style={bar.range ? { position: "absolute", left: `calc(${share(bar.range[1])} + 0px)` } : undefined}
            >
              {format(bar.value)}
            </span>
          </span>
        </div>
      ))}
      <p role="status" className="min-h-4 border-t pt-2 text-xs text-muted-foreground">
        {at !== undefined && bars[at] ? (
          <>
            <span className="font-medium text-foreground">{bars[at].label}</span> {bars[at].detail}
          </>
        ) : (
          " "
        )}
      </p>
    </div>
  )
}

/** One amount per slot of time as columns, the first and the last slot named under them and each read out when pointed at. */
export function Columns({
  label,
  slots,
  format,
}: {
  label: string
  slots: { key: string; name: string; value: number; detail: string }[]
  format: (value: number) => string
}) {
  const [at, setAt] = useState<number>()
  const top = ceiling(Math.max(0, ...slots.map(slot => slot.value)))
  return (
    <div className="flex flex-col gap-1.5">
      <div role="list" aria-label={label} className="relative flex h-28 items-end gap-[2px] border-b border-foreground/40">
        <span aria-hidden className="absolute top-0 left-0 font-mono text-[0.625rem] text-muted-foreground tabular-nums">
          {format(top)}
        </span>
        {slots.map((slot, index) => (
          <div
            key={slot.key}
            role="listitem"
            tabIndex={0}
            aria-label={`${slot.name}: ${slot.detail}`}
            className="group flex h-full min-w-0 flex-1 items-end justify-center outline-none"
            onPointerEnter={() => setAt(index)}
            onPointerLeave={() => setAt(undefined)}
            onFocus={() => setAt(index)}
            onBlur={() => setAt(undefined)}
          >
            <span
              className={cn(
                "w-full max-w-6 rounded-t bg-brand transition-opacity group-focus-visible:ring-2 group-focus-visible:ring-ring",
                at !== undefined && at !== index && "opacity-40",
              )}
              style={{ height: `${(slot.value / top) * 100}%`, minHeight: slot.value > 0 ? 2 : 0 }}
            />
          </div>
        ))}
      </div>
      <div aria-hidden className="flex justify-between font-mono text-[0.625rem] text-muted-foreground tabular-nums">
        <span>{slots[0]?.name}</span>
        <span>{slots.at(-1)?.name}</span>
      </div>
      <p role="status" className="min-h-4 text-xs text-muted-foreground">
        {at !== undefined && slots[at] ? (
          <>
            <span className="font-medium text-foreground tabular-nums">{slots[at].name}</span> {slots[at].detail}
          </>
        ) : (
          " "
        )}
      </p>
    </div>
  )
}
