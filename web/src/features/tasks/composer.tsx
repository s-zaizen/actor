import { useEffect, useId, useRef, useState } from "react"
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, GitBranchIcon, SlidersHorizontalIcon } from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { AttachButton, AttachmentList, useAttachments } from "@/components/attachments"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group"
import { Kbd } from "@/components/ui/kbd"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import { useFactory } from "@/hooks/use-factory"
import { useModels } from "@/hooks/use-models"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { effortsOfTask, takes } from "@/lib/models"
import { EFFORTS } from "@/lib/types"
import type { Estimate } from "@/lib/types"
import { cost, duration } from "@/lib/format"

const REPO_KEY = "actor.repo"
const HOLD_KEY = "actor.hold"

/** A button whose choice is not the definition's: on the highlight, also in the dark, where the outline's own dark ground would stay under the dark words. */
const CHOSEN = "data-chosen:border-foreground/60 data-chosen:bg-highlight data-chosen:text-highlight-foreground dark:data-chosen:bg-highlight"

// One line, whatever is chosen: a long name is cut, and read whole in the list.
const SELECT =
  "select-base h-8 w-full min-w-0 overflow-hidden rounded-lg border border-field bg-transparent px-2.5 text-sm text-ellipsis whitespace-nowrap dark:bg-input/30"

/** One of a request's own settings: its name over its field. */
function Setting({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs">
        {label}
      </label>
      {children(id)}
    </div>
  )
}

/** What a request starts: one task, or a goal, which takes several tasks and begins with this one. */
export type Kind = "task" | "goal"

/**
 * Where work starts: the request, the files that go with it, the repository it changes, and behind one button the
 * model and the effort that this request has of its own, and for a task the place where it waits. The same row
 * for a task and for a goal. What was typed and chosen stays when the kind is changed. What runs beside the
 * repository is not chosen here.
 */
export function Composer({ autoFocus = false, kind = "task" }: { autoFocus?: boolean; kind?: Kind }) {
  const { config, refresh } = useFactory()
  const [prompt, setPrompt] = useState("")
  const [repo, setRepo] = useState(() => localStorage.getItem(REPO_KEY) ?? "")
  // Whether the task waits after its first stage, so the plan can be read before the work is done.
  const [hold, setHold] = useState(() => localStorage.getItem(HOLD_KEY) === "1")
  // A model and an effort for this task alone; the definition's when left as they are. Not remembered: the next task starts from the definition again.
  const [model, setModel] = useState<string>()
  const [effort, setEffort] = useState<string>()
  // Whether this task's workflows stop at their gates, where it is not to go as the factory settings say. Not remembered either.
  const [gates, setGates] = useState<"on" | "off">()
  // Without the list the definition's model is still there to run with.
  const { models = [] } = useModels()
  const [estimated, setEstimated] = useState<Estimate>()
  const [sending, setSending] = useState(false)
  const attachments = useAttachments()
  const { files } = attachments
  const textarea = useRef<HTMLTextAreaElement>(null)

  const repositories = config?.repositories ?? []
  const selected = repositories.find(candidate => candidate.name === repo) ?? repositories[0]
  // Waiting after the last stage is the review itself, so a line of one stage has nothing to hold at.
  const stages = selected?.stages ?? config?.stages ?? []
  const first = stages.length > 1 ? stages[0] : undefined
  const holdAt = hold ? first : undefined
  const gated = stages.some(stage => stage.gate)
  // The efforts every stage takes on the model it would run on; the others cannot be chosen.
  const efforts = effortsOfTask(stages, model, config?.model, models)
  const claudeDefault = t("shell.composer.claudeDefault")
  // The definition's effort, or each stage's where a stage has its own.
  const staged = stages.some(stage => stage.effort)
  const definedEffort = staged
    ? stages.map(stage => `${localize(stage.title)} ${stage.effort ?? config?.effort ?? claudeDefault}`).join(t("common.list.separator"))
    : (config?.effort ?? claudeDefault)
  // What this request has of its own, in the button's words; nothing while all is as the factory settings say.
  const own = [
    model && (models.find(entry => entry.id === model)?.name ?? model),
    effort,
    // Where it waits is a task's to choose; a goal's tasks do not stop on the way.
    kind === "task" && holdAt && t("shell.composer.hold", { stage: localize(holdAt.title) }),
    kind === "task" && gates && `${t("shell.composer.gates")} ${t(`shell.composer.gatesAre.${gates}`)}`,
  ].filter((entry): entry is string => Boolean(entry))

  // What the task would cost and take, asked again whenever what it would run with changes.
  const repoName = selected?.name
  useEffect(() => {
    // A goal is not estimated: how many tasks it takes is not known when it starts.
    if (!repoName || kind === "goal") return
    let live = true
    api.estimate(repoName, { model, effort }).then(
      found => live && setEstimated(found),
      () => live && setEstimated(undefined),
    )
    return () => {
      live = false
    }
  }, [repoName, model, effort, kind])

  /** A model for this task alone; an effort it does not take goes back to the definition's. */
  const chooseModel = (next: string | undefined) => {
    setModel(next)
    if (effort && !takes(effortsOfTask(stages, next, config?.model, models), effort)) setEffort(undefined)
  }

  // `c` anywhere outside a field starts a new request.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (event.key !== "c" || event.metaKey || event.ctrlKey || event.altKey) return
      if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return
      event.preventDefault()
      textarea.current?.focus()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  async function submit() {
    if (!prompt.trim() || !selected || sending) return
    setSending(true)
    try {
      const task = await api.create(
        // A goal's task takes the model and the effort set here as any task does, and does not stop on the way: no
        // wait after its first workflow, and no review condition judged.
        kind === "goal"
          ? { prompt, repo: selected.name, model, effort, gates: "off", goal: "new", files }
          : { prompt, repo: selected.name, hold: holdAt?.id, model, effort, gates, files },
      )
      setPrompt("")
      setModel(undefined)
      setEffort(undefined)
      setGates(undefined)
      attachments.clear()
      refresh()
      window.location.hash = href({ page: "task", id: task.id })
    } catch (cause) {
      toast.error((cause as Error).message)
    } finally {
      setSending(false)
    }
  }

  return (
    <form
      onSubmit={event => {
        event.preventDefault()
        void submit()
      }}
      {...attachments.drop}
    >
      <InputGroup
        data-dragging={attachments.dragging || undefined}
        className="bg-background shadow-none has-[textarea:focus]:border-foreground data-dragging:border-brand data-dragging:ring-3 data-dragging:ring-brand/20"
      >
        <InputGroupTextarea
          ref={textarea}
          value={prompt}
          autoFocus={autoFocus}
          onChange={event => setPrompt(event.target.value)}
          onPaste={attachments.paste}
          onKeyDown={event => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              void submit()
            }
          }}
          aria-label={t("shell.composer.request")}
          placeholder={t(kind === "goal" ? "shell.composer.goalPlaceholder" : "shell.composer.placeholder")}
          // A goal's placeholder is one line, and the box is as tall as its placeholder: the stylesheet's smallest
          // size for a control stands over `min-h-28`. Room for a few lines of an idea is asked for by name.
          className={cn("max-h-80 min-h-28 px-4 pt-4 text-[0.95rem] leading-relaxed", kind === "goal" && "min-h-24!")}
        />
        <AttachmentList files={files} onDetach={attachments.detach} />
        {/* On a narrow page the row breaks before the button that starts the task rather than pushing it out of the box. */}
        <InputGroupAddon align="block-end" className="flex-wrap gap-2 px-3 pb-3">
          {attachments.picker}
          <AttachButton onClick={attachments.pick} wide="@xl/page:inline" />
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <InputGroupButton variant="outline" size="sm">
                  <GitBranchIcon /> {selected?.name ?? t("shell.composer.repository")} <ChevronDownIcon className="opacity-60" />
                </InputGroupButton>
              }
            />
            <DropdownMenuContent className="min-w-56">
              {repositories.map(repository => (
                <DropdownMenuItem
                  key={repository.name}
                  onClick={() => {
                    setRepo(repository.name)
                    localStorage.setItem(REPO_KEY, repository.name)
                  }}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span>{repository.name}</span>
                    <span className="truncate text-xs text-muted-foreground">
                      {repository.github} · {repository.base}
                      {repository.recipe?.services.length
                        ? ` · + ${repository.recipe.services.map(service => service.name).join(t("common.list.separator"))}`
                        : ""}
                    </span>
                  </span>
                  {repository.name === selected?.name && <CheckIcon />}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {/* What a request may set for itself, behind one button, for a task and a goal alike: the model, the effort, and where it waits for you. */}
          <Popover>
            <PopoverTrigger
              render={
                <InputGroupButton
                  variant="outline"
                  size="sm"
                  title={t(kind === "goal" ? "shell.composer.settingsHintGoal" : "shell.composer.settingsHint")}
                  data-chosen={own.length ? "" : undefined}
                  className={CHOSEN}
                >
                  {/* The words go out of sight on a narrow page, and are still the button's name there. */}
                  <SlidersHorizontalIcon />{" "}
                  <span className="sr-only @xl/page:not-sr-only">
                    {own.length ? (
                      <>
                        <span className="sr-only">{t("shell.composer.settings")} </span>
                        <span className="inline-block max-w-44 truncate align-bottom">{own.join(t("common.list.separator"))}</span>
                      </>
                    ) : (
                      t("shell.composer.settings")
                    )}
                  </span>{" "}
                  <ChevronDownIcon className="opacity-60" />
                </InputGroupButton>
              }
            />
            <PopoverContent align="start" className="w-80">
              <PopoverTitle>{t("shell.composer.settingsTitle")}</PopoverTitle>
              <Setting label={t("shell.composer.modelLabel")}>
                {id => (
                  <select id={id} value={model ?? ""} onChange={event => chooseModel(event.target.value || undefined)} className={SELECT}>
                    <option value="">{t("shell.composer.asDefined", { value: config?.model ?? claudeDefault })}</option>
                    {models.map(entry => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                )}
              </Setting>
              <Setting label={t("definition.effort.label")}>
                {id => (
                  <select id={id} value={effort ?? ""} onChange={event => setEffort(event.target.value || undefined)} className={SELECT}>
                    {/* Where the workflows have efforts of their own, the list of them is too long for a line: it stands under the field. */}
                    <option value="">{t("shell.composer.asDefined", { value: staged ? t("shell.composer.perStage") : definedEffort })}</option>
                    {EFFORTS.map(level => (
                      // One the task's model does not take cannot be chosen.
                      <option key={level} value={level} disabled={!takes(efforts, level)}>
                        {level}
                      </option>
                    ))}
                  </select>
                )}
              </Setting>
              {staged && !effort && <p className="-mt-1.5 text-xs text-pretty text-muted-foreground">{definedEffort}</p>}
              {/* Where the work waits for you: after its first stage whatever it finds, and where a workflow's review condition holds. */}
              {kind === "task" && (first || gated) && (
                <fieldset className="flex min-w-0 flex-col gap-2.5">
                  <legend className="mb-2 text-xs">{t("shell.composer.review")}</legend>
                  {first && (
                    <label className="flex cursor-pointer items-start gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={hold}
                        onChange={event => {
                          localStorage.setItem(HOLD_KEY, event.target.checked ? "1" : "0")
                          setHold(event.target.checked)
                        }}
                        className="mt-0.5 size-4 shrink-0 cursor-pointer accent-foreground"
                      />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span>{t("shell.composer.hold", { stage: localize(first.title) })}</span>
                        <span className="text-xs text-pretty text-muted-foreground">{t("shell.composer.holdHint", { stage: localize(first.title) })}</span>
                      </span>
                    </label>
                  )}
                  {gated && (
                    <Setting label={t("shell.composer.gates")}>
                      {id => (
                        <select id={id} value={gates ?? ""} onChange={event => setGates((event.target.value || undefined) as typeof gates)} className={SELECT}>
                          <option value="">
                            {t("shell.composer.asDefined", { value: t(`shell.composer.gatesAre.${config?.gates === false ? "off" : "on"}`) })}
                          </option>
                          <option value="on">{t("shell.composer.gatesOn")}</option>
                          <option value="off">{t("shell.composer.gatesOff")}</option>
                        </select>
                      )}
                    </Setting>
                  )}
                </fieldset>
              )}
              <p className="text-xs text-muted-foreground">{t(kind === "goal" ? "shell.composer.settingsNoteGoal" : "shell.composer.settingsNote")}</p>
            </PopoverContent>
          </Popover>
          <span className="ml-auto flex items-center gap-2">
            <span className="hidden items-center gap-1 text-xs text-muted-foreground @xl/page:flex">
              <Kbd>⌘</Kbd>
              <Kbd>↵</Kbd>
            </span>
            <InputGroupButton
              type="submit"
              variant="default"
              size="sm"
              // `disabled` would grey the whole input group out (its `has-disabled` style).
              className="aria-disabled:pointer-events-none aria-disabled:opacity-40"
              aria-disabled={!prompt.trim() || !selected || sending}
              aria-label={kind === "task" ? t("shell.composer.startTask") : undefined}
            >
              {t(kind === "task" ? "shell.composer.start" : "shell.composer.startGoal")} <ArrowUpIcon />
            </InputGroupButton>
          </span>
        </InputGroupAddon>
      </InputGroup>
      {/* What starting does, under the box. For a goal: what is true of this version, which makes its first task and no more. */}
      {kind === "goal" && <p className="label mt-2 px-0.5 normal-case">{t("shell.composer.goalLine")}</p>}
      {/* The way the task will go: in the row of buttons it broke into three lines. */}
      {kind === "task" && (
        <p className="label mt-2 px-0.5">
          {stages.map(stage => (stage === holdAt ? `${localize(stage.title)} → [${t("common.steps.review")}]` : localize(stage.title))).join(" → ")} → [
          {t("common.steps.review")}] → {t("common.steps.publish")}
        </p>
      )}
      {kind === "task" && estimated && (
        <p className="label mt-1 px-0.5">
          {estimated.runs === 0
            ? t("shell.composer.estimateNone")
            : t(estimated.missing.length ? "shell.composer.estimatePart" : "shell.composer.estimate", {
                cost: cost(estimated.cost),
                time: duration(estimated.seconds * 1000),
                runs: estimated.runs,
                missing: estimated.missing.map(title => localize(title)).join(t("common.list.separator")),
              })}
        </p>
      )}
    </form>
  )
}
