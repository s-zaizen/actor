import { useId, useRef, useState } from "react"
import { cn } from "cn"
import { ArrowDownIcon, ArrowUpIcon, PlusIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { Code } from "@/features/factory/definition/shared"
import { t } from "@/i18n"
import { api } from "@/lib/api"
import { shortDate } from "@/lib/format"
import { draftRecipe, newService, recipeDraft, recipeText } from "@/lib/recipe"
import type { RecipeDraft, ServiceDraft } from "@/lib/recipe"
import type { Recipe } from "@/lib/types"

const MONO = "font-mono text-xs md:text-xs"

/** A field of the form: its label above it, what it is for below it. */
function Field({
  label,
  help,
  className,
  children,
}: {
  label: string
  help?: string
  className?: string
  children: (props: { id: string; "aria-describedby"?: string }, labelledBy: string) => React.ReactNode
}) {
  const id = useId()
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <label id={`${id}-label`} htmlFor={id} className="text-xs">
        {label}
      </label>
      {children({ id, "aria-describedby": help ? `${id}-help` : undefined }, `${id}-label`)}
      {help && (
        <p id={`${id}-help`} className="text-xs leading-relaxed text-muted-foreground">
          {help}
        </p>
      )}
    </div>
  )
}

/** A list written one entry to a line: commands, folders, variables. Numbered as code is, and it grows with what is in it. */
function Lines({
  value,
  onChange,
  wrap = false,
  ...aria
}: {
  value: string
  onChange: (next: string) => void
  wrap?: boolean
  "aria-labelledby": string
  "aria-describedby"?: string
}) {
  return <Code language="text" value={value} onChange={onChange} wrap={wrap} className="max-h-72 min-h-[4.25rem]" {...aria} />
}

/** A part of the form under its own heading. */
function Part({ title, help, children }: { title: string; help?: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-3 border-t pt-4 first:border-t-0 first:pt-0">
      <legend className="float-left mb-1 w-full text-sm font-medium">{title}</legend>
      {help && <p className="clear-both -mt-2 text-xs leading-relaxed text-muted-foreground">{help}</p>}
      <div className="clear-both flex flex-col gap-3">{children}</div>
    </fieldset>
  )
}

/** One service: what it is started from, and how. */
function ServiceCard({
  service,
  repositories,
  first,
  last,
  onChange,
  onMove,
  onRemove,
}: {
  service: ServiceDraft
  repositories: string[]
  first: boolean
  last: boolean
  onChange: (next: Partial<ServiceDraft>) => void
  onMove: (by: -1 | 1) => void
  onRemove: () => void
}) {
  const id = useId()
  const shown = service.name || t("definition.editor.service.unnamed")
  return (
    <li className="flex flex-col gap-3 border p-3">
      <div className="flex items-end gap-2">
        <Field label={t("definition.editor.service.name")} className="w-48">
          {props => (
            <Input
              {...props}
              value={service.name}
              onChange={event => onChange({ name: event.target.value })}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              className={cn("h-7", MONO)}
            />
          )}
        </Field>
        <span className="flex-1" />
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          disabled={first}
          aria-label={t("definition.editor.service.up", { name: shown })}
          onClick={() => onMove(-1)}
        >
          <ArrowUpIcon />
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          disabled={last}
          aria-label={t("definition.editor.service.down", { name: shown })}
          onClick={() => onMove(1)}
        >
          <ArrowDownIcon />
        </Button>
        <Button type="button" size="icon-sm" variant="ghost" aria-label={t("definition.editor.service.remove", { name: shown })} onClick={onRemove}>
          <XIcon />
        </Button>
      </div>
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-xs">{t("definition.editor.service.from")}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {(["image", "repository"] as const).map(from => (
            <label key={from} className="flex cursor-pointer items-center gap-1.5 text-xs">
              <input type="radio" name={`${id}-from`} checked={service.from === from} onChange={() => onChange({ from, source: "" })} />
              {t(`definition.editor.service.${from}`)}
            </label>
          ))}
        </div>
        {service.from === "image" ? (
          <Input
            aria-label={t("definition.editor.service.image")}
            value={service.source}
            onChange={event => onChange({ source: event.target.value })}
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            className={cn("h-7", MONO)}
          />
        ) : repositories.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("definition.editor.service.noRepositories")}</p>
        ) : (
          <select
            aria-label={t("definition.editor.service.repository")}
            value={service.source}
            onChange={event => onChange({ source: event.target.value })}
            className={cn("h-7 w-fit max-w-full rounded-lg border border-field bg-transparent px-2", MONO)}
          >
            <option value="">{t("definition.editor.service.choose")}</option>
            {repositories.map(github => (
              <option key={github}>{github}</option>
            ))}
          </select>
        )}
      </fieldset>
      <div className="grid gap-3 @xl:grid-cols-[1fr_7rem_7rem]">
        <Field label={t(service.from === "repository" ? "definition.editor.service.commandRequired" : "definition.editor.service.command")}>
          {props => (
            <Input
              {...props}
              value={service.command}
              onChange={event => onChange({ command: event.target.value })}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              className={cn("h-7", MONO)}
            />
          )}
        </Field>
        <Field label={t("definition.editor.service.port")}>
          {props => (
            <Input
              {...props}
              inputMode="numeric"
              value={service.port}
              onChange={event => onChange({ port: event.target.value.replace(/\D/g, "") })}
              className={cn("h-7", MONO)}
            />
          )}
        </Field>
        <Field label={t("definition.editor.service.timeout")}>
          {props => (
            <Input
              {...props}
              inputMode="numeric"
              value={service.timeout}
              onChange={event => onChange({ timeout: event.target.value.replace(/\D/g, "") })}
              className={cn("h-7", MONO)}
            />
          )}
        </Field>
      </div>
      <div className="grid gap-3 @xl:grid-cols-2">
        <Field label={t("definition.editor.service.env")} help={t("definition.editor.envHelp")}>
          {(props, labelledBy) => (
            <Lines aria-labelledby={labelledBy} aria-describedby={props["aria-describedby"]} value={service.env} onChange={env => onChange({ env })} />
          )}
        </Field>
        {service.from === "repository" && (
          <Field label={t("definition.editor.service.caches")} help={t("definition.editor.linesHelp")}>
            {(props, labelledBy) => (
              <Lines
                aria-labelledby={labelledBy}
                aria-describedby={props["aria-describedby"]}
                value={service.caches}
                onChange={caches => onChange({ caches })}
              />
            )}
          </Field>
        )}
      </div>
    </li>
  )
}

/** The rows of a list of small records, each with a button that takes it away, and one that adds another. */
function Rows<Row>({
  rows,
  empty,
  add,
  removeLabel,
  onChange,
  blank,
  children,
}: {
  rows: Row[]
  empty: string
  add: string
  removeLabel: (row: Row) => string
  onChange: (next: Row[]) => void
  blank: Row
  children: (row: Row, change: (next: Partial<Row>) => void) => React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-2">
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">{empty}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((row, index) => (
            // Rows have no name of their own until one is typed, so their place is their key.
            <li key={index} className="flex items-start gap-2 border p-2.5">
              <div className="min-w-0 flex-1">{children(row, next => onChange(rows.map((other, at) => (at === index ? { ...other, ...next } : other))))}</div>
              <Button type="button" size="icon-sm" variant="ghost" aria-label={removeLabel(row)} onClick={() => onChange(rows.filter((_, at) => at !== index))}>
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => onChange([...rows, blank])}>
        <PlusIcon /> {add}
      </Button>
    </div>
  )
}

/** The recipe as a form. */
function Form({
  draft,
  repositories,
  measured,
  onChange,
}: {
  draft: RecipeDraft
  repositories: string[]
  measured?: number
  onChange: (next: Partial<RecipeDraft>) => void
}) {
  const services = (next: ServiceDraft[]) => onChange({ services: next })
  return (
    <div className="@container flex flex-col gap-5">
      <Part title={t("definition.editor.services.title")} help={t("definition.editor.services.help")}>
        {draft.services.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t("definition.editor.services.none")}</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {draft.services.map((service, index) => (
              <ServiceCard
                key={service.key}
                service={service}
                repositories={repositories}
                first={index === 0}
                last={index === draft.services.length - 1}
                onChange={next => services(draft.services.map(other => (other.key === service.key ? { ...other, ...next } : other)))}
                onMove={by => {
                  const next = [...draft.services]
                  next.splice(index + by, 0, ...next.splice(index, 1))
                  services(next)
                }}
                onRemove={() => services(draft.services.filter(other => other.key !== service.key))}
              />
            ))}
          </ol>
        )}
        <Button type="button" size="sm" variant="outline" className="w-fit" onClick={() => services([...draft.services, newService()])}>
          <PlusIcon /> {t("definition.editor.services.add")}
        </Button>
      </Part>

      <Part title={t("definition.editor.commands.title")}>
        <Field label={t("definition.editor.commands.install")} help={t("definition.editor.commands.installHelp")}>
          {(props, labelledBy) => (
            <Lines
              aria-labelledby={labelledBy}
              aria-describedby={props["aria-describedby"]}
              value={draft.install}
              onChange={install => onChange({ install })}
            />
          )}
        </Field>
        <Field label={t("definition.editor.commands.setup")} help={t("definition.editor.commands.setupHelp")}>
          {(props, labelledBy) => (
            <Lines aria-labelledby={labelledBy} aria-describedby={props["aria-describedby"]} value={draft.setup} onChange={setup => onChange({ setup })} />
          )}
        </Field>
        <Field label={t("definition.editor.commands.checks")} help={t("definition.editor.commands.checksHelp")}>
          {(props, labelledBy) => (
            <Lines aria-labelledby={labelledBy} aria-describedby={props["aria-describedby"]} value={draft.checks} onChange={checks => onChange({ checks })} />
          )}
        </Field>
      </Part>

      <Part title={t("definition.editor.ci.title")} help={t("definition.editor.ci.help")}>
        <label className="flex w-fit cursor-pointer items-center gap-1.5 text-xs">
          <input type="checkbox" checked={draft.ci.on} onChange={event => onChange({ ci: { ...draft.ci, on: event.target.checked } })} />
          {t("definition.editor.ci.on")}
        </label>
        {draft.ci.on && (
          <>
            <Field label={t("definition.editor.ci.workflows")} help={t("definition.editor.ci.workflowsHelp")}>
              {(props, labelledBy) => (
                <Lines
                  aria-labelledby={labelledBy}
                  aria-describedby={props["aria-describedby"]}
                  value={draft.ci.workflows}
                  onChange={workflows => onChange({ ci: { ...draft.ci, workflows } })}
                />
              )}
            </Field>
            <Field label={t("definition.editor.ci.runners")} help={t("definition.editor.ci.runnersHelp")}>
              {(props, labelledBy) => (
                <Lines
                  aria-labelledby={labelledBy}
                  aria-describedby={props["aria-describedby"]}
                  value={draft.ci.runners}
                  onChange={runners => onChange({ ci: { ...draft.ci, runners } })}
                />
              )}
            </Field>
            <Field label={t("definition.editor.ci.vars")} help={t("definition.editor.ci.varsHelp")}>
              {(props, labelledBy) => (
                <Lines
                  aria-labelledby={labelledBy}
                  aria-describedby={props["aria-describedby"]}
                  value={draft.ci.vars}
                  onChange={vars => onChange({ ci: { ...draft.ci, vars } })}
                />
              )}
            </Field>
          </>
        )}
      </Part>

      <Part title={t("definition.editor.values.title")}>
        <Field label={t("definition.editor.values.env")} help={`${t("definition.editor.values.envHelp")}${t("definition.editor.envHelp")}`}>
          {(props, labelledBy) => (
            <Lines aria-labelledby={labelledBy} aria-describedby={props["aria-describedby"]} value={draft.env} onChange={env => onChange({ env })} />
          )}
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs">{t("definition.editor.values.secrets")}</span>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("definition.editor.values.secretsHelp")}</p>
          <Rows
            rows={draft.secrets}
            empty={t("definition.editor.values.noSecrets")}
            add={t("definition.editor.values.addSecret")}
            removeLabel={secret => t("definition.editor.remove", { name: secret.name || t("definition.editor.thisRow") })}
            onChange={secrets => onChange({ secrets })}
            blank={{ name: "", description: "", required: true }}
          >
            {(secret, change) => (
              <div className="grid items-end gap-2 @xl:grid-cols-[14rem_1fr_auto]">
                <Field label={t("definition.editor.values.secretName")}>
                  {props => (
                    <Input
                      {...props}
                      value={secret.name}
                      onChange={event => change({ name: event.target.value })}
                      spellCheck={false}
                      autoCapitalize="none"
                      autoCorrect="off"
                      className={cn("h-7", MONO)}
                    />
                  )}
                </Field>
                <Field label={t("definition.editor.values.secretDescription")}>
                  {props => (
                    <Input
                      {...props}
                      value={secret.description}
                      onChange={event => change({ description: event.target.value })}
                      className="h-7 text-xs md:text-xs"
                    />
                  )}
                </Field>
                <label className="flex h-7 cursor-pointer items-center gap-1.5 text-xs">
                  <input type="checkbox" checked={secret.required} onChange={event => change({ required: event.target.checked })} />
                  {t("definition.editor.values.required")}
                </label>
              </div>
            )}
          </Rows>
        </div>
      </Part>

      <Part title={t("definition.editor.resources.title")} help={t("definition.editor.resources.help")}>
        <div className="flex flex-wrap items-start gap-3">
          <Field label={t("definition.editor.resources.cpus")} className="w-28">
            {props => (
              <Input
                {...props}
                inputMode="numeric"
                value={draft.cpus}
                onChange={event => onChange({ cpus: event.target.value.replace(/[^\d.]/g, "") })}
                placeholder={t("definition.editor.resources.automatic")}
                className={cn("h-7", MONO)}
              />
            )}
          </Field>
          <Field
            label={t("definition.editor.resources.memory")}
            help={measured === undefined ? undefined : t("definition.recipe.measuredMax", { memory: measured })}
            className="w-44"
          >
            {props => (
              <Input
                {...props}
                inputMode="decimal"
                value={draft.memory}
                onChange={event => onChange({ memory: event.target.value.replace(/[^\d.]/g, "") })}
                placeholder={t("definition.editor.resources.automatic")}
                className={cn("h-7", MONO)}
              />
            )}
          </Field>
        </div>
        <Field label={t("definition.editor.resources.caches")} help={`${t("definition.editor.resources.cachesHelp")}${t("definition.editor.linesHelp")}`}>
          {(props, labelledBy) => (
            <Lines aria-labelledby={labelledBy} aria-describedby={props["aria-describedby"]} value={draft.caches} onChange={caches => onChange({ caches })} />
          )}
        </Field>
      </Part>

      <Part title={t("definition.editor.preview.title")} help={t("definition.editor.preview.help")}>
        <label className="flex w-fit cursor-pointer items-center gap-1.5 text-xs">
          <input type="checkbox" checked={draft.preview.none} onChange={event => onChange({ preview: { ...draft.preview, none: event.target.checked } })} />
          {t("definition.editor.preview.none")}
        </label>
        {!draft.preview.none && (
          <>
            <div className="grid gap-3 @xl:grid-cols-[1fr_7rem_7rem]">
              <Field label={t("definition.editor.preview.command")} help={t("definition.editor.preview.commandHelp")}>
                {props => (
                  <Input
                    {...props}
                    value={draft.preview.command}
                    onChange={event => onChange({ preview: { ...draft.preview, command: event.target.value } })}
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                    className={cn("h-7", MONO)}
                  />
                )}
              </Field>
              <Field label={t("definition.editor.service.port")}>
                {props => (
                  <Input
                    {...props}
                    inputMode="numeric"
                    value={draft.preview.port}
                    onChange={event => onChange({ preview: { ...draft.preview, port: event.target.value.replace(/\D/g, "") } })}
                    className={cn("h-7", MONO)}
                  />
                )}
              </Field>
              <Field label={t("definition.editor.service.timeout")}>
                {props => (
                  <Input
                    {...props}
                    inputMode="numeric"
                    value={draft.preview.timeout}
                    onChange={event => onChange({ preview: { ...draft.preview, timeout: event.target.value.replace(/\D/g, "") } })}
                    placeholder="300"
                    className={cn("h-7", MONO)}
                  />
                )}
              </Field>
            </div>
            <div className="grid gap-3 @xl:grid-cols-2">
              <Field label={t("definition.editor.preview.path")} help={t("definition.editor.preview.pathHelp")}>
                {props => (
                  <Input
                    {...props}
                    value={draft.preview.path}
                    onChange={event => onChange({ preview: { ...draft.preview, path: event.target.value } })}
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                    placeholder="/"
                    className={cn("h-7", MONO)}
                  />
                )}
              </Field>
              <Field label={t("definition.editor.preview.env")} help={t("definition.editor.envHelp")}>
                {(props, labelledBy) => (
                  <Lines
                    aria-labelledby={labelledBy}
                    aria-describedby={props["aria-describedby"]}
                    value={draft.preview.env}
                    onChange={env => onChange({ preview: { ...draft.preview, env } })}
                  />
                )}
              </Field>
            </div>
          </>
        )}
      </Part>

      <Part title={t("definition.editor.findings.title")}>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs">{t("definition.editor.findings.known")}</span>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("definition.editor.findings.knownHelp")}</p>
          <Rows
            rows={draft.known}
            empty={t("definition.editor.findings.noKnown")}
            add={t("definition.editor.findings.addKnown")}
            removeLabel={entry => t("definition.editor.remove", { name: entry.command || t("definition.editor.thisRow") })}
            onChange={known => onChange({ known })}
            blank={{ command: "", failure: "", cause: "", commit: "" }}
          >
            {(entry, change) => (
              <div className="grid gap-2 @xl:grid-cols-2">
                <Field label={t("definition.editor.findings.command")}>
                  {props => (
                    <Input
                      {...props}
                      value={entry.command}
                      onChange={event => change({ command: event.target.value })}
                      spellCheck={false}
                      autoCapitalize="none"
                      autoCorrect="off"
                      className={cn("h-7", MONO)}
                    />
                  )}
                </Field>
                <Field label={t("definition.editor.findings.commit")}>
                  {props => (
                    <Input
                      {...props}
                      value={entry.commit}
                      onChange={event => change({ commit: event.target.value })}
                      spellCheck={false}
                      autoCapitalize="none"
                      autoCorrect="off"
                      className={cn("h-7", MONO)}
                    />
                  )}
                </Field>
                <Field label={t("definition.editor.findings.failure")}>
                  {props => (
                    <Input {...props} value={entry.failure} onChange={event => change({ failure: event.target.value })} className="h-7 text-xs md:text-xs" />
                  )}
                </Field>
                <Field label={t("definition.editor.findings.cause")}>
                  {props => (
                    <Input {...props} value={entry.cause} onChange={event => change({ cause: event.target.value })} className="h-7 text-xs md:text-xs" />
                  )}
                </Field>
              </div>
            )}
          </Rows>
        </div>
        <Field label={t("definition.editor.findings.missing")} help={`${t("definition.editor.findings.missingHelp")}${t("definition.editor.linesHelp")}`}>
          {(props, labelledBy) => (
            <Lines
              aria-labelledby={labelledBy}
              aria-describedby={props["aria-describedby"]}
              wrap
              value={draft.missing}
              onChange={missing => onChange({ missing })}
            />
          )}
        </Field>
        <Field label={t("definition.editor.findings.notes")} help={t("definition.editor.findings.notesHelp")}>
          {props => (
            <Textarea
              {...props}
              value={draft.notes}
              onChange={event => onChange({ notes: event.target.value })}
              className="max-h-[20lh] min-h-[4lh] px-2 py-1.5 text-xs leading-relaxed md:text-xs"
            />
          )}
        </Field>
      </Part>
    </div>
  )
}

/**
 * A repository's recipe, edited over the page: as a form, or as the JSON it is kept as. Nothing is saved until
 * "Save recipe", and a recipe with changes does not close without being asked.
 */
export function RecipeEditor({
  name,
  github,
  recipe,
  repositories,
  onSaved,
  onClose,
}: {
  name: string
  github: string
  recipe: Recipe | null
  /** The repositories of the definition, by `owner/repo`: what a service can be started from. */
  repositories: string[]
  onSaved: () => void
  onClose: () => void
}) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  // An entry with a line break in it cannot be a line of the form: such a recipe opens as JSON.
  const [draft, setDraft] = useState(() => recipeDraft(recipe))
  const [plain] = useState(Boolean(draft))
  const [mode, setMode] = useState<"form" | "json">(draft ? "form" : "json")
  const [text, setText] = useState(() => recipeText(recipe))
  const [dirty, setDirty] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const unreadable = (line: string) => t("definition.editor.unreadableLine", { line })
  /** What would be saved right now, or why it cannot be read. */
  function written(): { recipe: unknown } | { error: string } {
    if (mode === "form" && draft) {
      const made = draftRecipe(draft)
      return "unreadable" in made ? { error: unreadable(made.unreadable) } : made
    }
    try {
      return { recipe: JSON.parse(text) }
    } catch (cause) {
      return { error: t("definition.recipe.invalidJson", { message: (cause as Error).message }) }
    }
  }

  // The other view opens with what this one holds, so a change is never left behind in the view not shown.
  function show(next: "form" | "json") {
    if (next === mode) return
    const made = written()
    if ("error" in made) return setError(made.error)
    if (next === "json") {
      setText(JSON.stringify(made.recipe, null, 2))
    } else {
      let opened: RecipeDraft | undefined
      try {
        opened = recipeDraft(made.recipe as Recipe)
      } catch {
        opened = undefined
      }
      if (!opened) return setError(t("definition.editor.jsonOnly"))
      setDraft(opened)
    }
    setError(undefined)
    setMode(next)
  }

  async function save() {
    const made = written()
    if ("error" in made) return setError(made.error)
    setBusy(true)
    try {
      await api.saveRecipe(name, made.recipe)
      onSaved()
      dialog.current?.close()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const edited = () => (setDirty(true), setLeaving(false), setError(undefined))
  return (
    <dialog
      // Rendered only while it is open, so it opens as it arrives.
      ref={node => {
        dialog.current = node
        if (node && !node.open) node.showModal()
      }}
      aria-labelledby={`${id}-title`}
      // Esc asks to close, as the Cancel button does; with changes, the first ask only says so.
      onCancel={event => {
        if (!dirty || leaving) return
        event.preventDefault()
        setLeaving(true)
      }}
      onClose={onClose}
      className="m-auto h-[min(92dvh,60rem)] w-[min(96vw,60rem)] max-w-none overscroll-contain border bg-background p-0 text-foreground backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-black/60"
    >
      <form
        className="flex h-full flex-col"
        onSubmit={event => {
          event.preventDefault()
          void save()
        }}
      >
        <Tabs value={mode} onValueChange={next => show(next as "form" | "json")} className="min-h-0 flex-1 gap-0">
          <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <h1 id={`${id}-title`} className="text-sm font-medium">
                {t("definition.editor.title")}
              </h1>
              <p className="truncate font-mono text-xs text-muted-foreground">
                {github}
                {recipe &&
                  ` · ${t(recipe.source === "agent" ? "definition.recipe.writtenByAgent" : "definition.recipe.editedByHand", { date: shortDate(recipe.updatedAt) })}`}
              </p>
            </div>
            <TabsList variant="line" aria-label={t("definition.editor.view")}>
              <TabsTrigger value="form">{t("definition.editor.form")}</TabsTrigger>
              <TabsTrigger value="json">JSON</TabsTrigger>
            </TabsList>
          </header>
          <TabsContent value="form" className="min-h-0 overflow-y-auto overscroll-contain px-4 py-4">
            {draft && (
              <Form
                draft={draft}
                repositories={repositories.filter(other => other !== github)}
                measured={recipe?.measured?.memory}
                onChange={next => (setDraft({ ...draft, ...next }), edited())}
              />
            )}
          </TabsContent>
          <TabsContent value="json" className="flex min-h-0 flex-col gap-2 px-4 py-4">
            <span id={`${id}-json`} className="sr-only">
              {t("definition.recipe.json")}
            </span>
            <Code
              language="json"
              value={text}
              onChange={next => (setText(next), edited())}
              invalid={Boolean(error)}
              aria-labelledby={`${id}-json`}
              aria-describedby={`${id}-json-help`}
              className="min-h-0 flex-1"
            />
            <p id={`${id}-json-help`} className="text-xs leading-relaxed text-muted-foreground">
              {plain ? t("definition.editor.jsonHelp") : t("definition.editor.jsonOnly")}
            </p>
          </TabsContent>
        </Tabs>
        <footer className="flex flex-col gap-2 border-t px-4 py-3">
          {error && (
            <p role="alert" className="text-xs leading-relaxed text-destructive">
              {error}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {/* Its room is kept while it is not shown, and the button it brings stands first, so nothing moves under the pointer. */}
            <p id={`${id}-leaving`} role="status" className={cn("min-w-0 flex-1 text-xs text-muted-foreground", !leaving && "invisible")}>
              {t("definition.editor.unsaved")}
            </p>
            {leaving && (
              <Button type="button" size="sm" variant="ghost" autoFocus aria-describedby={`${id}-leaving`} onClick={() => dialog.current?.close()}>
                {t("definition.editor.discard")}
              </Button>
            )}
            <Button type="button" size="sm" variant="outline" onClick={() => (dirty && !leaving ? setLeaving(true) : dialog.current?.close())}>
              {t("definition.editor.cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={busy}>
              {busy ? t("definition.section.saving") : t("definition.recipe.save")}
            </Button>
          </div>
        </footer>
      </form>
    </dialog>
  )
}
