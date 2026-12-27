import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { cn } from "cn"
import { ChevronLeftIcon, ChevronRightIcon, ExternalLinkIcon, MinusIcon, PlusIcon, XIcon } from "lucide-react"

import type { ReportSection } from "@/features/task/record/items"
import { STEPS, anchored, fitted, held, inView, nearest, stepped } from "@/features/task/record/viewer"
import type { Point, Size } from "@/features/task/record/viewer"
import { useRoute } from "@/hooks/use-route"
import { localize, t } from "@/i18n"

/**
 * The pictures a stage took of what it saw, in a viewer: one of them large, the others in a strip under it to
 * choose from. The large ones are a row that scrolls and rests at a picture, so a swipe and the arrow keys go
 * from one to the next by themselves; the buttons at its sides and the strip scroll it too. A picture can be
 * seen whole or at its own size there, and opened over the page, where it can be made larger and moved about.
 */

interface Shot {
  caption: string
  path: string
  /** Where the server has the picture; none when it did not arrive. */
  source?: string
}

/**
 * How tall the place of the large picture is: as a screen's picture is to its width, the record's column being
 * narrow or wide, and never more of the window than leaves the words under it in sight.
 */
const STAGE = "aspect-[16/10] max-h-[clamp(14rem,60dvh,34rem)] w-full"

const calm = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

/** Whether the browser says when a scroll has come to rest. */
const SAYS_END = "onscrollend" in (window as object)

/** Make a change with the picture travelling from where it was to where it is; the page around it changes at once. */
function travel(update: () => void) {
  if (calm() || !document.startViewTransition) return update()
  const root = document.documentElement
  root.classList.add("viewing")
  void document.startViewTransition(update).finished.finally(() => root.classList.remove("viewing"))
}

/** What a view that shows part of a picture takes so that dragging with a mouse moves the picture, as a finger does by itself. */
function useDrag() {
  const grip = useRef<{ pointer: number; x: number; y: number } | undefined>(undefined)
  const drop = () => void (grip.current = undefined)
  return {
    onPointerDown(event: React.PointerEvent<HTMLElement>) {
      const view = event.currentTarget
      if (event.pointerType !== "mouse" || event.button !== 0) return
      if (view.scrollWidth <= view.clientWidth && view.scrollHeight <= view.clientHeight) return
      view.setPointerCapture(event.pointerId)
      grip.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY }
    },
    onPointerMove(event: React.PointerEvent<HTMLElement>) {
      const from = grip.current
      if (from?.pointer !== event.pointerId) return
      event.currentTarget.scrollBy(from.x - event.clientX, from.y - event.clientY)
      grip.current = { ...from, x: event.clientX, y: event.clientY }
    },
    onPointerUp: drop,
    onPointerCancel: drop,
  }
}

const sizeOf = (image: HTMLImageElement): Size => ({ width: image.naturalWidth, height: image.naturalHeight })

/** A word on the picture's place: which one it is, how large. Told by its words; it only sits over the picture's margin. */
function Chip({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <span className={cn("code-text pointer-events-none absolute top-2 border bg-card/90 px-2 py-0.5 text-[0.6875rem] leading-4", className)}>{children}</span>
  )
}

const step =
  "grid size-11 cursor-pointer place-items-center border bg-card/90 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-30 disabled:hover:bg-card/90"

const pressed = (on: boolean) =>
  cn(
    "cursor-pointer border px-3 py-1.5 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
    on ? "border-foreground bg-foreground text-background forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]" : "hover:bg-muted",
  )

/**
 * A picture opened over the page: whole at first, then as large as asked, the view moved by dragging, by
 * scrolling or by the keys. While all of it shows, the arrow keys go to the picture before and after.
 */
function Large({
  shot,
  position,
  count,
  name,
  onStep,
  onClose,
}: {
  shot: Shot
  position: number
  count: number
  name: string
  onStep: (by: 1 | -1) => void
  onClose: () => void
}) {
  const view = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<number | "fit">("fit")
  const [size, setSize] = useState<Size>()
  const [box, setBox] = useState<Size>({ width: 0, height: 0 })
  const [scroll, setScroll] = useState<Point>({ x: 0, y: 0 })
  /** Where the view goes once the picture is laid out at its new size. */
  const target = useRef<Point | undefined>(undefined)
  const frame = useRef(0)
  const previous = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  const smaller = useRef<HTMLButtonElement>(null)
  const larger = useRef<HTMLButtonElement>(null)
  const drag = useDrag()
  // Another picture starts whole, whatever the one before was looked at as.
  const [seen, setSeen] = useState(shot.source)
  if (seen !== shot.source) {
    setSeen(shot.source)
    setZoom("fit")
    setSize(undefined)
    setScroll({ x: 0, y: 0 })
  }
  const scale = zoom === "fit" ? (size ? fitted(size, box) : 1) : zoom
  const part = size && zoom !== "fit" ? inView(scroll, box, { width: size.width * scale, height: size.height * scale }) : undefined

  /** Show the picture at another size. The point under `at`, or the middle of the view, stays where it is. */
  const change = (to: number | "fit", at?: Point) => {
    const node = view.current
    if (node && to !== "fit") {
      const middle = { x: node.clientWidth / 2, y: node.clientHeight / 2 }
      target.current = anchored({ x: node.scrollLeft, y: node.scrollTop }, at ?? middle, scale, to)
    }
    setZoom(to)
  }

  useLayoutEffect(() => {
    const to = target.current
    target.current = undefined
    if (to) view.current?.scrollTo(to.x, to.y)
  }, [zoom])

  useEffect(() => {
    const node = view.current
    if (!node) return
    const measure = () => setBox({ width: node.clientWidth, height: node.clientHeight })
    measure()
    const watching = new ResizeObserver(measure)
    watching.observe(node)
    return () => watching.disconnect()
  }, [])

  // A pinch, and the wheel with Ctrl or the command key held, make the picture larger or smaller under the pointer;
  // the wheel alone scrolls the view, as it does everywhere. The page's own zoom is kept off the picture, which
  // takes a listener that is not passive.
  const wheeled = useEffectEvent((event: WheelEvent) => {
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    const node = view.current
    if (!node || !size) return
    const corner = node.getBoundingClientRect()
    change(held(scale * Math.exp(-event.deltaY / 200)), { x: event.clientX - corner.left, y: event.clientY - corner.top })
  })
  useEffect(() => {
    const node = view.current
    if (!node) return
    const onWheel = (event: WheelEvent) => wheeled(event)
    node.addEventListener("wheel", onWheel, { passive: false })
    return () => node.removeEventListener("wheel", onWheel)
  }, [])

  const onScroll = () => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const node = view.current
      if (node) setScroll({ x: node.scrollLeft, y: node.scrollTop })
    })
  }

  const move = (by: 1 | -1) => {
    // A button that is about to be switched off would take the focus with it.
    if (position + by === 1 && document.activeElement === previous.current) next.current?.focus()
    if (position + by === count && document.activeElement === next.current) previous.current?.focus()
    onStep(by)
  }

  const resize = (by: 1 | -1) => {
    const to = stepped(scale, by)
    // The same of the two that change the size: the one that reaches its end hands the focus to the other.
    if (to <= STEPS[0] && document.activeElement === smaller.current) larger.current?.focus()
    if (to >= STEPS.at(-1)! && document.activeElement === larger.current) smaller.current?.focus()
    change(to)
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={event => {
        // With part of the picture out of view the arrows move the view, as they do in anything that scrolls.
        if (part || event.altKey || event.ctrlKey || event.metaKey) return
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
        event.preventDefault()
        move(event.key === "ArrowLeft" ? -1 : 1)
      }}
    >
      <div className="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b py-1 pr-1 pl-3">
        {count > 1 && <span className="label normal-case">{t("task.report.shots.position", { position, count })}</span>}
        <p className="min-w-40 flex-1 truncate text-sm">{shot.caption}</p>
        <button
          ref={smaller}
          type="button"
          aria-label={t("task.report.shots.zoomOut")}
          disabled={!size || scale <= STEPS[0]}
          onClick={() => resize(-1)}
          className={cn(step, "size-8")}
        >
          <MinusIcon className="size-4" />
        </button>
        <span className="code-text w-12 text-center text-xs tabular-nums">{t("task.report.shots.scale", { percent: Math.round(scale * 100) })}</span>
        <button
          ref={larger}
          type="button"
          aria-label={t("task.report.shots.zoomIn")}
          disabled={!size || scale >= STEPS.at(-1)!}
          onClick={() => resize(1)}
          className={cn(step, "size-8")}
        >
          <PlusIcon className="size-4" />
        </button>
        <div role="group" aria-label={t("task.report.shots.size")} className="flex gap-1.5">
          <button type="button" aria-pressed={zoom === "fit"} onClick={() => change("fit")} className={pressed(zoom === "fit")}>
            {t("task.report.shots.whole")}
          </button>
          <button type="button" aria-pressed={zoom === 1} onClick={() => change(1)} className={pressed(zoom === 1)}>
            {t("task.report.shots.actual")}
          </button>
        </div>
        {shot.source && (
          <a
            href={shot.source}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 px-1 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            {t("task.report.openShot")} <ExternalLinkIcon className="size-3" />
          </a>
        )}
        <button type="button" data-close aria-label={t("common.close")} onClick={onClose} className={cn(step, "size-8 border-transparent bg-transparent")}>
          <XIcon className="size-4" />
        </button>
      </div>
      <div className="relative min-h-0 flex-1 bg-background">
        {count > 1 && (
          <div className="pointer-events-none absolute inset-x-2 inset-y-0 z-10 flex items-center justify-between">
            <button
              ref={previous}
              type="button"
              aria-label={t("task.report.shots.previous")}
              disabled={position === 1}
              onClick={() => move(-1)}
              className={cn(step, "pointer-events-auto")}
            >
              <ChevronLeftIcon className="size-5" />
            </button>
            <button
              ref={next}
              type="button"
              aria-label={t("task.report.shots.next")}
              disabled={position === count}
              onClick={() => move(1)}
              className={cn(step, "pointer-events-auto")}
            >
              <ChevronRightIcon className="size-5" />
            </button>
          </div>
        )}
        <div
          ref={view}
          tabIndex={0}
          role="group"
          aria-label={t("task.report.shots.view")}
          onScroll={onScroll}
          {...drag}
          className={cn(
            "absolute inset-0 flex overflow-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
            part && "cursor-grab active:cursor-grabbing",
          )}
        >
          {shot.source ? (
            <img
              src={shot.source}
              alt={shot.caption}
              draggable={false}
              key={shot.source}
              onLoad={event => setSize(sizeOf(event.currentTarget))}
              style={{ viewTransitionName: name, ...(zoom === "fit" || !size ? {} : { width: size.width * zoom, height: size.height * zoom }) }}
              className={cn("m-auto block shrink-0 select-none", zoom === "fit" ? "max-h-full max-w-full object-contain" : "max-w-none")}
            />
          ) : (
            <p className="code-text m-auto max-w-prose border border-dashed px-3 py-6 text-center text-xs break-all text-muted-foreground">
              {t("task.report.noShot", { path: shot.path })}
            </p>
          )}
        </div>
        {/* The whole picture small, with the part in view framed: where one is in a picture that no longer fits. */}
        {part && (
          <div aria-hidden className="pointer-events-none absolute right-5 bottom-5 w-32 border border-muted-foreground bg-background">
            <img src={shot.source} alt="" className="block w-full" />
            <span
              className="absolute border-[1.5px] border-highlight"
              style={{ left: `${part.left * 100}%`, top: `${part.top * 100}%`, width: `${part.width * 100}%`, height: `${part.height * 100}%` }}
            />
          </div>
        )}
        <p className="pointer-events-none absolute bottom-3 left-3 border bg-card/90 px-2 py-0.5 text-xs text-muted-foreground max-sm:hidden">
          {t("task.report.shots.hint")}
        </p>
      </div>
    </div>
  )
}

export function Shots({ entries }: { entries: Extract<ReportSection, { type: "images" }>["value"] }) {
  const route = useRoute()
  const task = route.page === "task" ? route.id : undefined
  const shots: Shot[] = entries.map(entry => ({
    caption: localize(entry.caption),
    path: entry.path,
    source: task && entry.name ? `/api/tasks/${task}/shots/${entry.name}` : undefined,
  }))
  const count = shots.length
  const [chosen, setChosen] = useState(0)
  const at = Math.min(chosen, count - 1)
  const shown = shots[at]
  const [actual, setActual] = useState(false)
  const [large, setLarge] = useState(false)
  const [sizes, setSizes] = useState<Record<number, Size>>({})
  const [said, setSaid] = useState("")
  const track = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLUListElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const previous = useRef<HTMLButtonElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  /** The picture a click is on its way to while the row still scrolls there: the row's own place says nothing until it has arrived. */
  const heading = useRef<number | undefined>(undefined)
  /** The picture last told to a screen reader; the first is not told, nobody chose it. */
  const told = useRef(0)
  const latest = useRef(at)
  const frame = useRef(0)
  const settling = useRef(0)
  const drag = useDrag()
  const name = `shot-${useId().replace(/[^a-zA-Z0-9]/g, "")}`
  const size = sizes[at]

  const tell = (index: number) => {
    if (told.current === index) return
    told.current = index
    setSaid(t("task.report.shots.said", { position: index + 1, count, caption: shots[index].caption }))
  }

  /** Go to a picture: the strip and the count say so at once, and the row scrolls there. */
  const go = (to: number) => {
    const index = Math.min(count - 1, Math.max(0, to))
    if (index === at) return
    // A button that is about to be switched off would take the focus with it.
    if (index === 0 && document.activeElement === previous.current) next.current?.focus()
    if (index === count - 1 && document.activeElement === next.current) previous.current?.focus()
    setChosen(index)
    tell(index)
    const row = track.current
    if (!row || actual) return
    heading.current = index
    row.scrollTo({ left: index * row.clientWidth, behavior: calm() || large ? "auto" : "smooth" })
  }

  /** The row has come to rest: where it rests is the picture that shows. */
  const settle = () => {
    const row = track.current
    if (!row || actual) return
    const now = nearest(row.scrollLeft, row.clientWidth, count)
    // A rest on the way to the picture a click asked for belongs to the scroll before it.
    if (heading.current !== undefined && heading.current !== now) return
    heading.current = undefined
    setChosen(now)
    tell(now)
  }

  const onScroll = () => {
    // Where the browser does not say that a scroll has ended, a moment without one is taken for it.
    if (!SAYS_END) {
      window.clearTimeout(settling.current)
      settling.current = window.setTimeout(settle, 150)
    }
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const row = track.current
      if (!row || heading.current !== undefined) return
      setChosen(nearest(row.scrollLeft, row.clientWidth, count))
    })
  }

  /** The reader took the row in hand: what a click was on its way to no longer holds. */
  const taken = () => void (heading.current = undefined)

  useLayoutEffect(() => {
    latest.current = at
  })

  // Back from a picture at its own size, the row is where that picture is.
  useLayoutEffect(() => {
    const row = track.current
    if (row && !actual) row.scrollLeft = latest.current * row.clientWidth
  }, [actual])

  // The strip keeps the chosen picture in view, without moving the page.
  useEffect(() => {
    const list = strip.current
    const item = list?.children[at] as HTMLElement | undefined
    if (!list || !item) return
    const behavior = calm() ? "auto" : "smooth"
    const [from, to] = [item.offsetLeft, item.offsetLeft + item.offsetWidth]
    if (from < list.scrollLeft) list.scrollTo({ left: from, behavior })
    else if (to > list.scrollLeft + list.clientWidth) list.scrollTo({ left: to - list.clientWidth, behavior })
  }, [at])

  const open = () => {
    if (!shown.source) return
    travel(() => {
      flushSync(() => setLarge(true))
      dialog.current?.showModal()
      // The way out first: the dialog would give the focus to whatever comes first in it.
      dialog.current?.querySelector<HTMLElement>("[data-close]")?.focus()
    })
  }
  const shut = () =>
    travel(() => {
      dialog.current?.close()
      flushSync(() => setLarge(false))
    })

  const picture = (shot: Shot, index: number, className: string) =>
    shot.source ? (
      <img
        src={shot.source}
        alt={shot.caption}
        loading={index === 0 ? "eager" : "lazy"}
        decoding="async"
        draggable={false}
        onLoad={event => {
          const loaded = sizeOf(event.currentTarget)
          setSizes(known => (known[index]?.width === loaded.width && known[index]?.height === loaded.height ? known : { ...known, [index]: loaded }))
        }}
        // The picture that shows is the one that travels to the large view and back.
        style={index === at && !large ? { viewTransitionName: name } : undefined}
        className={className}
      />
    ) : (
      <p className="code-text m-auto max-w-prose border border-dashed px-3 py-6 text-center text-xs break-all text-muted-foreground">
        {t("task.report.noShot", { path: shot.path })}
      </p>
    )

  return (
    <section
      aria-roledescription={t("task.report.shots.carousel")}
      aria-label={t("task.report.shots.name", { count })}
      className="@container flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-end gap-2">
        <div role="group" aria-label={t("task.report.shots.size")} className="flex gap-1.5">
          <button type="button" aria-pressed={!actual} onClick={() => setActual(false)} className={pressed(!actual)}>
            {t("task.report.shots.whole")}
          </button>
          <button type="button" aria-pressed={actual} onClick={() => setActual(true)} className={pressed(actual)}>
            {t("task.report.shots.actual")}
          </button>
        </div>
        <button
          type="button"
          aria-haspopup="dialog"
          disabled={!shown.source}
          onClick={open}
          className="cursor-pointer border px-3 py-1.5 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
        >
          {t("task.report.shots.open")}
        </button>
      </div>

      <div className="relative border bg-background">
        {count > 1 && (
          <div className="pointer-events-none absolute inset-x-2 inset-y-0 z-10 flex items-center justify-between">
            <button
              ref={previous}
              type="button"
              aria-label={t("task.report.shots.previous")}
              disabled={at === 0}
              onClick={() => go(at - 1)}
              className={cn(step, "pointer-events-auto touch-manipulation")}
            >
              <ChevronLeftIcon className="size-5" />
            </button>
            <button
              ref={next}
              type="button"
              aria-label={t("task.report.shots.next")}
              disabled={at === count - 1}
              onClick={() => go(at + 1)}
              className={cn(step, "pointer-events-auto touch-manipulation")}
            >
              <ChevronRightIcon className="size-5" />
            </button>
          </div>
        )}
        {/* The row of pictures: it scrolls by itself and rests at one of them. Enter opens the one that shows. */}
        <div
          ref={track}
          hidden={actual}
          tabIndex={0}
          role="group"
          aria-label={t("task.report.shots.slides")}
          onScroll={onScroll}
          onScrollEnd={settle}
          onPointerDown={taken}
          onWheel={taken}
          onTouchStart={taken}
          onKeyDown={event => {
            taken()
            if (event.key === "Enter" && event.target === event.currentTarget) open()
          }}
          className={cn(
            STAGE,
            "flex touch-manipulation snap-x snap-mandatory [scrollbar-width:none] overflow-x-auto overflow-y-hidden overscroll-x-contain outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          )}
        >
          {shots.map((shot, index) => (
            <div
              key={index}
              role="group"
              aria-roledescription={t("task.report.shots.slide")}
              aria-label={t("task.report.shots.position", { position: index + 1, count })}
              // Where the column is wide enough the picture leaves the buttons at its sides a margin of their own.
              className="flex h-full shrink-0 basis-full snap-center p-3 pt-9 @md:px-16"
            >
              {picture(shot, index, "m-auto block max-h-full max-w-full object-contain outline-1 outline-border")}
            </div>
          ))}
        </div>
        {actual && (
          <div
            tabIndex={0}
            role="group"
            aria-label={t("task.report.shots.view")}
            {...drag}
            className={cn(
              STAGE,
              "flex cursor-grab overflow-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:cursor-grabbing",
            )}
          >
            {picture(shown, at, "m-auto block max-w-none shrink-0 select-none")}
          </div>
        )}
        {count > 1 && <Chip className="left-2">{t("task.report.shots.position", { position: at + 1, count })}</Chip>}
        {size && <Chip className="right-2 text-muted-foreground">{t("task.report.shots.pixels", { width: size.width, height: size.height })}</Chip>}
      </div>

      <div className="flex flex-wrap items-baseline justify-end gap-x-4 gap-y-1">
        <p className="min-w-48 flex-1 text-sm leading-relaxed">{shown.caption}</p>
        {shown.source && (
          <a
            href={shown.source}
            target="_blank"
            rel="noreferrer"
            className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            {t("task.report.openShot")} <ExternalLinkIcon className="size-3" />
          </a>
        )}
      </div>

      {count > 1 && (
        <nav aria-label={t("task.report.shots.choose")}>
          <ul ref={strip} role="list" className="relative flex snap-x gap-3 overflow-x-auto overscroll-x-contain p-0.5 pb-1.5">
            {shots.map((shot, index) => (
              <li key={index} className="w-36 shrink-0 snap-start sm:w-44">
                <button
                  type="button"
                  aria-current={index === at ? "true" : undefined}
                  aria-label={t("task.report.shots.show", { position: index + 1, caption: shot.caption })}
                  onClick={() => go(index)}
                  className="group flex w-full cursor-pointer touch-manipulation flex-col gap-1.5 text-left outline-none"
                >
                  {/* The one that shows has a frame of the text's colour, and its words are underlined: told by more than a colour. */}
                  <span
                    className={cn(
                      "relative grid aspect-[16/10] w-full place-items-center overflow-hidden border bg-background group-focus-visible:ring-2 group-focus-visible:ring-ring",
                      index === at ? "border-foreground outline-1 outline-foreground" : "group-hover:border-muted-foreground",
                    )}
                  >
                    {shot.source ? (
                      <img src={shot.source} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 size-full object-contain" />
                    ) : (
                      <span aria-hidden className="text-muted-foreground">
                        —
                      </span>
                    )}
                  </span>
                  <span className={cn("line-clamp-1 text-xs", index === at ? "font-medium underline underline-offset-4" : "text-muted-foreground")}>
                    <span className="code-text">{index + 1}</span> {shot.caption}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {/* While the picture is shown large, everything outside it is inert: what is said is then said inside it. */}
      <p role="status" aria-live="polite" className="sr-only">
        {large ? "" : said}
      </p>

      {/* A click beside the picture closes it too: `closedby` where the browser has it, the click on the backdrop where not. */}
      <dialog
        ref={dialog}
        {...({ closedby: "any" } as object)}
        aria-label={shown.caption}
        onClick={event => event.target === event.currentTarget && shut()}
        onClose={() => setLarge(false)}
        className="m-auto h-[94dvh] max-h-none w-[min(96vw,110rem)] max-w-none flex-col border bg-card p-0 text-foreground backdrop:bg-black/70 open:flex"
      >
        {large && <Large shot={shown} position={at + 1} count={count} name={name} onStep={by => go(at + by)} onClose={shut} />}
        <p role="status" aria-live="polite" className="sr-only">
          {large ? said : ""}
        </p>
      </dialog>
    </section>
  )
}
