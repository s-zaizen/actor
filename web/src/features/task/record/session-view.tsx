import { useMemo, useState } from "react"
import {
  BotIcon,
  BrainIcon,
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleDashedIcon,
  CornerDownRightIcon,
  FilePenIcon,
  FileTextIcon,
  LoaderIcon,
  PaperclipIcon,
  SearchIcon,
  TerminalIcon,
  WrenchIcon,
} from "lucide-react"
import { toast } from "sonner"

import { Bubble, BubbleContent } from "@/components/ui/bubble"
import { Prose } from "@/components/prose"
import { Button } from "@/components/ui/button"
import { CodeBlock, CodeBlockContent, CodeBlockHeader, CodeBlockLine, CodeBlockTitle } from "@/components/ui/code-block"
import { Message, MessageContent } from "@/components/ui/message"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/components/ui/message-scroller"
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from "@/components/ui/trace"
import { callsOf, fileViewOf, shortPath, toItems, toolTitle, wholeOf } from "@/features/task/record/items"
import type { Item } from "@/features/task/record/items"
import { ReportCard } from "@/features/task/record/report-card"
import { useNow } from "@/hooks/use-factory"
import { useHighlightedCode } from "@/hooks/use-highlighted-code"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import type { LogLine, TaskEvent } from "@/lib/types"
import { duration } from "@/lib/format"
import { languageOf } from "@/lib/highlighter"

/** A note longer than this shows its first line; the rest opens under it. */
const NOTE_LINE = 120

/** Code with syntax colors, a line at a time. Colors arrive once the language has loaded. */
function Code({ code, language }: { code: string; language: string }) {
  const lines = useHighlightedCode(code, language)
  return lines.map((line, index) => <CodeBlockLine key={index}>{line}</CodeBlockLine>)
}

/** A line of actor's own. A long one, such as a command line, shows where it starts and opens to the rest. */
function Note({ item }: { item: Extract<Item, { kind: "note" }> }) {
  const text = localize(item.text)
  const head = text.split("\n")[0]
  // An error is read whole.
  if (item.error || (head === text && text.length <= NOTE_LINE)) {
    return (
      <Trace>
        <TraceLine status={item.error ? "error" : undefined}>
          {item.error && (
            <TraceIcon>
              <CircleAlertIcon />
            </TraceIcon>
          )}
          <TraceTitle className="whitespace-pre-wrap">{text}</TraceTitle>
        </TraceLine>
      </Trace>
    )
  }
  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine>
            <TraceTitle>{head}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent hiddenUntilFound className="text-sm whitespace-pre-wrap">
          {text}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

/** A file's path on one line: when it does not fit, its folders are cut and its name stays. The whole path is in the page either way. */
function PathLabel({ path }: { path: string }) {
  const shown = shortPath(path)
  const cut = shown.lastIndexOf("/") + 1
  return (
    <span className="flex min-w-0 whitespace-nowrap">
      {cut > 0 && <span className="min-w-0 truncate">{shown.slice(0, cut)}</span>}
      <span className="shrink-0">{shown.slice(cut)}</span>
    </span>
  )
}

/** The mark a tool call is listed with, by what the tool does. */
function ToolMark({ name, agent }: { name: string; agent: boolean }) {
  if (agent || name === "Agent" || name === "Task") return <BotIcon />
  if (name === "Bash") return <TerminalIcon />
  if (name === "Read" || name === "NotebookRead") return <FileTextIcon />
  if (name === "Edit" || name === "Write" || name === "NotebookEdit") return <FilePenIcon />
  if (name === "Grep" || name === "Glob" || name === "WebSearch") return <SearchIcon />
  return <WrenchIcon />
}

/**
 * A tool call: what went in, what a subagent it started did, what came out. Closed, its text is still on
 * the page for the browser's search, which opens the call it finds something in.
 */
function Tool({ item, live, taskId }: { item: Extract<Item, { kind: "tool" }>; live: boolean; taskId: string }) {
  const [open, setOpen] = useState(false)
  // The input and output as the server keeps them, once asked for.
  const [whole, setWhole] = useState<{ input?: Record<string, unknown>; output?: string }>()
  const [loading, setLoading] = useState(false)
  const shell = item.name === "Bash"
  const given = whole?.input ?? item.input
  const input = shell ? String(given.command ?? "") : JSON.stringify(given, null, 2)
  const output = whole?.output ?? item.output
  const omitted = whole ? 0 : item.omitted
  const agent = item.children.length > 0
  // A file read, written or edited shows as that file, not as the call's JSON.
  const file = fileViewOf(item.name, given, output, languageOf)
  const load = async () => {
    setLoading(true)
    try {
      const seqs = [item.seq, item.resultSeq].filter(seq => seq !== undefined)
      setWhole(wholeOf(item.id, await Promise.all(seqs.map(seq => api.event(taskId, seq)))))
    } catch (cause) {
      toast.error((cause as Error).message)
    } finally {
      setLoading(false)
    }
  }
  return (
    <Trace>
      <TraceCollapsible open={open} onOpenChange={next => setOpen(next)}>
        <TraceCollapsibleTrigger>
          <TraceLine status={item.error ? "error" : !item.done && live ? "running" : undefined}>
            <TraceIcon>
              <ToolMark name={item.name} agent={agent} />
            </TraceIcon>
            {file ? (
              <TraceTitle className="flex gap-[1ch] overflow-visible">
                <span className="shrink-0">{item.name}</span>
                <PathLabel path={file.path} />
              </TraceTitle>
            ) : (
              <TraceTitle>{toolTitle(item.name, item.input)}</TraceTitle>
            )}
            {agent && <TraceDescription>{t("task.session.steps", { count: item.children.length })}</TraceDescription>}
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent hiddenUntilFound className="flex flex-col gap-2">
          {file ? (
            <CodeBlock size="sm">
              <CodeBlockHeader>
                <CodeBlockTitle>
                  <PathLabel path={file.path} />
                </CodeBlockTitle>
              </CodeBlockHeader>
              <CodeBlockContent lineNumbers={file.language !== "diff"} startLine={file.startLine ?? 1} className="max-h-96">
                {/* Colored once it is open: a record has hundreds of these. */}
                {open ? <Code code={file.code} language={file.language} /> : file.code}
              </CodeBlockContent>
            </CodeBlock>
          ) : (
            <CodeBlock size="sm">
              <CodeBlockContent wrap className="max-h-64">
                {open ? <Code code={input} language={shell ? "bash" : "json"} /> : input}
              </CodeBlockContent>
            </CodeBlock>
          )}
          {agent && (
            <div className="flex flex-col gap-2 py-1">
              <p className="label">{t("task.session.subagent")}</p>
              {item.children.map(child => (
                <Step key={child.key} item={child} live={live} taskId={taskId} />
              ))}
            </div>
          )}
          {output !== undefined && (!file || item.error) && (
            <CodeBlock size="sm" variant={item.error ? "destructive" : "default"}>
              <CodeBlockContent wrap className="max-h-64">
                {output || t("task.session.noOutput")}
              </CodeBlockContent>
            </CodeBlock>
          )}
          {omitted > 0 && (
            <p className="flex items-center gap-2 text-xs">
              {t("task.session.clipped", { count: omitted })}
              <Button size="xs" variant="outline" disabled={loading} onClick={() => void load()}>
                {t("task.session.whole")}
              </Button>
            </p>
          )}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

/**
 * One step of the stage's work: what Claude Code set out to do, what it says came of it, and under them, closed
 * once the step is over, what it did. The step at work is open, so that its tool calls are seen as they come.
 */
/** Whether the browser's search finds text in a closed part and opens it (`hidden="until-found"`); Safari's does not. */
const SEARCHES_CLOSED = typeof HTMLElement !== "undefined" && "onbeforematch" in HTMLElement.prototype

function StepGroup({
  item,
  kinds,
  live,
  last,
  taskId,
}: {
  item: Extract<Item, { kind: "step" }>
  kinds: LogLine[]
  live: boolean
  last: boolean
  taskId: string
}) {
  const running = live && last && !item.done
  // The operator's own choice stays; without one the step is open while it is at work.
  const [chosen, setChosen] = useState<boolean>()
  // Where a closed step could not be searched, steps stay open: their tool calls are then found by their titles.
  const open = chosen ?? (running || !SEARCHES_CLOSED)
  const calls = callsOf(item.items)
  const line = (
    <TraceLine status={running ? "running" : undefined} className="items-start text-foreground">
      <TraceIcon className="mt-0.5">
        {running ? (
          <LoaderIcon className="animate-spin" />
        ) : item.done ? (
          <CheckIcon className="text-brand" />
        ) : (
          <CircleDashedIcon className="text-muted-foreground" />
        )}
      </TraceIcon>
      <span className="sr-only">{t(running ? "task.session.stepRunning" : item.done ? "task.session.stepDone" : "task.session.stepOpen")}</span>
      {/* Read whole: the title is the step. */}
      <TraceTitle className="overflow-visible font-medium text-balance whitespace-normal">{item.title}</TraceTitle>
      {calls > 0 && <TraceDescription>{t("task.session.calls", { count: calls })}</TraceDescription>}
    </TraceLine>
  )
  const notes = item.notes.length > 0 && (
    // `role`: Safari drops a list's meaning once it has no marks.
    <ul role="list" className="ml-6 flex flex-col gap-0.5 text-sm text-muted-foreground">
      {item.notes.map((note, index) => (
        <li key={index} className="flex min-w-0 items-start gap-1.5">
          {note.key === kinds[1]?.key ? (
            <CornerDownRightIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/60" />
          ) : (
            <span className="label shrink-0 pt-0.5">{localize(kinds.find(kind => kind.key === note.key)?.title ?? note.key)}</span>
          )}
          <Prose className="min-w-0 text-foreground/80">{note.text}</Prose>
        </li>
      ))}
    </ul>
  )
  if (item.items.length === 0) {
    return (
      <div className="flex flex-col gap-1">
        <Trace>{line}</Trace>
        {notes}
      </div>
    )
  }
  return (
    <Trace className="gap-1">
      <TraceCollapsible open={open} onOpenChange={next => setChosen(next)}>
        <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>
        {notes && <div className="mt-1">{notes}</div>}
        <TraceCollapsibleContent hiddenUntilFound className="flex flex-col gap-2">
          {item.items.map(entry => (
            <Step key={entry.key} item={entry} live={live} taskId={taskId} />
          ))}
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

function Step({ item, live, taskId, kinds = [], last = false }: { item: Item; live: boolean; taskId: string; kinds?: LogLine[]; last?: boolean }) {
  switch (item.kind) {
    case "step":
      return <StepGroup item={item} kinds={kinds} live={live} last={last} taskId={taskId} />
    case "report":
      return <ReportCard title={item.report.title} sections={item.report.sections} />
    case "stage":
      return (
        <h2 className="flex items-center gap-3 pt-2">
          <span className="label text-foreground">{localize(item.title)}</span>
          <span aria-hidden className="h-px flex-1 bg-border" />
        </h2>
      )
    case "feedback":
      return (
        <Message align="end">
          <MessageContent>
            <Bubble align="end" variant="muted">
              {item.text && <BubbleContent className="whitespace-pre-wrap">{item.text}</BubbleContent>}
              {item.attachments && (
                <ul aria-label={t("task.session.attachments")} className="flex flex-wrap justify-end gap-1.5 px-3 pb-2 first:pt-2">
                  {item.attachments.map(path => (
                    <li key={path} className="flex items-center gap-1 border bg-background px-1.5 py-0.5 font-mono text-xs">
                      <PaperclipIcon aria-hidden className="size-3 text-muted-foreground" />
                      {path}
                    </li>
                  ))}
                </ul>
              )}
            </Bubble>
            {item.queued && <span className="text-xs text-muted-foreground">{t("task.session.queued")}</span>}
            {item.waiting && <span className="text-xs text-muted-foreground">{t("task.session.answering")}</span>}
          </MessageContent>
        </Message>
      )
    case "text":
      return (
        <Message>
          <MessageContent>
            <Prose>{item.text}</Prose>
          </MessageContent>
        </Message>
      )
    case "note":
      return <Note item={item} />
    case "log":
      // A `details`, so the browser's search finds what is in it and opens it.
      return (
        <details className="group/log text-sm text-muted-foreground">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-md outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
            {t("task.session.log", { count: item.items.length })}
            <ChevronRightIcon className="size-4 transition-transform group-open/log:rotate-90" />
          </summary>
          <div className="mt-2 mb-1 ml-[calc(--spacing(2)-1px)] flex flex-col gap-2 border-l pl-4">
            {item.items.map(entry => (
              <Step key={entry.key} item={entry} live={live} taskId={taskId} />
            ))}
          </div>
        </details>
      )
    case "thinking":
      return (
        <Trace>
          <TraceCollapsible>
            <TraceCollapsibleTrigger>
              <TraceLine>
                <TraceIcon>
                  <BrainIcon />
                </TraceIcon>
                <TraceTitle>{t("task.session.thinking")}</TraceTitle>
              </TraceLine>
            </TraceCollapsibleTrigger>
            <TraceCollapsibleContent hiddenUntilFound className="text-sm whitespace-pre-wrap">
              {item.text}
            </TraceCollapsibleContent>
          </TraceCollapsible>
        </Trace>
      )
    case "tool":
      return <Tool item={item} live={live} taskId={taskId} />
    case "result":
      return (
        <Trace>
          <TraceLine status={item.error ? "error" : undefined}>
            <TraceTitle>{item.error ? t("task.session.failed") : t("task.session.finished")}</TraceTitle>
            <TraceDescription>{t("task.session.result", { turns: item.turns, seconds: item.seconds, cost: item.cost.toFixed(2) })}</TraceDescription>
          </TraceLine>
        </Trace>
      )
  }
}

/** What is going on right now: the step, how long since anything was recorded, and the latest line of output. */
function Live({ label, detail, since }: { label: string; detail?: string; since?: string }) {
  const now = useNow(1000)
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Trace>
        <TraceLine status="running">
          <TraceTitle>{label}</TraceTitle>
          {since && <TraceDescription>{duration(now - new Date(since).getTime())}</TraceDescription>}
        </TraceLine>
      </Trace>
      {detail && <p className="truncate font-mono text-xs text-muted-foreground/80">{detail}</p>}
    </div>
  )
}

export function SessionView({
  taskId,
  events,
  fold = false,
  log,
  live,
  liveLabel,
  liveDetail,
  lead,
  empty = t("task.empty.session"),
}: {
  taskId: string
  events: TaskEvent[]
  /** Put the notes of a step behind its report, once it has one. */
  fold?: boolean
  /** The kinds of lines the shown stage's running record is made of: the record is then drawn in steps. */
  log?: LogLine[]
  live: boolean
  liveLabel?: string
  /** The latest line of output of what is running. */
  liveDetail?: string
  /** Shown above the record, e.g. the summary under review. */
  lead?: React.ReactNode
  empty?: string
}) {
  const items = useMemo(() => toItems(events, { fold, log }), [events, fold, log])
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <MessageScroller>
        <MessageScrollerViewport>
          <MessageScrollerContent className="mx-auto w-full max-w-3xl gap-3 px-6 pt-6 pb-10">
            {lead}
            {items.length === 0 && !lead && !live && <p className="text-sm text-muted-foreground">{empty}</p>}
            {items.map((item, index) => (
              <MessageScrollerItem key={item.key} messageId={item.key}>
                <Step item={item} live={live} taskId={taskId} kinds={log} last={index === items.length - 1} />
              </MessageScrollerItem>
            ))}
            {live && <Live label={liveLabel ?? t("task.live.fallback")} detail={liveDetail} since={events.at(-1)?.at} />}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>
  )
}
