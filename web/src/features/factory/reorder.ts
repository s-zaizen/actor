import { useRef, useState } from "react"
import { flushSync } from "react-dom"

import { t } from "@/i18n"
import { dropAt } from "@/lib/order"

/** A drag of an entry by its handle, from the pointer that took hold of it. */
interface Drag {
  pointer: number
  from: number
  to: number
  /** Where the pointer took hold, in the list's own coordinates. */
  start: number
  handle: HTMLElement
  item: HTMLElement
  escape: (event: KeyboardEvent) => void
}

/** View transitions of a reordered list under way, during which the page around its entries stays still. */
let travelling = 0

/**
 * Moving the entries `first` to `last` of a list among themselves, as Modern Web Guidance's drag and drop has it: by
 * dragging an entry's handle, a line between the entries showing where it will go and the entry moved once, when it
 * is let go, Escape putting it back; or with the up and down arrow keys on the handle. The page moves the entry
 * (`onMove`) and the entries keep their elements, which travel to their places in a view transition where the browser
 * has one. What happened is said once in `status`, which the list keeps in a status element.
 */
export function useReorder({
  keys,
  first,
  last,
  nameOf,
  onMove,
}: {
  keys: string[]
  first: number
  last: number
  nameOf: (key: string) => string
  onMove?: (from: number, to: number) => void
}) {
  const list = useRef<HTMLUListElement>(null)
  const drag = useRef<Drag | null>(null)
  /** Set from a move until it is made, so that a key held down does not move from a place the entry has left. */
  const pending = useRef(false)
  const saying = useRef(0)
  const [status, setStatus] = useState("")
  const count = last - first + 1
  const items = () => [...(list.current?.children ?? [])] as HTMLElement[]
  /** A point of the viewport in the list's own coordinates, which an entry's translate does not change. */
  const inList = (y: number) => {
    const ul = list.current!
    return y - ul.getBoundingClientRect().top - ul.clientTop + ul.scrollTop
  }

  // Emptied first and said after a moment: the focus given back to a moved handle would drown it otherwise.
  const say = (text: string) => {
    setStatus("")
    window.clearTimeout(saying.current)
    saying.current = window.setTimeout(() => setStatus(text), 500)
  }

  /** Makes a change of the order, then `settle`s the focus and the view on the new one, the entries travelling there. */
  function travel(update: () => void, settle: () => void) {
    pending.current = true
    const apply = () => {
      flushSync(update)
      settle()
      pending.current = false
    }
    const ul = list.current as (HTMLUListElement & { startViewTransition?: (update: () => void) => ViewTransition }) | null
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !document.startViewTransition) return apply()
    // A transition of the list alone leaves the rest of the page as it is; one of the whole document keeps the page
    // still around the entries.
    if (ul?.startViewTransition) return void ul.startViewTransition(apply)
    const root = document.documentElement
    travelling++
    root.classList.add("reordering")
    void document.startViewTransition(apply).finished.finally(() => {
      if (--travelling === 0) root.classList.remove("reordering")
    })
  }

  function grab(event: React.PointerEvent<HTMLElement>, at: number) {
    if (event.button !== 0 || drag.current || pending.current) return
    const handle = event.currentTarget
    const item = handle.closest("li")!
    handle.setPointerCapture(event.pointerId)
    const d: Drag = {
      pointer: event.pointerId,
      from: at,
      to: at,
      start: inList(event.clientY),
      handle,
      item,
      escape: key => {
        if (key.key !== "Escape" || drag.current !== d) return
        key.preventDefault()
        key.stopPropagation()
        end(d, false)
      },
    }
    drag.current = d
    item.dataset.lifted = ""
    document.documentElement.dataset.dragging = ""
    window.addEventListener("keydown", d.escape, true)
  }

  /** The entry under the pointer, kept among the entries that move, and the line where it would go. */
  function follow(d: Drag, clientY: number) {
    const all = items()
    const ul = list.current!
    const y = Math.min(Math.max(inList(clientY), all[first].offsetTop), all[last].offsetTop + all[last].offsetHeight)
    d.item.style.translate = `0 ${y - d.start}px`
    d.to = dropAt(
      all.slice(first, last + 1).map(item => item.offsetTop + item.offsetHeight / 2),
      y,
      d.from,
      first,
    )
    if (d.to === d.from) return void delete ul.dataset.drop
    const before = d.to > d.from ? d.to + 1 : d.to
    ul.dataset.drop = ""
    ul.style.setProperty("--drop-y", `${before > last ? all[last].offsetTop + all[last].offsetHeight : all[before].offsetTop}px`)
  }

  function end(d: Drag, drop: boolean) {
    drag.current = null
    window.removeEventListener("keydown", d.escape, true)
    delete document.documentElement.dataset.dragging
    if (list.current) delete list.current.dataset.drop
    if (d.handle.hasPointerCapture(d.pointer)) d.handle.releasePointerCapture(d.pointer)
    const moving = drop && d.to !== d.from
    // Raised until it has travelled from where it was let go to its place.
    travel(
      () => {
        d.item.style.translate = ""
        delete d.item.dataset.lifted
        if (moving) onMove?.(d.from, d.to)
      },
      () => d.item.scrollIntoView({ block: "nearest", inline: "nearest" }),
    )
    if (moving) say(t("common.reorder.moved", { name: nameOf(keys[d.from]), position: d.to - first + 1, count }))
    else if (!drop) say(t("common.reorder.cancelled", { name: nameOf(keys[d.from]) }))
  }

  /** The handle's own pointer, while it drags. */
  const ours = (event: React.PointerEvent) => (drag.current?.pointer === event.pointerId ? drag.current : null)

  function key(event: React.KeyboardEvent<HTMLElement>, at: number) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || drag.current) return
    event.preventDefault()
    const to = at + (event.key === "ArrowUp" ? -1 : 1)
    if (to < first || to > last || pending.current) return
    const handle = event.currentTarget
    travel(
      () => onMove?.(at, to),
      () => {
        handle.closest("li")?.scrollIntoView({ block: "nearest", inline: "nearest" })
        handle.focus({ preventScroll: true })
      },
    )
    say(t("common.reorder.moved", { name: nameOf(keys[at]), position: to - first + 1, count }))
  }

  /** The props of an entry's handle. */
  const handle = (at: number) => ({
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => grab(event, at),
    onPointerMove: (event: React.PointerEvent) => {
      const d = ours(event)
      if (d) follow(d, event.clientY)
    },
    onPointerUp: (event: React.PointerEvent) => {
      const d = ours(event)
      if (d) end(d, true)
    },
    onPointerCancel: (event: React.PointerEvent) => {
      const d = ours(event)
      if (d) end(d, false)
    },
    onLostPointerCapture: (event: React.PointerEvent) => {
      const d = ours(event)
      if (d) end(d, false)
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => key(event, at),
    // Tabbing onto a handle shows its whole entry, not the handle alone.
    onFocus: (event: React.FocusEvent<HTMLElement>) => {
      if (event.currentTarget.matches(":focus-visible")) event.currentTarget.closest("li")?.scrollIntoView({ block: "nearest", inline: "nearest" })
    },
  })

  return { list, status, handle }
}
