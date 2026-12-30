import { useState } from "react"
import {
  ArrowRightIcon,
  ArrowUpIcon,
  ChevronRightIcon,
  CopyIcon,
  ExternalLinkIcon,
  GitPullRequestDraftIcon,
  MessageCircleQuestionMarkIcon,
  RotateCwIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { AttachButton, AttachmentList, useAttachments } from "@/components/attachments"
import type { Attached } from "@/components/attachments"
import { Button } from "@/components/ui/button"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group"
import { localize, t } from "@/i18n"
import type { Action, Task } from "@/lib/types"

type Check = { command: string; result: "passed" | "failed" | "known" | "skipped"; detail: string }

/** What the last report gives the operator to weigh before approving: every check it ran, and the sections marked for attention. */
export interface Briefing {
  checks: Check[]
  notes: { label: string; items: string[] }[]
}

function MessageBox({
  draft,
  placeholder,
  submitLabel,
  onSend,
  onAsk,
  children,
}: {
  /** Where what is being written is kept in this tab, so that it outlives a change of language or a reload. */
  draft: string
  placeholder: string
  submitLabel: string
  /** The words, and the files picked, dropped or pasted with them. */
  /** Answers whether the message was taken; what was not taken stays in the box. */
  onSend: (text: string, files: Attached[]) => Promise<boolean>
  /** Given where what is written can also go as a question, which leaves the task where it is. A question takes no files. */
  onAsk?: (text: string) => Promise<boolean>
  children?: React.ReactNode
}) {
  const [text, setText] = useState(() => {
    try {
      return sessionStorage.getItem(draft) ?? ""
    } catch {
      return ""
    }
  })
  const attachments = useAttachments()
  const { files } = attachments
  const write = (next: string) => {
    setText(next)
    try {
      if (next) sessionStorage.setItem(draft, next)
      else sessionStorage.removeItem(draft)
    } catch {
      // Without storage the text lasts as long as the page.
    }
  }
  // Files alone are a message too; a question needs words.
  const ready = Boolean(text.trim() || files.length)
  const send = async () => {
    if (!ready) return
    if (!(await onSend(text.trim(), files))) return
    write("")
    attachments.clear()
  }
  const ask = async () => {
    if (!onAsk || !text.trim()) return
    // The question is answered from the task's record, which a file sent with it would not be in.
    if (files.length) return void toast.info(t("task.dock.askWithoutFiles"))
    if (!(await onAsk(text.trim()))) return
    write("")
  }
  return (
    <InputGroup
      {...attachments.drop}
      data-dragging={attachments.dragging || undefined}
      className="bg-background shadow-none has-[textarea:focus]:border-foreground data-dragging:border-brand data-dragging:ring-3 data-dragging:ring-brand/20"
    >
      <InputGroupTextarea
        value={text}
        onChange={event => write(event.target.value)}
        onPaste={attachments.paste}
        onKeyDown={event => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault()
            void send()
          }
        }}
        aria-label={t("task.dock.message")}
        placeholder={placeholder}
        className="max-h-48 min-h-14 px-4 pt-3"
      />
      <AttachmentList files={files} onDetach={attachments.detach} />
      <InputGroupAddon align="block-end" className="px-3 pb-3">
        {attachments.picker}
        <AttachButton onClick={attachments.pick} />
        {/* At the far end, and one under the other where the pane is too narrow for both. */}
        <span className="ml-auto flex min-w-0 flex-wrap justify-end gap-2">
          {children}
          {onAsk && (
            <InputGroupButton
              variant="outline"
              size="sm"
              className="aria-disabled:pointer-events-none aria-disabled:opacity-40"
              aria-disabled={!text.trim()}
              title={t("task.dock.askHint")}
              onClick={() => void ask()}
            >
              <MessageCircleQuestionMarkIcon /> {t("task.dock.ask")}
            </InputGroupButton>
          )}
          <InputGroupButton
            variant="outline"
            size="sm"
            // `disabled` would grey the whole input group out (its `has-disabled` style).
            className="aria-disabled:pointer-events-none aria-disabled:opacity-40"
            aria-disabled={!ready}
            onClick={() => void send()}
          >
            <ArrowUpIcon /> {submitLabel}
          </InputGroupButton>
        </span>
      </InputGroupAddon>
    </InputGroup>
  )
}

/** Why a task failed: the reason in a line, and the output behind it for whoever wants to read it. */
function Failure({ error, onRetry }: { error: string; onRetry: () => void }) {
  const [headline, ...rest] = error.trim().split("\n")
  const detail = rest.join("\n").trim()
  return (
    <div className="flex flex-col gap-2 border border-destructive/30 bg-destructive/5 px-4 py-3">
      <div className="flex items-start gap-3">
        <p className="min-w-0 flex-1 text-sm font-medium text-destructive">{headline}</p>
        <Button size="sm" variant="outline" onClick={onRetry}>
          <RotateCwIcon /> {t("task.failure.retry")}
        </Button>
      </div>
      {detail && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">{t("task.failure.output", { count: rest.length })}</summary>
          <pre className="mt-2 max-h-64 overflow-auto border bg-background p-2.5 font-mono leading-relaxed whitespace-pre-wrap">{detail}</pre>
          <Button
            size="xs"
            variant="ghost"
            className="mt-1.5"
            onClick={() => navigator.clipboard.writeText(error).then(() => toast.success(t("task.failure.copied")))}
          >
            <CopyIcon /> {t("task.failure.copy")}
          </Button>
        </details>
      )}
    </div>
  )
}

/** How a check ended, as a square: the same marks the rest of the pages use for a task's state. */
const RESULT: Record<Check["result"], string> = {
  passed: "border border-foreground",
  failed: "bg-destructive",
  // Failed without the change too: not the change's doing, and drawn as what was not run is.
  known: "hatch border border-foreground/25",
  skipped: "hatch border border-foreground/25",
}

/** Failed first, then what failed without the change too and what was not run, then what passed. */
const ORDER: Check["result"][] = ["failed", "known", "skipped", "passed"]

/** The briefing in a sentence, for where there is no room to open it. */
export function BriefingLine({ briefing, className }: { briefing: Briefing; className?: string }) {
  const failed = briefing.checks.filter(check => check.result === "failed").length
  const parts = [
    ...(failed ? [t("task.dock.briefing.failed", { count: failed })] : []),
    ...briefing.notes.map(note => t("task.dock.caution", { label: note.label, count: note.items.length })),
  ]
  return parts.length ? <span className={cn("block text-sm text-foreground", className)}>{parts.join(t("task.dock.briefing.separator"))}</span> : null
}

/**
 * The briefing above the approval: one button for the checks, a square for each, and one for each section
 * marked for attention. A button opens what is behind it, one at a time; nothing is shown as an alarm, since
 * a check that fails may have failed before the change as well, which its line says.
 */
function BriefingBar({ briefing }: { briefing: Briefing }) {
  const [open, setOpen] = useState<string>()
  const { checks, notes } = briefing
  if (checks.length === 0 && notes.length === 0) return null
  const failed = checks.filter(check => check.result === "failed").length
  const tab = (id: string, children: React.ReactNode) => (
    <button
      type="button"
      aria-expanded={open === id}
      onClick={() => setOpen(open === id ? undefined : id)}
      className={cn(
        "flex items-center gap-2 border px-2.5 py-1.5 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
        open === id && "border-foreground/50 bg-muted",
      )}
    >
      {children}
      <ChevronRightIcon aria-hidden className={cn("size-3 text-muted-foreground transition-transform", open === id && "rotate-90")} />
    </button>
  )
  const note = notes.find(candidate => candidate.label === open)
  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap gap-1.5">
        {checks.length > 0 &&
          tab(
            "checks",
            <>
              <span className="text-muted-foreground">{t("task.dock.briefing.checks")}</span>
              <span aria-hidden className="flex gap-[3px]">
                {ORDER.flatMap(result => checks.filter(check => check.result === result)).map((check, index) => (
                  <span key={index} className={cn("size-2", RESULT[check.result])} />
                ))}
              </span>
              <span className={cn("tabular-nums", failed && "text-destructive")}>
                {failed
                  ? t("task.dock.briefing.failed", { count: failed })
                  : t("task.dock.briefing.passed", { count: checks.filter(check => check.result === "passed").length, total: checks.length })}
              </span>
            </>,
          )}
        {notes.map(entry => (
          <span key={entry.label} className="contents">
            {tab(
              entry.label,
              <>
                <span className="text-muted-foreground">{entry.label}</span>
                <span className="bg-highlight px-1 text-highlight-foreground tabular-nums">{entry.items.length}</span>
              </>,
            )}
          </span>
        ))}
      </div>
      {open === "checks" && (
        <ul className="mt-1.5 flex max-h-60 flex-col divide-y overflow-y-auto border text-[0.8125rem]">
          {ORDER.flatMap(result => checks.filter(check => check.result === result)).map((check, index) => (
            <li key={index} className="grid grid-cols-[auto_1fr] gap-x-2.5 gap-y-0.5 px-3 py-2">
              <span aria-hidden className={cn("mt-[0.3125rem] size-2", RESULT[check.result])} />
              <span className="min-w-0 font-mono text-xs break-words">
                <span className="sr-only">{t(`task.dock.briefing.result.${check.result}`)} </span>
                {check.command}
              </span>
              {check.detail && <span className="col-start-2 leading-relaxed text-muted-foreground">{check.detail}</span>}
            </li>
          ))}
        </ul>
      )}
      {note && (
        <ul className="mt-1.5 flex max-h-60 flex-col divide-y overflow-y-auto border text-[0.8125rem]">
          {note.items.map((item, index) => (
            <li key={index} className="grid grid-cols-[auto_1fr] gap-x-2.5 px-3 py-2 leading-relaxed">
              <span aria-hidden className="mt-[0.4375rem] size-1.5 bg-highlight outline outline-foreground/50" />
              <span className="min-w-0 break-words">{item}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** What the operator can do next, by the task's state. */
export function Dock({
  task,
  held,
  hasChanges,
  briefing,
  act,
  onApprove,
  onDiscard,
  onShowChanges,
}: {
  task: Task
  /** The title of the stage the task is held after, when it is. */
  held?: string
  hasChanges: boolean
  briefing: Briefing
  act: (action: Action, body?: Record<string, string>, files?: Attached[]) => Promise<boolean>
  onApprove: () => void
  onDiscard: () => void
  /** Given while the changes are not on screen, to bring them up. */
  onShowChanges?: () => void
}) {
  const say = (text: string, files: Attached[]) => act("message", { text }, files)
  const ask = (text: string) => act("ask", { text })
  const draft = `actor.draft.${task.id}`
  // Back in review after an approval that could not be carried out, or after a restart in the middle of one: why.
  const problem = task.status === "review" && task.error != null && (
    <p role="alert" className="border border-destructive/60 px-3 py-2 text-sm text-destructive">
      {localize(task.error)}
    </p>
  )
  // The message box is the third child in each of the states that have one: a task that goes from running to its
  // review keeps the box, and with it the files attached but not yet sent.
  switch (task.status) {
    case "review":
      // Held after a stage: its report is what there is to read, and approving lets the next stage start.
      if (task.stage) {
        return (
          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-2">
              {problem}
              <p className="px-1 text-sm">
                <span className="font-medium">{t("task.dock.stageReview", { stage: held ?? task.stage })}</span>{" "}
                <span className="text-muted-foreground">{t("task.dock.stageReviewHint")}</span>
              </p>
            </div>
            {null}
            <MessageBox draft={draft} placeholder={t("task.dock.sendBackPlaceholder")} submitLabel={t("task.dock.sendBack")} onSend={say} onAsk={ask}>
              <InputGroupButton variant="default" size="sm" className="bg-brand text-brand-foreground hover:bg-brand/90" onClick={() => void act("approve")}>
                <ArrowRightIcon /> {t("task.dock.proceed")}
              </InputGroupButton>
            </MessageBox>
          </div>
        )
      }
      // A goal's own run changes nothing and is taken by the factory itself: one that waits here could not be read,
      // and sending it back with what to change is all there is to do with it.
      if (task.role === "factory") {
        return (
          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-2">
              {problem}
              <p className="px-1 text-sm">
                <span className="font-medium">{t("task.dock.review")}</span> <span className="text-muted-foreground">{t("task.dock.runReviewHint")}</span>
              </p>
            </div>
            {null}
            <MessageBox draft={draft} placeholder={t("task.dock.sendBackPlaceholder")} submitLabel={t("task.dock.sendBack")} onSend={say} onAsk={ask} />
          </div>
        )
      }
      return (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-2">
            {problem}
            <p className="px-1 text-sm">
              <span className="font-medium">{task.repeats ? t("task.dock.repeatReview") : t("task.dock.review")}</span>{" "}
              <span className="text-muted-foreground">
                {task.repeats ? t("task.dock.repeatReviewHint") : hasChanges ? t("task.dock.reviewChanges") : t("task.dock.reviewNoChanges")}
              </span>{" "}
              {hasChanges && onShowChanges && (
                <button type="button" onClick={onShowChanges} className="cursor-pointer underline underline-offset-4 hover:text-brand">
                  {t("task.dock.openChanges")}
                </button>
              )}
            </p>
          </div>
          <BriefingBar briefing={briefing} />
          <MessageBox draft={draft} placeholder={t("task.dock.sendBackPlaceholder")} submitLabel={t("task.dock.sendBack")} onSend={say} onAsk={ask}>
            {task.repeats ? (
              // A repeat is there to be compared and never becomes a pull request: what is left to do with it is to discard it.
              <InputGroupButton variant="outline" size="sm" onClick={onDiscard}>
                <Trash2Icon /> {t("task.dock.discardRepeat")}
              </InputGroupButton>
            ) : (
              <InputGroupButton
                variant="default"
                size="sm"
                className="bg-brand text-brand-foreground hover:bg-brand/90 aria-disabled:pointer-events-none aria-disabled:opacity-40"
                aria-disabled={!hasChanges}
                onClick={() => hasChanges && onApprove()}
              >
                <GitPullRequestDraftIcon /> {t("task.dock.approve")}
              </InputGroupButton>
            )}
          </MessageBox>
        </div>
      )
    case "preparing":
    case "running":
      return (
        <div className="flex flex-col gap-2">
          {null}
          {null}
          <MessageBox draft={draft} placeholder={t("task.dock.messagePlaceholder")} submitLabel={t("task.dock.send")} onSend={say}>
            <InputGroupButton variant="ghost" size="sm" onClick={() => void act("stop")}>
              <SquareIcon /> {t("task.dock.stop")}
            </InputGroupButton>
          </MessageBox>
        </div>
      )
    case "failed":
      return <Failure error={task.error == null ? t("task.failure.fallback") : localize(task.error)} onRetry={() => void act("retry")} />
    case "done":
      return task.pr_url ? (
        <div className="flex items-center gap-3 rounded-2xl border px-4 py-3">
          <p className="min-w-0 flex-1 text-sm">
            {task.pr_state === "merged" ? t("task.dock.merged") : task.pr_state === "closed" ? t("task.dock.closed") : t("task.dock.done")}
          </p>
          <Button size="sm" render={<a href={task.pr_url} target="_blank" rel="noreferrer" />}>
            {t("task.dock.openPullRequest")} <ExternalLinkIcon />
          </Button>
        </div>
      ) : null
    case "queued":
      return <p className="px-1 text-sm text-muted-foreground">{t("task.dock.queued")}</p>
    case "publishing":
      return <p className="px-1 text-sm text-muted-foreground">{t("task.dock.publishing")}</p>
    default:
      return null
  }
}
