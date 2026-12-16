import { useEffect, useRef, useState } from "react"
import { cn } from "cn"

import { useFactory } from "@/hooks/use-factory"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { stagesOf } from "@/lib/api"
import type { Task } from "@/lib/types"
import { cost } from "@/lib/format"
import { awaitsMerge, isActive, STATUS_LABEL, statusLabel } from "@/lib/status"

const WEEK = 7 * 24 * 60 * 60 * 1000

/** A number from a text, the same for the same text (FNV-1a). */
function hash(text: string): number {
  let value = 2166136261
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619) >>> 0
  return value
}

/**
 * A task's mark: which of 25 points, five by five and mirrored left to right, are its own. It follows from
 * the task's ID alone, so a task has the same mark wherever it is drawn, and no two tasks share one.
 */
function pointsOf(id: string): number[] {
  const bits = hash(id)
  const points: number[] = []
  for (let row = 0; row < 5; row++) {
    for (let column = 0; column < 5; column++) {
      if ((bits >> (row * 3 + (column < 3 ? column : 4 - column))) & 1) points.push(row * 5 + column)
    }
  }
  // Too few points make no mark; such an ID gets a cross on top of what it has.
  return points.length > 6 ? points : [...new Set([...points, 6, 8, 12, 16, 18])].sort((a, b) => a - b)
}

type Look = "working" | "waiting" | "failed" | "out" | "shipped"

/** The mark with `share` of its points struck; the rest show faintly as what is still to come. */
function Mark({ id, look, share = 1, size }: { id: string; look: Look; share?: number; size: number }) {
  const points = pointsOf(id)
  const struck = Math.ceil(points.length * share)
  return (
    <span
      aria-hidden
      className={cn("grid", look === "waiting" && "bg-highlight outline outline-foreground/60")}
      style={{ gridTemplateColumns: `repeat(5, ${size}px)`, gridAutoRows: `${size}px`, padding: size / 3 }}
    >
      {Array.from({ length: 25 }, (_, point) => {
        const at = points.indexOf(point)
        if (at < 0) return <i key={point} />
        if (at >= struck) return <i key={point} className="bg-[radial-gradient(color-mix(in_oklch,var(--foreground)_30%,transparent)_1px,transparent_1.5px)]" />
        return (
          <i
            key={point}
            className={cn(
              look === "working" && "bg-brand",
              look === "failed" && "bg-destructive",
              look === "out" && "bg-foreground",
              look === "shipped" && "bg-foreground/45",
              look === "waiting" && "bg-highlight-foreground",
              // The point being struck now.
              look === "working" && at === struck - 1 && "mark-strike",
            )}
          />
        )
      })}
    </span>
  )
}

/** A line of text that appears a character at a time, as it would be typed. */
function Typed({ text }: { text: string }) {
  const shown = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const target = shown.current
    if (!target) return
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      target.textContent = text
      return
    }
    let count = 0
    target.textContent = ""
    const timer = setInterval(() => {
      target.textContent = text.slice(0, ++count)
      if (count >= text.length) clearInterval(timer)
    }, 26)
    return () => clearInterval(timer)
  }, [text])
  return (
    <p className="font-pixel mt-4 truncate border-t bg-background pt-3 text-[0.8125rem]">
      <span className="sr-only">{text}</span>
      <span ref={shown} aria-hidden />
      <span aria-hidden className="mark-caret">
        █
      </span>
    </p>
  )
}

/** How long something has waited, to the hour. The clock is read once a minute and the tasks more often: what began to wait since has waited no time, not less. */
const waited = (ms: number) =>
  ms < 3600e3 ? t("shell.marks.minutes", { count: Math.max(0, Math.floor(ms / 60e3)) }) : t("shell.marks.hours", { count: Math.floor(ms / 3600e3) })

const monthDay = (iso: string) => {
  const date = new Date(iso)
  return `${date.getMonth() + 1}/${date.getDate()}`
}

/**
 * The factory as its marks, in one row. A mark is struck point by point as its task passes the stages, and
 * becomes a yellow tag once it waits for the operator, the longest wait first. After what is not finished
 * comes what left as a pull request this week, in grey, with its day.
 */
export function Marks({ index, tasks }: { index: string; tasks: Task[] }) {
  const { config } = useFactory()
  const [now, setNow] = useState(Date.now)
  const [turn, setTurn] = useState(0)
  const [picked, setPicked] = useState<string>()
  const held = useRef(false)
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 60_000)
    // Left alone, the line reads out what waits for the operator, one after the other.
    const reader = setInterval(() => {
      if (!held.current) setTurn(value => value + 1)
    }, 4200)
    return () => (clearInterval(clock), clearInterval(reader))
  }, [])
  if (!config) return null

  // A task goes through its repository's stages, after the environment.
  const line = (task: Task) => [
    { id: "prepare", title: t("common.steps.prepare") },
    ...stagesOf(config, task.repo).map(stage => ({ id: stage.id, title: localize(stage.title) })),
  ]
  const stageOf = (task: Task) =>
    Math.max(
      0,
      line(task).findIndex(stage => stage.id === (task.status === "preparing" ? "prepare" : task.stage)),
    )
  const stageTitle = (task: Task) => line(task)[stageOf(task)].title
  const age = (task: Task) => now - Date.parse(task.updated_at)

  const waiting = tasks.filter(task => task.status === "review").sort((a, b) => age(b) - age(a))
  const working = tasks.filter(task => isActive(task.status))
  const failed = tasks.filter(task => task.status === "failed")
  const recent = tasks.filter(task => age(task) < WEEK)
  const shipped = recent.filter(task => task.status === "done" && task.pr_url).sort((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at))
  const open = [...waiting, ...working, ...failed]
  const all = [...open, ...shipped]

  // What is out as a pull request stands in full ink until it is merged or closed, then fades.
  const lookOf = (task: Task): Look =>
    task.status === "review" ? "waiting" : task.status === "failed" ? "failed" : task.status === "done" ? (awaitsMerge(task) ? "out" : "shipped") : "working"
  const stateOf = (task: Task) =>
    task.status === "review"
      ? t("shell.marks.waiting", { time: waited(age(task)) })
      : task.status === "running" || task.status === "preparing"
        ? t("shell.marks.working", { stage: stageTitle(task) })
        : task.status === "failed"
          ? t("shell.marks.failed", { stage: stageTitle(task) })
          : statusLabel(task)
  const chosen = all.find(task => task.id === picked) ?? (waiting.length ? waiting[turn % waiting.length] : all[0])

  const mark = (task: Task, caption: string) => (
    <a
      key={task.id}
      href={href({ page: "task", id: task.id })}
      aria-label={`${task.title} — ${stateOf(task)}`}
      className={cn(
        "font-pixel flex flex-col items-center gap-2 text-[0.6875rem] leading-none outline-none",
        chosen?.id === task.id ? "text-foreground" : "text-muted-foreground",
      )}
      onMouseEnter={() => ((held.current = true), setPicked(task.id))}
      onMouseLeave={() => ((held.current = false), setPicked(undefined))}
      onFocus={() => ((held.current = true), setPicked(task.id))}
      onBlur={() => ((held.current = false), setPicked(undefined))}
    >
      <span className={cn("relative block", task.status === "review" && "mark-hop", chosen?.id === task.id && "mark-cursor")}>
        <Mark
          id={task.id}
          look={lookOf(task)}
          size={6}
          // A queued task has no point struck yet; one at work has as many as the stages it has reached.
          share={task.status === "queued" ? 0 : lookOf(task) === "working" || lookOf(task) === "failed" ? (stageOf(task) + 1) / (line(task).length + 1) : 1}
        />
      </span>
      {caption}
    </a>
  )

  return (
    <section className="flex flex-col gap-2">
      <h2 className="flex items-baseline gap-2.5 text-sm">
        <span className="label">{index}</span>
        {t("shell.marks.title")}
        <span className="label tabular-nums">{open.length}</span>
        <span className="ml-auto font-sans text-xs font-normal tracking-normal text-muted-foreground tabular-nums">
          {t("shell.marks.week", { active: working.length, shipped: shipped.length, spent: cost(recent.reduce((sum, task) => sum + task.cost_usd, 0)) })}
        </span>
      </h2>
      <div className="dots border bg-background px-6 pt-5 pb-4">
        {all.length ? (
          <div className="flex flex-wrap gap-x-7 gap-y-6 px-1.5 pt-1.5 pb-1.5">
            {all.map(task =>
              mark(
                task,
                task.status === "review"
                  ? waited(age(task))
                  : task.status === "done"
                    ? monthDay(task.updated_at)
                    : task.status === "failed"
                      ? t("shell.marks.failedShort")
                      : task.status === "queued"
                        ? STATUS_LABEL.queued
                        : stageTitle(task),
              ),
            )}
          </div>
        ) : (
          <p className="w-fit bg-background py-3 text-xs text-muted-foreground">{t("shell.marks.none")}</p>
        )}
        {chosen && <Typed text={`▶ ${chosen.title} — ${stateOf(chosen)}`} />}
      </div>
    </section>
  )
}
