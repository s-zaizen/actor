import { useEffect, useRef, useState } from "react"
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, CpuIcon, GaugeIcon, GitBranchIcon, OctagonPauseIcon } from "lucide-react"
import { toast } from "sonner"

import { AttachButton, AttachmentList, useAttachments } from "@/components/attachments"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group"
import { Kbd } from "@/components/ui/kbd"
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

/** Where a task starts: the request, and the repository it changes. What runs beside it is not chosen here. */
export function Composer({ autoFocus = false }: { autoFocus?: boolean }) {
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
  const definedEffort = stages.some(stage => stage.effort)
    ? stages.map(stage => `${localize(stage.title)} ${stage.effort ?? config?.effort ?? claudeDefault}`).join(t("common.list.separator"))
    : (config?.effort ?? claudeDefault)

  // What the task would cost and take, asked again whenever what it would run with changes.
  const repoName = selected?.name
  useEffect(() => {
    if (!repoName) return
    let live = true
    api.estimate(repoName, { model, effort }).then(
      found => live && setEstimated(found),
      () => live && setEstimated(undefined),
    )
    return () => {
      live = false
    }
  }, [repoName, model, effort])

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
      const task = await api.create({ prompt, repo: selected.name, hold: holdAt?.id, model, effort, gates, files })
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
          placeholder={t("shell.composer.placeholder")}
          className="max-h-80 min-h-28 px-4 pt-4 text-[0.95rem] leading-relaxed"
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
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <InputGroupButton variant="outline" size="sm" title={t("shell.composer.modelHint")} data-chosen={model ? "" : undefined} className={CHOSEN}>
                  {/* The words go out of sight on a narrow page, and are still the button's name there. */}
                  <CpuIcon />{" "}
                  <span className="sr-only @xl/page:not-sr-only">
                    {model ? (models.find(entry => entry.id === model)?.name ?? model) : t("shell.composer.model")}
                  </span>{" "}
                  <ChevronDownIcon className="opacity-60" />
                </InputGroupButton>
              }
            />
            <DropdownMenuContent className="max-h-96 min-w-64">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t("shell.composer.modelLabel")}</DropdownMenuLabel>
                <DropdownMenuItem onClick={() => chooseModel(undefined)}>
                  <span className="flex-1">{t("shell.composer.asDefined", { value: config?.model ?? claudeDefault })}</span>
                  {!model && <CheckIcon />}
                </DropdownMenuItem>
                {models.map(entry => (
                  <DropdownMenuItem key={entry.id} onClick={() => chooseModel(entry.id)}>
                    <span className="flex-1">{entry.name}</span>
                    {entry.id === model && <CheckIcon />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* A button of its own: under the models, a long list, the efforts were out of sight. */}
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <InputGroupButton variant="outline" size="sm" title={t("shell.composer.effortHint")} data-chosen={effort ? "" : undefined} className={CHOSEN}>
                  <GaugeIcon />{" "}
                  <span className="sr-only @xl/page:not-sr-only">
                    {effort ? (
                      <>
                        <span className="sr-only">{t("shell.composer.effort")} </span>
                        <span className="font-mono">{effort}</span>
                      </>
                    ) : (
                      t("shell.composer.effort")
                    )}
                  </span>{" "}
                  <ChevronDownIcon className="opacity-60" />
                </InputGroupButton>
              }
            />
            <DropdownMenuContent className="min-w-72">
              <DropdownMenuGroup>
                <DropdownMenuLabel>{t("definition.effort.label")}</DropdownMenuLabel>
                <DropdownMenuItem onClick={() => setEffort(undefined)}>
                  <span className="flex-1 text-pretty">{t("shell.composer.asDefined", { value: definedEffort })}</span>
                  {!effort && <CheckIcon />}
                </DropdownMenuItem>
                {EFFORTS.map(level => (
                  <DropdownMenuItem key={level} disabled={!takes(efforts, level)} onClick={() => setEffort(level)}>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="font-mono">{level}</span>
                      <span className="text-xs text-pretty text-muted-foreground">
                        {takes(efforts, level) ? t(`definition.effort.notes.${level}`) : t("shell.composer.notTaken")}
                      </span>
                    </span>
                    {level === effort && <CheckIcon />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* Where the task waits for you, in one menu: after its first stage whatever it finds, and where a workflow's review condition holds. */}
          {(first || gated) && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <InputGroupButton
                    variant="outline"
                    size="sm"
                    title={t("shell.composer.reviewHint")}
                    data-chosen={holdAt || gates ? "" : undefined}
                    className={CHOSEN}
                  >
                    <OctagonPauseIcon />{" "}
                    <span className="sr-only @xl/page:not-sr-only">
                      {[
                        holdAt && t("shell.composer.hold", { stage: localize(holdAt.title) }),
                        gates && `${t("shell.composer.gates")} ${t(`shell.composer.gatesAre.${gates}`)}`,
                      ]
                        .filter(Boolean)
                        .join(t("common.list.separator")) || t("shell.composer.review")}
                    </span>{" "}
                    <ChevronDownIcon className="opacity-60" />
                  </InputGroupButton>
                }
              />
              <DropdownMenuContent className="min-w-72">
                {first && (
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t("shell.composer.always")}</DropdownMenuLabel>
                    <DropdownMenuCheckboxItem
                      checked={hold}
                      onCheckedChange={checked => {
                        localStorage.setItem(HOLD_KEY, checked ? "1" : "0")
                        setHold(checked)
                      }}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span>{t("shell.composer.hold", { stage: localize(first.title) })}</span>
                        <span className="text-xs text-pretty text-muted-foreground">{t("shell.composer.holdHint", { stage: localize(first.title) })}</span>
                      </span>
                    </DropdownMenuCheckboxItem>
                  </DropdownMenuGroup>
                )}
                {first && gated && <DropdownMenuSeparator />}
                {gated && (
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>{t("definition.advanced.gates")}</DropdownMenuLabel>
                    <DropdownMenuItem onClick={() => setGates(undefined)}>
                      <span className="flex-1 text-pretty">
                        {t("shell.composer.asDefined", { value: t(`shell.composer.gatesAre.${config?.gates === false ? "off" : "on"}`) })}
                      </span>
                      {!gates && <CheckIcon />}
                    </DropdownMenuItem>
                    {(["on", "off"] as const).map(choice => (
                      <DropdownMenuItem key={choice} onClick={() => setGates(choice)}>
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span>{t(choice === "on" ? "shell.composer.gatesOn" : "shell.composer.gatesOff")}</span>
                          <span className="text-xs text-pretty text-muted-foreground">
                            {t(choice === "on" ? "shell.composer.gatesOnNote" : "shell.composer.gatesOffNote")}
                          </span>
                        </span>
                        {gates === choice && <CheckIcon />}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuGroup>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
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
              aria-label={t("shell.composer.startTask")}
            >
              {t("shell.composer.start")} <ArrowUpIcon />
            </InputGroupButton>
          </span>
        </InputGroupAddon>
      </InputGroup>
      {/* The way the task will go, under the box: in the row of buttons it broke into three lines. */}
      <p className="label mt-2 px-0.5">
        {stages.map(stage => (stage === holdAt ? `${localize(stage.title)} → [${t("common.steps.review")}]` : localize(stage.title))).join(" → ")} → [
        {t("common.steps.review")}] → {t("common.steps.publish")}
      </p>
      {estimated && (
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
