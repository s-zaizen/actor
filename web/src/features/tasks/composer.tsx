import { useEffect, useRef, useState } from "react"
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, CpuIcon, GaugeIcon, GitBranchIcon, HandIcon, PaperclipIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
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
import { cost, duration, size } from "@/lib/format"

const REPO_KEY = "actor.repo"
const HOLD_KEY = "actor.hold"

/** A button whose choice is not the definition's: on the highlight, also in the dark, where the outline's own dark ground would stay under the dark words. */
const CHOSEN = "data-chosen:border-foreground/60 data-chosen:bg-highlight data-chosen:text-highlight-foreground dark:data-chosen:bg-highlight"

/** A file to hand over with the request, and the path it keeps there: a dropped folder keeps its layout. */
interface Attached {
  file: File
  path: string
}

/** Everything in what was dropped: the files themselves, and the files of any folder among them. */
async function droppedFiles(transfer: DataTransfer): Promise<Attached[]> {
  const entries = [...transfer.items].map(item => item.webkitGetAsEntry?.()).filter(entry => entry != null)
  if (entries.length === 0) return [...transfer.files].map(file => ({ file, path: file.name }))
  const found: Attached[] = []
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject))
      found.push({ file, path: entry.fullPath.replace(/^\//, "") })
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader()
      // A reader hands a folder over in batches, and an empty batch ends it.
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
        if (batch.length === 0) break
        for (const child of batch) await walk(child)
      }
    }
  }
  for (const entry of entries) await walk(entry)
  return found
}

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
  // Without the list the definition's model is still there to run with.
  const { models = [] } = useModels()
  const [estimated, setEstimated] = useState<Estimate>()
  const [sending, setSending] = useState(false)
  const [files, setFiles] = useState<Attached[]>([])
  const [dragging, setDragging] = useState(false)
  const textarea = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  // A file added again under the same path replaces the earlier one.
  const attach = (added: Attached[]) => setFiles(current => [...current.filter(entry => !added.some(other => other.path === entry.path)), ...added])

  const repositories = config?.repositories ?? []
  const selected = repositories.find(candidate => candidate.name === repo) ?? repositories[0]
  // Waiting after the last stage is the review itself, so a line of one stage has nothing to hold at.
  const stages = selected?.stages ?? config?.stages ?? []
  const first = stages.length > 1 ? stages[0] : undefined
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
      const task = await api.create({ prompt, repo: selected.name, hold: hold ? first?.id : undefined, model, effort, files })
      setPrompt("")
      setModel(undefined)
      setEffort(undefined)
      setFiles([])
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
      onDragOver={event => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={event => !event.currentTarget.contains(event.relatedTarget as Node | null) && setDragging(false)}
      onDrop={event => {
        if (!event.dataTransfer.types.includes("Files")) return
        event.preventDefault()
        setDragging(false)
        void droppedFiles(event.dataTransfer).then(attach, cause => toast.error((cause as Error).message))
      }}
    >
      <InputGroup
        data-dragging={dragging || undefined}
        className="bg-background shadow-none has-[textarea:focus]:border-foreground data-dragging:border-brand data-dragging:ring-3 data-dragging:ring-brand/20"
      >
        <InputGroupTextarea
          ref={textarea}
          value={prompt}
          autoFocus={autoFocus}
          onChange={event => setPrompt(event.target.value)}
          onPaste={event => {
            // A pasted screenshot or file becomes an attachment; pasted text stays text.
            const pasted = [...event.clipboardData.files]
            if (pasted.length === 0) return
            event.preventDefault()
            // A browser names every pasted screenshot the same: one more gets a name of its own, where a file picked again replaces itself.
            const taken = new Set(files.map(entry => entry.path))
            const free = (name: string) => {
              let path = name
              for (let count = 2; taken.has(path); count++) path = name.replace(/(\.[^./]*)?$/, `-${count}$1`)
              taken.add(path)
              return path
            }
            attach(pasted.map(file => ({ file, path: free(file.name) })))
          }}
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
        {files.length > 0 && (
          <InputGroupAddon align="block-end" className="flex-wrap gap-1.5 px-3 pb-0">
            <ul aria-label={t("shell.composer.attachments")} className="flex min-w-0 flex-wrap gap-1.5">
              {files.map(entry => (
                <li key={entry.path} className="flex max-w-full items-center gap-1.5 border py-0.5 pr-0.5 pl-2 font-mono text-xs text-foreground">
                  <span className="truncate">{entry.path}</span>
                  <span className="shrink-0 text-muted-foreground">{size(entry.file.size)}</span>
                  <button
                    type="button"
                    aria-label={t("shell.composer.detach", { path: entry.path })}
                    onClick={() => setFiles(current => current.filter(other => other !== entry))}
                    className="grid size-5 shrink-0 cursor-pointer place-items-center text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    <XIcon className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          </InputGroupAddon>
        )}
        {/* On a narrow page the row breaks before the button that starts the task rather than pushing it out of the box. */}
        <InputGroupAddon align="block-end" className="flex-wrap gap-2 px-3 pb-3">
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={event => {
              attach([...(event.target.files ?? [])].map(file => ({ file, path: file.name })))
              event.target.value = ""
            }}
          />
          <InputGroupButton variant="outline" size="sm" aria-label={t("shell.composer.attachFile")} onClick={() => picker.current?.click()}>
            <PaperclipIcon /> <span className="hidden @xl/page:inline">{t("shell.composer.attach")}</span>
          </InputGroupButton>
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
          {first && (
            <InputGroupButton
              variant="outline"
              size="sm"
              aria-pressed={hold}
              title={t("shell.composer.holdHint", { stage: localize(first.title) })}
              className="aria-pressed:border-foreground/60 aria-pressed:bg-highlight aria-pressed:text-highlight-foreground dark:aria-pressed:bg-highlight"
              onClick={() => {
                localStorage.setItem(HOLD_KEY, hold ? "0" : "1")
                setHold(!hold)
              }}
            >
              <HandIcon /> <span className="sr-only @xl/page:not-sr-only">{t("shell.composer.hold", { stage: localize(first.title) })}</span>
            </InputGroupButton>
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
        {stages
          .map((stage, index) => (hold && first && index === 0 ? `${localize(stage.title)} → [${t("common.steps.review")}]` : localize(stage.title)))
          .join(" → ")}{" "}
        → [{t("common.steps.review")}] → {t("common.steps.publish")}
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
