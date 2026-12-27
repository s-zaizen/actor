import { useCallback, useEffect, useMemo, useState } from "react"
import { ChevronLeftIcon, CornerDownRightIcon, CopyIcon, DownloadIcon, EllipsisIcon, PanelRightIcon, Trash2Icon } from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { StatusPill } from "@/components/status"
import { Prose } from "@/components/prose"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import type { Attached } from "@/components/attachments"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useDiff } from "@/features/task/changes/changes-panel"
import { parseDiff } from "@/features/task/changes/diff"
import { BriefingLine, Dock } from "@/features/task/dock"
import { PreviewChip } from "@/features/task/preview"
import type { Briefing } from "@/features/task/dock"
import { isFilled, reportOf, stageRuns, unmarked, workedTime } from "@/features/task/record/items"
import { SessionView } from "@/features/task/record/session-view"
import { PullRequestCard, SidePanel } from "@/features/task/side-panel"
import { StageStepper } from "@/features/task/stage-stepper"
import { positionOf, stepOfEvent, stepsOf } from "@/features/task/steps"
import { useTask } from "@/features/task/use-task"
import { useFactory, useNow } from "@/hooks/use-factory"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { api, stagesFor } from "@/lib/api"
import type { Action, FactoryConfig, PreviewState, Task, TaskEvent } from "@/lib/types"
import { cost, duration } from "@/lib/format"
import { isActive, statusLabel } from "@/lib/status"

/** How long the task has been at work, counting while it works; what it took since the request in the tooltip, waits included. */
function Elapsed({ task, events }: { task: Task; events: TaskEvent[] }) {
  const working = task.status === "preparing" || task.status === "running" || task.status === "publishing"
  const now = useNow(1000, isActive(task.status))
  const worked = useMemo(() => workedTime(events, working ? now : undefined), [events, working, now])
  const end = isActive(task.status) ? now : new Date(task.updated_at).getTime()
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="tabular-nums" />}>{duration(worked)}</TooltipTrigger>
      <TooltipContent>{t("task.header.worked", { since: duration(end - new Date(task.created_at).getTime()) })}</TooltipContent>
    </Tooltip>
  )
}

function TaskBody({
  task,
  events: record,
  config,
  step,
  progress,
  preview,
}: {
  task: Task
  events: TaskEvent[]
  config: FactoryConfig
  step?: string
  progress: string
  preview: PreviewState | undefined
}) {
  const { refresh } = useFactory()
  // A goal's tasks are reviewed by the factory itself: nothing in their reports is pointed out for a person to confirm.
  const ofGoal = Boolean(task.goal)
  const events = useMemo(() => (ofGoal ? unmarked(record) : record), [record, ofGoal])
  // Open where both panes fit; on a narrow screen the panel takes the session's place when asked for.
  const [panel, setPanel] = useState(() => window.matchMedia("(min-width: 64rem)").matches)
  const [confirming, setConfirming] = useState(false)
  const [approving, setApproving] = useState(false)
  const diff = useDiff(task)
  const runs = useMemo(() => stageRuns(events), [events])
  const hasChanges = Boolean(diff?.trim())
  // Read once for the whole page: a diff can be megabytes.
  const files = useMemo(() => parseDiff(diff ?? ""), [diff])
  const repository = config.repositories.find(candidate => candidate.name === task.repo)
  useEffect(refresh, [task.status, refresh])

  async function act(action: Action, body?: Record<string, string>, files?: Attached[]) {
    try {
      await api.act(task.id, action, body, files)
      // A discarded repeat leaves its figures in the comparison, on the page of the task it repeats.
      if (action === "discard") window.location.hash = href(task.repeats ? { page: "task", id: task.repeats } : { page: "home" })
      refresh()
      return true
    } catch (cause) {
      toast.error((cause as Error).message)
      // Whoever asked keeps what was to be sent: the words and the files are still theirs to send again.
      return false
    }
  }

  // The view follows the task along its path until the operator picks a step; picking the current one follows again.
  const { repo, role } = task
  const stages = useMemo(() => stagesFor(config, { repo, role }), [config, repo, role])
  const steps = useMemo(() => stepsOf(config, { repo, role }), [config, repo, role])
  const position = positionOf(task, steps)
  const current = steps[Math.min(Math.max(position, 0), steps.length - 1)].id
  const selected = steps.some(candidate => candidate.id === step) ? step! : current
  const select = useCallback(
    (id: string) => {
      window.location.hash = href({ page: "task", id: task.id, step: id === current ? undefined : id })
    },
    [task.id, current],
  )
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      // Not where the arrows mean something of their own: a field, a dialog (the enlarged picture, a confirmation), a menu, a part that scrolls by keyboard.
      if (
        event.target instanceof HTMLElement &&
        event.target.closest(
          "input, textarea, select, [contenteditable], dialog, [role=dialog], [role=alertdialog], [role=menu], [role=listbox], [role=region]",
        )
      )
        return
      const move = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0
      const next = steps[steps.findIndex(candidate => candidate.id === selected) + move]
      if (!move || !next) return
      event.preventDefault()
      select(next.id)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [steps, selected, select])

  const shown = useMemo(() => events.filter(event => stepOfEvent(event) === selected), [events, selected])
  // The last stage's report is what the operator reviews. A task from before reports has none, only a summary.
  const finalEvent = useMemo(() => {
    const ids = new Set(stages.map(stage => stage.id))
    return events.findLast(event => event.stage !== null && ids.has(event.stage) && reportOf(event))
  }, [events, stages])
  const finalReport = useMemo(() => finalEvent && reportOf(finalEvent), [finalEvent])
  const briefing = useMemo<Briefing>(() => {
    if (!finalReport) return { checks: [], notes: [] }
    const { sections } = finalReport
    // A report from before sections carried the mark takes it from the definition, where that still has the same form.
    const form = stages.find(stage => stage.id === finalEvent?.stage)?.report
    const same = form?.length === sections.length && form.every((section, index) => section.type === sections[index].type)
    return {
      checks: sections
        .flatMap(section => (section.type === "checks" ? section.value : []))
        .map(entry => ({ command: entry.command, result: entry.result, detail: localize(entry.detail) })),
      notes: sections
        .filter((section, index) => !ofGoal && (section.attention ?? (same && form?.[index].attention)) && isFilled(section))
        .map(section => ({
          label: localize(section.title),
          items:
            section.type === "text"
              ? [localize(section.value)]
              : section.type === "list"
                ? section.value.map(item => localize(item))
                : section.type === "files"
                  ? section.value.map(entry => `${entry.path} — ${localize(entry.change)}`)
                  : section.type === "checks"
                    ? section.value.map(entry => [entry.command, localize(entry.detail)].filter(Boolean).join(" — "))
                    : section.type === "images"
                      ? section.value.map(entry => localize(entry.caption))
                      : section.value.map(row => row.join(" — ")),
        })),
    }
  }, [finalReport, finalEvent, stages, ofGoal])
  const index = steps.findIndex(candidate => candidate.id === selected)
  const title = steps[index].title
  const live = isActive(task.status) && selected === current
  const liveLabel =
    task.status === "queued"
      ? t("task.live.queued")
      : task.status === "preparing"
        ? t("task.live.preparing")
        : task.status === "publishing"
          ? t("task.live.publishing")
          : t("task.live.running", { stage: title })
  const empty =
    selected === "review"
      ? t("task.empty.review")
      : selected === "publish"
        ? t("task.empty.publish")
        : index > position
          ? t("task.empty.notStarted", { stage: title })
          : t("task.empty.stage")
  // Under review: the last stage's report above the record, and the pull request the approval will open.
  const reviewing = selected === "review" && Boolean(task.summary) && position >= index
  const lead = !reviewing ? undefined : finalReport ? (
    task.pr_body && <PullRequestCard task={task} />
  ) : (
    <div className="flex flex-col gap-4">
      <div className="border bg-muted/30 px-5 py-4">
        <p className="label mb-2">{t("task.summary.heading")}</p>
        <Prose>{task.summary ?? ""}</Prose>
      </div>
      <PullRequestCard task={task} />
    </div>
  )
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-col gap-3 border-b px-4 pt-4 pb-3.5 sm:px-6">
        {/* On a narrow screen the title takes a line of its own under the controls; beside them it would be cut to a word. */}
        <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button variant="ghost" size="icon-sm" className="-ml-2" render={<a href={href({ page: "home" })} aria-label={t("task.header.home")} />}>
                  <ChevronLeftIcon />
                </Button>
              }
            />
            <TooltipContent>{t("task.header.home")}</TooltipContent>
          </Tooltip>
          <h1
            tabIndex={-1}
            title={task.title}
            className="order-last min-w-0 grow basis-full pt-0.5 font-sans text-base leading-snug font-semibold tracking-tight sm:order-none sm:basis-0 sm:text-lg"
          >
            <span className="line-clamp-2 w-fit max-w-full" style={{ viewTransitionName: `task-${task.id}` }}>
              {task.title}
            </span>
          </h1>
          <div className="ml-auto flex items-start gap-3">
            <StatusPill status={task.status} label={statusLabel(task)} />
            <PreviewChip task={task} preview={preview} />
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button variant="ghost" size="icon-sm" aria-pressed={panel} aria-label={t("task.header.togglePanel")} onClick={() => setPanel(open => !open)}>
                    <PanelRightIcon />
                  </Button>
                }
              />
              <TooltipContent>{t("task.header.panel")}</TooltipContent>
            </Tooltip>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="ghost" size="icon-sm" aria-label={t("task.header.more")}>
                    <EllipsisIcon />
                  </Button>
                }
              />
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuItem
                  disabled={!task.branch}
                  onClick={() => navigator.clipboard.writeText(task.branch ?? "").then(() => toast.success(t("task.header.branchCopied")))}
                >
                  <CopyIcon /> {t("task.header.copyBranch")}
                </DropdownMenuItem>
                <DropdownMenuItem render={<a href={`/api/tasks/${task.id}/export`} download />}>
                  <DownloadIcon /> {t("task.header.export")}
                </DropdownMenuItem>
                {task.status !== "done" && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => setConfirming(true)}>
                      <Trash2Icon /> {t("task.header.discard")}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <StageStepper task={task} steps={steps} position={position} runs={runs} selected={selected} onSelect={select} />
          {selected !== current && (
            <Button variant="ghost" size="xs" className="text-muted-foreground" onClick={() => select(current)}>
              <CornerDownRightIcon /> {t("task.header.toCurrent")}
            </Button>
          )}
          <span className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {task.repeats && (
              <a
                href={href({ page: "task", id: task.repeats })}
                className="bg-highlight px-1.5 py-0.5 text-highlight-foreground underline-offset-4 hover:underline"
              >
                {t("task.header.repeatOf", { id: task.repeats })}
              </a>
            )}
            <span className="border px-1.5 py-0.5 font-mono">{task.repo}</span>
            {task.node && (
              <Tooltip>
                <TooltipTrigger render={<span className="font-mono" />}>@{task.node}</TooltipTrigger>
                <TooltipContent>{t("task.header.node")}</TooltipContent>
              </Tooltip>
            )}
            <Elapsed task={task} events={events} />
            {task.cost_usd > 0 && (
              <Tooltip>
                <TooltipTrigger render={<span className="tabular-nums" />}>{cost(task.cost_usd)}</TooltipTrigger>
                <TooltipContent>{t("task.header.cost")}</TooltipContent>
              </Tooltip>
            )}
          </span>
        </div>
      </header>

      <div className="@container min-h-0 flex-1">
        <div className={cn("grid h-full min-h-0 grid-cols-1", panel && "@4xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]")}>
          <section className={cn("flex min-h-0 flex-col", panel && "@max-4xl:hidden")}>
            <div className="session-pane min-h-0 flex-1">
              <SessionView
                key={selected}
                taskId={task.id}
                events={shown}
                log={stages.find(stage => stage.id === selected)?.log}
                live={live}
                liveLabel={liveLabel}
                liveDetail={progress}
                report={reviewing ? finalReport : undefined}
                lead={lead}
                empty={empty}
              />
            </div>
            <div className="mx-auto w-full max-w-3xl shrink-0 px-6 pb-5">
              <Dock
                task={task}
                held={localize(stages.find(stage => stage.id === task.stage)?.title) || undefined}
                hasChanges={hasChanges}
                briefing={briefing}
                act={act}
                onApprove={() => setApproving(true)}
                onDiscard={() => setConfirming(true)}
                onShowChanges={panel ? undefined : () => setPanel(true)}
              />
            </div>
          </section>
          {panel && (
            <aside className="min-h-0 bg-muted/20 @4xl:border-l">
              <SidePanel task={task} files={files} loading={diff === undefined} report={finalReport} />
            </aside>
          )}
        </div>
      </div>

      <AlertDialog open={approving} onOpenChange={setApproving}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("task.approve.title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("task.approve.description", {
                count: files.length,
                repository: repository?.github ?? task.repo,
                base: repository?.base || t("task.approve.defaultBranch"),
              })}
              <BriefingLine briefing={briefing} className="mt-3" />
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("task.approve.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => (setApproving(false), void act("approve"))}>{t("task.approve.confirm")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("task.discard.title")}</AlertDialogTitle>
            <AlertDialogDescription>{task.repeats ? t("task.discard.repeatDescription") : t("task.discard.description")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("task.discard.cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => (setConfirming(false), void act("discard"))}>
              {t("task.discard.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** One task: its record step by step, what the operator can do next, and its changes beside them. */
export function TaskPage({ id, step }: { id: string; step?: string }) {
  const { config, tasks } = useFactory()
  const stream = useTask(id)
  const { events, missing, progress, preview } = stream
  // The list already has the task, so the page opens on it instead of a placeholder.
  const task = stream.task ?? tasks.find(candidate => candidate.id === id)
  if (missing) {
    return (
      <div className="grid h-full place-items-center text-sm text-muted-foreground">
        <p>
          {t("task.missing.text")}
          <a href={href({ page: "home" })} className="text-foreground underline underline-offset-4">
            {t("task.missing.home")}
          </a>
        </p>
      </div>
    )
  }
  if (!task || !config) {
    return (
      <div className="flex flex-col gap-3 p-6">
        <Skeleton className="h-7 w-1/2" />
        <Skeleton className="h-7 w-2/3" />
      </div>
    )
  }
  return <TaskBody task={task} events={events} config={config} step={step} progress={progress} preview={preview} />
}
