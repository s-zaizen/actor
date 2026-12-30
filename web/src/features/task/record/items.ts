import type { Localized } from "@/i18n"

import type { LogLine, TaskEvent } from "@/lib/types"

/** What the session view draws, derived from actor's notes and Claude Code's stream-json messages. */
/** One section of a step's closing report, as the server filled it in. */
export type ReportSection = {
  title: Localized
  /** Pointed out beside the approval when it is not empty. */
  attention?: boolean
} & (
  | { type: "text"; value: Localized }
  | { type: "list"; value: Localized[] }
  | { type: "files"; value: { path: string; change: Localized }[] }
  | { type: "checks"; value: { command: string; result: "passed" | "failed" | "known" | "skipped"; detail: Localized; seconds?: number }[] }
  /** Pictures a stage took; `name` is the file as the server keeps it, missing when the file was not there. */
  | { type: "images"; value: { path: string; caption: Localized; name?: string }[] }
  | { type: "table"; columns: Localized[]; value: string[][] }
)

/** Whether a section has anything in it. */
export const isFilled = (section: ReportSection) => (section.type === "text" ? localizedText(section.value).trim().length > 0 : section.value.length > 0)

const localizedText = (text: Localized) => (typeof text === "string" ? text : Object.values(text).join(""))

export interface Report {
  title: Localized
  sections: ReportSection[]
}

/** A step's closing report, if this event is one. */
export function reportOf(event: TaskEvent): Report | undefined {
  const data = event.data as { type?: string; level?: string; text?: Localized; sections?: ReportSection[] }
  return data.type === "actor" && data.level === "report" && Array.isArray(data.sections) ? { title: data.text ?? "", sections: data.sections } : undefined
}

/**
 * A record with no section of a report marked for the operator's attention. A goal's tasks are reviewed by the
 * factory itself: what a stage left open is still in its report, and nobody is called to look at it.
 */
export const unmarked = (events: TaskEvent[]): TaskEvent[] =>
  events.map(event => {
    const sections = reportOf(event)?.sections
    return sections?.some(section => section.attention)
      ? { ...event, data: { ...(event.data as object), sections: sections.map(({ attention: _attention, ...section }) => section) } }
      : event
  })

export type Item =
  | { kind: "report"; key: string; report: Report }
  | { kind: "stage"; key: string; title: Localized }
  | { kind: "note"; key: string; text: Localized; error: boolean }
  /** What the operator wrote: a send-back, words said during the work, or a question, `waiting` until it is answered. */
  | { kind: "feedback"; key: string; text: string; queued: boolean; waiting?: boolean; attachments?: string[] }
  /** What the agent said; `answer` when it is the answer to a question of the operator's, which is not part of a run's work. */
  | { kind: "text"; key: string; text: string; answer?: boolean }
  | { kind: "thinking"; key: string; text: string }
  | {
      kind: "tool"
      key: string
      /** The call's ID in Claude Code's messages. */
      id: string
      name: string
      input: Record<string, unknown>
      output?: string
      error: boolean
      done: boolean
      /** The events the call and its result came in, and how many characters the record left out of them. */
      seq: number
      resultSeq?: number
      omitted: number
      /** What a subagent the call started said and did. */
      children: Item[]
    }
  /** One piece of the stage's work, as Claude Code announced it: what it says about it, and what it did under it. */
  | { kind: "step"; key: string; title: string; notes: { key: string; text: string }[]; items: Item[]; done: boolean }
  | { kind: "result"; key: string; error: boolean; cost: number; seconds: number; turns: number }

interface Block {
  type: string
  text?: string
  thinking?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  tool_use_id?: string
  content?: string | { type: string; text?: string }[]
  is_error?: boolean
  /** Characters the record left out of the input or the output. */
  omitted?: number
}

const blocksOf = (data: Record<string, unknown>): Block[] => {
  const content = (data.message as { content?: unknown } | undefined)?.content
  return Array.isArray(content) ? (content as Block[]) : []
}

const outputText = (content: Block["content"]): string =>
  typeof content === "string" ? content : (content ?? []).map(part => part.text ?? `[${part.type}]`).join("\n")

/** A tool call's input and output whole, from the event of each as the server keeps it. */
export function wholeOf(id: string, events: TaskEvent[]): { input?: Record<string, unknown>; output?: string } {
  const blocks = events.flatMap(event => blocksOf(event.data))
  const use = blocks.find(block => block.type === "tool_use" && block.id === id)
  const result = blocks.find(block => block.type === "tool_result" && block.tool_use_id === id)
  return { input: use?.input, output: result && outputText(result.content) }
}

/** A line of the running record: its kind in brackets, then the text. A list mark or emphasis around the tag is let through. */
const TAGGED = /^\s*(?:[-*]\s+)?[`*_]*\[([a-z][a-z0-9_]*)\][`*_]*:?\s*(\S.*)$/

/**
 * The record in steps: a line of the stage's first kind opens a step, lines of its other kinds say something about
 * it, and the tool calls and the thinking that follow go under it. What Claude Code says outside those lines stays
 * where it was said. A step is done once something follows it that is not part of it.
 */
function stepped(items: Item[], kinds: LogLine[]): Item[] {
  const opener = kinds[0].key
  const keys = new Set(kinds.map(kind => kind.key))
  const out: Item[] = []
  let step: Extract<Item, { kind: "step" }> | undefined
  const close = () => {
    if (step) step.done = true
    step = undefined
  }
  for (const item of items) {
    if (item.kind === "tool" || item.kind === "thinking") {
      ;(step?.items ?? out).push(item)
    } else if (item.kind === "text" && !item.answer) {
      let free: string[] = []
      let part = 0
      const flush = () => {
        const text = free.join("\n").trim()
        if (text) (step?.items ?? out).push({ kind: "text", key: `${item.key}.${part++}`, text })
        free = []
      }
      for (const line of item.text.split("\n")) {
        const [, key, text] = line.match(TAGGED) ?? []
        if (!key || !keys.has(key) || (key !== opener && !step)) {
          free.push(line)
          continue
        }
        flush()
        if (key === opener) {
          close()
          step = { kind: "step", key: `${item.key}.${part++}`, title: text, notes: [], items: [], done: false }
          out.push(step)
        } else {
          step!.notes.push({ key, text })
        }
      }
      flush()
    } else {
      close()
      out.push(item)
    }
  }
  return out
}

/**
 * What the events draw as. A subagent's messages go under the tool call that started it, not into the
 * line of the main session, where several at once would mix.
 */
export function toItems(events: TaskEvent[], { log }: { log?: LogLine[] } = {}): Item[] {
  const top: Item[] = []
  const tools = new Map<string, Extract<Item, { kind: "tool" }>>()
  // Answers come in the order the questions were asked.
  const unanswered: Extract<Item, { kind: "feedback" }>[] = []
  for (const event of events) {
    const { data } = event
    const key = String(event.seq)
    const parent = typeof data.parent_tool_use_id === "string" ? tools.get(data.parent_tool_use_id) : undefined
    const items = parent ? parent.children : top
    if (data.type === "actor") {
      const text = (data.text ?? "") as Localized
      const report = reportOf(event)
      if (report) items.push({ kind: "report", key, report })
      else if (data.level === "stage") items.push({ kind: "stage", key, title: text })
      else if (data.level === "feedback") {
        const attachments = Array.isArray(data.attachments) ? (data.attachments as { path: string }[]).map(attachment => attachment.path) : []
        items.push({ kind: "feedback", key, text: String(text), queued: Boolean(data.queued), ...(attachments.length ? { attachments } : {}) })
      }
      // A question is the operator's as a send-back is, and shows as one; its answer is the task's, as what it says is.
      else if (data.level === "question") {
        const question = { kind: "feedback" as const, key, text: String(text), queued: false, waiting: true }
        unanswered.push(question)
        items.push(question)
      } else if (data.level === "answer") {
        const question = unanswered.shift()
        if (question) question.waiting = false
        items.push(data.error ? { kind: "note", key, text, error: true } : { kind: "text", key, text: String(text), answer: true })
      } else items.push({ kind: "note", key, text, error: data.level === "error" })
    } else if (data.type === "assistant") {
      blocksOf(data).forEach((block, index) => {
        const blockKey = `${key}.${index}`
        if (block.type === "text" && block.text?.trim()) items.push({ kind: "text", key: blockKey, text: block.text })
        else if (block.type === "thinking" && block.thinking?.trim()) {
          items.push({ kind: "thinking", key: blockKey, text: block.thinking })
        } else if (block.type === "tool_use" && block.name === "StructuredOutput") {
          // How Claude Code hands in the stage's report; the report itself follows as its own item.
        } else if (block.type === "tool_use" && block.id) {
          const tool: Extract<Item, { kind: "tool" }> = {
            kind: "tool",
            key: blockKey,
            id: block.id,
            name: block.name ?? "tool",
            input: block.input ?? {},
            error: false,
            done: false,
            seq: event.seq,
            omitted: block.omitted ?? 0,
            children: [],
          }
          tools.set(block.id, tool)
          items.push(tool)
        }
      })
    } else if (data.type === "user") {
      for (const block of blocksOf(data)) {
        const tool = block.type === "tool_result" && block.tool_use_id ? tools.get(block.tool_use_id) : undefined
        if (!tool) continue
        tool.done = true
        tool.error = Boolean(block.is_error)
        tool.output = outputText(block.content)
        tool.resultSeq = event.seq
        tool.omitted += block.omitted ?? 0
        // Its subagent has ended with it; a call of the subagent's still open then never got its result.
        for (const child of tool.children) if (child.kind === "tool") child.done = true
      }
    } else if (data.type === "result") {
      items.push({
        kind: "result",
        key,
        error: Boolean(data.is_error),
        cost: Number(data.total_cost_usd ?? 0),
        seconds: Math.round(Number(data.duration_ms ?? 0) / 1000),
        turns: Number(data.num_turns ?? 0),
      })
    }
  }
  return log?.length ? stepped(top, log) : top
}

/** How many tool calls a step made, a subagent's own not counted. */
export const callsOf = (items: Item[]): number => items.filter(item => item.kind === "tool").length

/** A one-line label for a tool call, from the input field that says what it touched. */
export function toolTitle(name: string, input: Record<string, unknown>): string {
  const pick = (...keys: string[]) => keys.map(key => input[key]).find(value => typeof value === "string") as string | undefined
  const file = pick("file_path", "notebook_path")
  const detail =
    name === "Bash"
      ? pick("command")?.split("\n")[0]
      : file
        ? shortPath(file)
        : pick("path", "pattern", "query", "url", "description", "prompt")?.split("\n")[0]
  return detail ? `${name} ${detail}` : name
}

/** A file as a person names it: from the repository's folder where the path says where that is, else the path as it is. Shortening a long one is the page's matter, not the text's. */
export function shortPath(path: string): string {
  return path.match(/^\/workspaces?\/[^/]+\/(.+)$/)?.[1] ?? path
}

/** What a file tool shows instead of its raw input and output: the file's text, or the change to it. */
export interface FileView {
  path: string
  /** The text to show, and the language it is colored as. */
  code: string
  language: string
  /** The line the text starts at in the file, where the tool says. */
  startLine?: number
}

/** `cat -n` numbering, as Claude Code's Read answers: a line number, then a tab or an arrow. */
const NUMBERED = /^\s*(\d+)(?:\t|→)(.*)$/

/** A file tool's call as a file to read: what Read answered, what Write wrote, what Edit took out and put in. */
export function fileViewOf(
  name: string,
  input: Record<string, unknown>,
  output: string | undefined,
  language: (path: string) => string | null,
): FileView | undefined {
  const path = typeof input.file_path === "string" ? input.file_path : undefined
  if (!path) return undefined
  const own = language(path) ?? "text"
  if (name === "Read" && output !== undefined) {
    const lines = output.split("\n")
    const numbered = lines.filter(line => line.trim()).every(line => NUMBERED.test(line))
    if (!numbered) return undefined
    const first = Number(lines.find(line => NUMBERED.test(line))?.match(NUMBERED)?.[1] ?? 1)
    return { path, code: lines.map(line => line.match(NUMBERED)?.[2] ?? "").join("\n"), language: own, startLine: first }
  }
  if (name === "Write" && typeof input.content === "string") return { path, code: input.content, language: own }
  if (name === "Edit" && typeof input.old_string === "string" && typeof input.new_string === "string") {
    // A text that ends in a newline has no line after it.
    const marked = (text: string, mark: string) =>
      text
        ? text
            .replace(/\n$/, "")
            .split("\n")
            .map(line => `${mark}${line}`)
        : []
    return { path, code: [...marked(input.old_string, "-"), ...marked(input.new_string, "+")].join("\n"), language: "diff" }
  }
  return undefined
}

export interface StageRun {
  id: string
  startedAt: number
  endedAt?: number
  cost: number
  failed: boolean
  /** How many times the stage has run in this task. */
  times: number
  /** How many of its reports held a failed check, and whether the last one did: what a check stage sent the work back for. */
  broke: number
  broken: boolean
}

/** When each stage ran, from the events; a stage that ran twice (a rework) counts as its last run. */
/**
 * How long the task has been at work, in milliseconds: preparing its environment, in a stage's call, and publishing.
 * The waits are left out: for a node, for the operator after a stage or in the review, and after a failure. With `now`,
 * the task is at work still, and the work it is in counts up to then.
 */
export function workedTime(events: TaskEvent[], now?: number): number {
  let total = 0
  let start: number | undefined
  let last = 0
  // Between the note that starts a stage and the call's result.
  let calling = false
  for (const event of events) {
    const at = new Date(event.at).getTime()
    const { data } = event
    if (data.type === "actor" && data.level === "stage" && event.stage) calling = true
    if (calling || event.stage === "prepare" || event.stage === "publish") {
      start ??= at
      last = at
    } else if (start !== undefined) {
      total += last - start
      start = undefined
    }
    // A stage an agent runs ends with the call's result; one actor runs itself has no call, and ends with its report.
    if (data.type === "result" || (data.type === "actor" && data.level === "report")) calling = false
    // A failure ends the work: what follows it, however much later, is another run.
    if (data.type === "actor" && data.level === "error" && start !== undefined) {
      calling = false
      total += last - start
      start = undefined
    }
  }
  if (start !== undefined) total += Math.max(last, now ?? last) - start
  return total
}

const hasFailedCheck = (section: ReportSection) => section.type === "checks" && section.value.some(entry => entry.result === "failed")

export function stageRuns(events: TaskEvent[]): Map<string, StageRun> {
  const runs = new Map<string, StageRun>()
  // A continued session reports the cost of all its calls so far; a call's own cost is what that grew by.
  const reported = new Map<string, number>()
  let open: StageRun | undefined
  const close = (at: number) => {
    if (open && open.endedAt === undefined) open.endedAt = at
  }
  for (const event of events) {
    const at = new Date(event.at).getTime()
    const { data } = event
    if (event.stage === "prepare" && !runs.has("prepare")) {
      open = { id: "prepare", startedAt: at, cost: 0, failed: false, times: 1, broke: 0, broken: false }
      runs.set("prepare", open)
    } else if (data.type === "actor" && data.level === "stage" && event.stage) {
      close(at)
      const before = runs.get(event.stage)
      open = { id: event.stage, startedAt: at, cost: 0, failed: false, times: (before?.times ?? 0) + 1, broke: before?.broke ?? 0, broken: false }
      runs.set(event.stage, open)
    } else if (data.type === "actor" && data.level === "report" && open && event.stage === open.id) {
      // A stage actor runs itself has no call whose result would end it: its report does.
      open.broken = ((data.sections ?? []) as ReportSection[]).some(hasFailedCheck)
      if (open.broken) open.broke++
      close(at)
    } else if (data.type === "result" && open) {
      const total = Number(data.total_cost_usd ?? 0)
      const session = String(data.session_id ?? "")
      const before = reported.get(session) ?? 0
      open.cost += session && before <= total ? total - before : total
      reported.set(session, total)
      open.failed = Boolean(data.is_error)
      close(at)
    } else if (data.type === "actor" && data.level === "error" && open) {
      open.failed = true
      close(at)
    }
  }
  return runs
}
