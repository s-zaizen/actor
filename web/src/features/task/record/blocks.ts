import { callsOf, isFilled } from "@/features/task/record/items"
import type { Item, Report, ReportSection } from "@/features/task/record/items"
import type { Localized } from "@/i18n"

/**
 * What a step's record is laid out in: the work of a run behind one line, the report it ended with, and what was
 * said around them. A record read as one list of lines had no place where one of these ended and the next began.
 */
export type Block =
  | {
      kind: "work"
      key: string
      /** What the run did, without the line that started it. */
      items: Item[]
      /** Which run of the stage this is, counted from one; zero for work that no stage started, such as preparing. */
      run: number
      steps: number
      calls: number
      /** Whether a report followed: the work is then read in the report, and stays closed until asked for. */
      reported: boolean
    }
  | { kind: "report"; key: string; report: Report }
  /** What stands by itself: the operator's words, an answer to them, a failure, a line of work nothing frames. */
  | { kind: "item"; key: string; item: Item }

/** Whether an item is part of a run's work, and not something said to or by the operator about it. */
const isWork = (item: Item) =>
  item.kind === "stage" ||
  item.kind === "step" ||
  item.kind === "tool" ||
  item.kind === "thinking" ||
  item.kind === "result" ||
  (item.kind === "note" && !item.error) ||
  (item.kind === "text" && !item.answer)

/**
 * A record's items in blocks. The work a stage's line started, or that a report followed, is one block; work that
 * neither frames (a step's first notes, before anything is known of it) stays the lines it is. A failure is never
 * inside a block: it ends the work before it, and is read without opening anything.
 */
export function blocksOf(items: Item[]): Block[] {
  const out: Block[] = []
  let work: Item[] = []
  let runs = 0
  const flush = (reported: boolean) => {
    const [first] = work
    if (!first) return
    const staged = first.kind === "stage"
    if (staged || reported) {
      const done = staged ? work.slice(1) : work
      const steps = done.filter(item => item.kind === "step")
      out.push({
        kind: "work",
        key: `${first.key}.work`,
        items: done,
        run: staged ? ++runs : 0,
        steps: steps.length,
        calls: callsOf(done) + steps.reduce((sum, step) => sum + callsOf(step.items), 0),
        reported,
      })
    } else out.push(...work.map(item => ({ kind: "item" as const, key: item.key, item })))
    work = []
  }
  for (const item of items) {
    if (isWork(item)) {
      // A stage's line starts a run, whatever came before it.
      if (item.kind === "stage") flush(false)
      work.push(item)
      continue
    }
    flush(item.kind === "report")
    out.push(item.kind === "report" ? { kind: "report", key: item.key, report: item.report } : { kind: "item", key: item.key, item })
  }
  flush(false)
  return out
}

/** A place in the record the contents bar leads to: the work of the last run, or a section of the last report. */
export interface OutlineEntry {
  id: string
  /** A section's own title; the work has the page's word for it. */
  title?: Localized
  /** How many entries a section has, where it is a list of them; how many steps the work took. */
  count?: number
  empty: boolean
  attention: boolean
  failed: boolean
}

export const sectionId = (report: string, index: number) => `${report}.${index}`

/** Whether the browser's search finds text in a closed part and opens it (`hidden="until-found"`); Safari's does not. */
export const SEARCHES_CLOSED = typeof HTMLElement !== "undefined" && "onbeforematch" in HTMLElement.prototype

/** A section is open unless the operator asked for closed ones, and then still when it asks to be looked at. */
export const sectionOpens = (section: ReportSection, prefersClosed: boolean) => !prefersClosed || wantsEye(section)

/** A run's work is open until its report says what it did; where a closed part could not be searched, it stays open. */
export const workOpens = (block: Extract<Block, { kind: "work" }>) => !block.reported || !SEARCHES_CLOSED

/** How many entries a section lists; nothing for a section that is one text. */
export const countOf = (section: ReportSection): number | undefined => (section.type === "text" ? undefined : section.value.length)

export const hasFailed = (section: ReportSection) => section.type === "checks" && section.value.some(entry => entry.result === "failed")

/** Whether a section asks to be looked at: marked so by the definition and not empty, or holding a failed check. */
export const wantsEye = (section: ReportSection) => (Boolean(section.attention) && isFilled(section)) || hasFailed(section)

/**
 * The contents of a record: its last run's work and the sections of its last report, in the order they stand in.
 * Nothing for a record whose report has fewer than two sections, where there is nowhere to go.
 */
export function outlineOf(blocks: Block[]): OutlineEntry[] {
  const report = blocks.findLast(block => block.kind === "report")
  if (!report || report.report.sections.length < 2) return []
  const work = blocks.findLast(block => block.kind === "work")
  const sections: OutlineEntry[] = report.report.sections.map((section, index) => ({
    id: sectionId(report.key, index),
    title: section.title,
    count: countOf(section),
    empty: !isFilled(section),
    attention: Boolean(section.attention) && isFilled(section),
    failed: hasFailed(section),
  }))
  if (!work) return sections
  const entry: OutlineEntry = { id: work.key, count: work.steps || undefined, empty: false, attention: false, failed: false }
  return blocks.indexOf(work) < blocks.indexOf(report) ? [entry, ...sections] : [...sections, entry]
}

/** Markdown's marks around words, which a line shown as plain text would show as they are. */
const plain = (text: string) =>
  (text.split("\n").find(line => line.trim()) ?? "")
    .replace(/^\s*(?:[-*+]|\d+\.|#+|>)\s+/, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .trim()

/** Where a section starts, on one line: what a closed section shows of itself. A failed check comes before the others. */
export function headOf(section: ReportSection, say: (text: Localized) => string): string {
  switch (section.type) {
    case "text":
      return plain(say(section.value))
    case "list":
      return section.value.length ? plain(say(section.value[0])) : ""
    case "files":
      return section.value[0]?.path ?? ""
    case "checks":
      return (section.value.find(entry => entry.result === "failed") ?? section.value[0])?.command.split("\n")[0] ?? ""
    case "images":
      return section.value.length ? plain(say(section.value[0].caption)) : ""
    case "table":
      return section.value[0]?.join(" — ") ?? ""
  }
}
