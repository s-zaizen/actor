import { useEffect, useId, useRef, useState } from "react"
import { ArrowDownIcon, ArrowUpIcon, PencilIcon, PlusIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { EffortPicker, HarnessPicker, ModelPicker } from "@/features/factory/definition/model"
import type { Definition } from "@/features/factory/definition/shared"
import { ACTION, Part } from "@/features/factory/settings"
import { language, localize, t } from "@/i18n"
import type { Localized } from "@/i18n"
import { api } from "@/lib/api"
import { lined, moved } from "@/lib/order"
import { CHECK } from "@/lib/types"
import type { Harness, Stage } from "@/lib/types"

/** A stage's ID never shows; it only has to be stable and unlike the others. */
export const newStageId = (taken: string[]) => {
  for (let index = taken.length + 1; ; index++) if (!taken.includes(`stage-${index}`)) return `stage-${index}`
}

/** An ID for a stage made from a template: the template's own while it is free, else the first of it with a number. */
const freeId = (base: string, taken: string[]) => {
  if (!taken.includes(base)) return base
  for (let index = 2; ; index++) if (!taken.includes(`${base}-${index}`)) return `${base}-${index}`
}

/** A title after an edit: a plain one stays plain, one with translations changes in the language in use only. */
const retitle = (title: Localized, value: string): Localized => (typeof title === "string" ? value : { ...title, [language()]: value })

/**
 * Where a workflow is added to the line: under a name of the operator's own, from one of the shipped workflows as a
 * template (its instructions, report items and conditions copied, to change once added) or empty. Without a name,
 * one from a template keeps the template's. Enter in the name adds, as the form's own submission.
 */
export function AddStage({ taken, onAdd }: { taken: string[]; onAdd: (stage: Stage) => void }) {
  const id = useId()
  const nameInput = useRef<HTMLInputElement>(null)
  const [templates, setTemplates] = useState<Stage[]>([])
  const [chosen, setChosen] = useState("")
  const [name, setName] = useState("")
  const [error, setError] = useState<string>()
  useEffect(() => {
    // Without them an empty workflow can still be added.
    api.stageTemplates().then(
      result => setTemplates(result.stages),
      () => {},
    )
  }, [])
  const template = templates.find(entry => entry.id === chosen)
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={event => {
        event.preventDefault()
        const named = name.trim()
        if (!named && !template) {
          setError(t("definition.stages.nameRequired"))
          nameInput.current?.focus()
          return
        }
        onAdd(
          template
            ? { ...structuredClone(template), id: freeId(template.id, taken), ...(named ? { title: named } : {}) }
            : { id: newStageId(taken), title: named, prompt: "{{task}}\n\n{{feedback}}" },
        )
        setName("")
        setError(undefined)
      }}
    >
      <span className="text-sm">{t("definition.stages.add")}</span>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-name`} className="text-xs text-muted-foreground">
          {t("definition.stages.name")}
        </label>
        <Input
          ref={nameInput}
          id={`${id}-name`}
          value={name}
          onChange={event => (setName(event.target.value), setError(undefined))}
          placeholder={template ? localize(template.title) : t("definition.stages.namePlaceholder")}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className="h-8 text-sm"
        />
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-template`} className="text-xs text-muted-foreground">
          {t("definition.stages.template")}
        </label>
        <div className="flex gap-2">
          <select
            id={`${id}-template`}
            value={chosen}
            onChange={event => setChosen(event.target.value)}
            aria-describedby={`${id}-help`}
            className="select-base h-8 min-w-0 flex-1 rounded-lg border border-field bg-transparent px-2.5 text-sm dark:bg-input/30"
          >
            <option value="">{t("definition.stages.blank")}</option>
            {templates.map(entry => (
              <option key={entry.id} value={entry.id}>
                {localize(entry.title)}
              </option>
            ))}
          </select>
          <Button type="submit" variant="outline" size="sm" className={ACTION}>
            <PlusIcon /> {t("definition.stages.addButton")}
          </Button>
        </div>
      </div>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {t("definition.stages.templateHelp")}
      </p>
    </form>
  )
}

type Item = NonNullable<Stage["report"]>[number]

/** The kinds an item of a report can be, in the order the page offers them. */
const KINDS: Item["type"][] = ["text", "list", "files", "checks", "images"]

/** A key for a new item: the form needs one, unlike the others, and it never shows. */
const newItemKey = (taken: string[]) => {
  for (let index = taken.length + 1; ; index++) if (!taken.includes(`item_${index}`)) return `item_${index}`
}

/**
 * The fields of one report item, for adding one under the list or changing one in its place: its name and kind,
 * what the agent is told to put in it, and whether the review points it out. The form's own submission adds or
 * saves, so an input method's Enter that confirms a word does not.
 */
function ItemForm({
  item,
  action,
  onSubmit,
  onCancel,
}: {
  item?: Item
  action: string
  onSubmit: (fields: Pick<Item, "title" | "type" | "description" | "attention">) => void
  onCancel?: () => void
}) {
  const id = useId()
  const nameInput = useRef<HTMLInputElement>(null)
  const [name, setName] = useState(item ? localize(item.title) : "")
  const [kind, setKind] = useState<Item["type"]>(item?.type ?? "text")
  const [description, setDescription] = useState(item?.description ?? "")
  const [attention, setAttention] = useState(Boolean(item?.attention))
  const [error, setError] = useState<string>()
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={event => {
        event.preventDefault()
        if (!name.trim()) {
          setError(t("definition.items.nameRequired"))
          nameInput.current?.focus()
          return
        }
        onSubmit({
          title: item ? retitle(item.title, name.trim()) : name.trim(),
          type: kind,
          description: description.trim() || undefined,
          attention: attention || undefined,
        })
        if (!item) {
          setName("")
          setKind("text")
          setDescription("")
          setAttention(false)
          nameInput.current?.focus()
        }
      }}
    >
      <div className="flex items-end gap-2">
        <div className="flex min-w-0 flex-[1.6] flex-col gap-1.5">
          <label htmlFor={`${id}-name`} className="text-xs text-muted-foreground">
            {t("definition.items.title")}
          </label>
          <Input
            ref={nameInput}
            id={`${id}-name`}
            value={name}
            onChange={event => (setName(event.target.value), setError(undefined))}
            placeholder={t("definition.items.titlePlaceholder")}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            className="h-8 text-sm"
          />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor={`${id}-kind`} className="text-xs text-muted-foreground">
            {t("definition.items.kind")}
          </label>
          <select
            id={`${id}-kind`}
            value={kind}
            onChange={event => setKind(event.target.value as Item["type"])}
            className="select-base h-8 w-full min-w-0 rounded-lg border border-field bg-transparent px-2.5 text-sm dark:bg-input/30"
          >
            {KINDS.map(entry => (
              <option key={entry} value={entry}>
                {t(`definition.items.kinds.${entry}`)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <div className="flex items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor={`${id}-description`} className="text-xs text-muted-foreground">
            {t("definition.items.description")}
          </label>
          <Input
            id={`${id}-description`}
            value={description}
            onChange={event => setDescription(event.target.value)}
            placeholder={t("definition.items.descriptionPlaceholder")}
            className="h-8 text-sm"
          />
        </div>
        <Button type="submit" variant="outline" size="sm" className={ACTION}>
          {item ? (
            action
          ) : (
            <>
              <PlusIcon /> {action}
            </>
          )}
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-xs">
          <input
            type="checkbox"
            role="switch"
            {...({ switch: "" } as Record<string, string>)}
            checked={attention}
            onChange={event => setAttention(event.target.checked)}
            className="size-4 shrink-0 cursor-pointer accent-foreground"
          />
          {t("definition.items.attention")}
        </label>
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" className={`${ACTION} text-muted-foreground`} onClick={onCancel}>
            {t("definition.items.cancel")}
          </Button>
        )}
      </div>
    </form>
  )
}

/**
 * The items of a stage's report, laid out as the other lists of the settings are: each a line of its own with its
 * name, kind and description, moved, changed in its place or taken off with the buttons at its end, and a new one
 * added with the form under the list.
 */
function ReportItems({ items, onChange }: { items: Item[]; onChange: (next: Item[]) => void }) {
  const id = useId()
  const list = useRef<HTMLOListElement>(null)
  const [editing, setEditing] = useState<string>()
  // Where the focus goes once an item taken off is gone: the next item's ×, or nowhere when none is left.
  const refocus = useRef<number | null>(null)
  useEffect(() => {
    if (refocus.current === null) return
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>("[data-remove]")
    buttons?.[Math.min(refocus.current, buttons.length - 1)]?.focus()
    refocus.current = null
  }, [items])
  const move = (at: number, by: number) => {
    const next = [...items]
    ;[next[at], next[at + by]] = [next[at + by], next[at]]
    onChange(next)
  }
  const named = (item: Item) => localize(item.title) || t("definition.items.unnamed")
  return (
    <div className="flex flex-col gap-2">
      <span id={`${id}-title`} className="text-sm">
        {t("definition.items.label")}
      </span>
      <p className="text-xs text-muted-foreground">{items.length ? t("definition.items.help") : t("definition.items.none")}</p>
      {items.length > 0 && (
        <ol ref={list} aria-labelledby={`${id}-title`} className="flex flex-col divide-y border">
          {items.map((item, at) =>
            editing === item.key ? (
              <li key={item.key} className="py-2.5 pr-1.5 pl-3">
                <ItemForm
                  item={item}
                  action={t("common.save")}
                  onSubmit={fields => {
                    onChange(items.map(entry => (entry.key === item.key ? { key: item.key, ...fields } : entry)))
                    setEditing(undefined)
                  }}
                  onCancel={() => setEditing(undefined)}
                />
              </li>
            ) : (
              <li key={item.key} className="flex items-start gap-3 py-2.5 pr-1.5 pl-3">
                <span aria-hidden className="label mt-0.5 w-5 shrink-0">
                  {String(at + 1).padStart(2, "0")}
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                    {named(item)}
                    <span className="border px-1.5 py-0.5 text-xs font-normal">{t(`definition.items.kinds.${item.type}`)}</span>
                    {item.attention && (
                      <span className="bg-highlight px-1 text-xs font-normal text-highlight-foreground">{t("definition.items.pointedOut")}</span>
                    )}
                  </span>
                  {item.description && <p className="text-xs text-muted-foreground">{item.description}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("definition.items.moveUp", { name: named(item) })}
                    disabled={at === 0}
                    onClick={() => move(at, -1)}
                    className="text-muted-foreground"
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("definition.items.moveDown", { name: named(item) })}
                    disabled={at === items.length - 1}
                    onClick={() => move(at, 1)}
                    className="text-muted-foreground"
                  >
                    <ArrowDownIcon />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={t("definition.items.editOne", { name: named(item) })}
                    onClick={() => setEditing(item.key)}
                    className="h-8 text-muted-foreground"
                  >
                    <PencilIcon /> {t("definition.items.edit")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    data-remove
                    aria-label={t("definition.items.remove", { name: named(item) })}
                    onClick={() => {
                      refocus.current = at
                      onChange(items.filter((_, index) => index !== at))
                    }}
                    className="text-muted-foreground"
                  >
                    <XIcon />
                  </Button>
                </div>
              </li>
            ),
          )}
        </ol>
      )}
      <ItemForm
        action={t("definition.items.addButton")}
        onSubmit={fields => onChange([...items, { key: newItemKey(items.map(item => item.key)), ...fields }])}
      />
    </div>
  )
}

type Check = NonNullable<Stage["check"]>

/**
 * A whole number the operator types, from 0 or 1 up to `most`. What is typed stays as typed while it is being
 * changed; an empty field is no number, and goes back to the one it had when it is left.
 */
function Count({
  id,
  value,
  least,
  most,
  onChange,
  describedBy,
}: {
  id: string
  value: number
  least: number
  most: number
  onChange: (next: number) => void
  describedBy: string
}) {
  const [text, setText] = useState(String(value))
  // Another stage chosen, or the definition put back: the field shows that one's number.
  const [shown, setShown] = useState(value)
  if (shown !== value) {
    setShown(value)
    setText(String(value))
  }
  return (
    <Input
      id={id}
      inputMode="numeric"
      value={text}
      aria-describedby={describedBy}
      className="h-8 w-24 text-sm tabular-nums"
      onChange={event => {
        const digits = event.target.value.replace(/\D/g, "").slice(0, 3)
        setText(digits)
        if (digits !== "") onChange(Math.min(Math.max(Number(digits), least), most))
      }}
      onBlur={() => setText(String(value))}
    />
  )
}

/**
 * What a stage actor runs itself has in place of a model, instructions and a report form: how often a failed check
 * may send the work back, and how long one run may take. A number that is actor's own is not written down.
 */
function CheckParts({ check, skip, onChange }: { check: Check; skip?: string; onChange: (next: Check) => void }) {
  const id = useId()
  const set = (key: keyof Check, value: number) => {
    const { [key]: _old, ...rest } = check
    onChange(value === CHECK[key] ? rest : { ...rest, [key]: value })
  }
  return (
    <>
      <Part>
        <span className="text-sm">{t("definition.check.does")}</span>
        <p className="text-xs text-pretty text-muted-foreground">{t("definition.check.doesHelp")}</p>
        {skip && <p className="text-xs text-muted-foreground">{t("definition.stages.skip", { when: skip })}</p>}
      </Part>
      <Part>
        <div className="grid gap-4 @5xl/page:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-retries`} className="text-sm">
              {t("definition.check.retries")}
            </label>
            <Count
              id={`${id}-retries`}
              value={check.retries ?? CHECK.retries}
              least={0}
              most={20}
              onChange={next => set("retries", next)}
              describedBy={`${id}-retries-help`}
            />
            <p id={`${id}-retries-help`} className="text-xs text-pretty text-muted-foreground">
              {t("definition.check.retriesHelp")}
            </p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-minutes`} className="text-sm">
              {t("definition.check.minutes")}
            </label>
            <Count
              id={`${id}-minutes`}
              value={check.minutes ?? CHECK.minutes}
              least={1}
              most={720}
              onChange={next => set("minutes", next)}
              describedBy={`${id}-minutes-help`}
            />
            <p id={`${id}-minutes-help`} className="text-xs text-pretty text-muted-foreground">
              {t("definition.check.minutesHelp")}
            </p>
          </div>
        </div>
      </Part>
      <Part>
        <span className="text-sm">{t("definition.check.failed")}</span>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm marker:text-muted-foreground">
          <li>{t("definition.check.failedFresh")}</li>
          <li>{t("definition.check.failedKnown")}</li>
          <li>{t("definition.check.failedElsewhere")}</li>
        </ul>
        <p className="text-xs text-pretty text-muted-foreground">{t("definition.check.failedHelp")}</p>
      </Part>
    </>
  )
}

/**
 * The parts of one stage's panel: its name and place in the line, the model, agent and effort it runs with, and its
 * instructions. `model`, `harness` and `effort` are the definition's; `onChoose` picks another entry once this one has moved
 * out of the way or is gone. `alone` is for a workflow that is no part of a line (a goal's own run): it has no place
 * to move from and cannot be removed, and can be put back as it shipped.
 */
export function StageParts({
  stages,
  index,
  onChange,
  onChoose,
  model,
  harness,
  effort,
  alone,
  elsewhere = [],
}: {
  stages: Definition["stages"]
  index: number
  onChange: (next: Definition["stages"]) => void
  onChoose: (key: string) => void
  model: string | null
  harness: Harness | null
  effort: string | null
  alone?: { label: string; disabled: boolean; onReset: () => void }
  /** The repositories that have instructions of their own for this stage: what is written here does not reach them. */
  elsewhere?: string[]
}) {
  const id = useId()
  const stage = stages[index]
  const set = (patch: Partial<Definition["stages"][number]>) => onChange(stages.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)))
  const move = (by: number) => onChange(lined(moved(stages, index, index + by)))
  return (
    <>
      <Part>
        <label htmlFor={`${id}-title`} className="text-sm">
          {t("definition.stages.name")}
        </label>
        <div className="flex items-center gap-2">
          <Input
            id={`${id}-title`}
            value={localize(stage.title)}
            onChange={event => set({ title: retitle(stage.title, event.target.value) })}
            placeholder={t("definition.stages.namePlaceholder")}
            className="h-8 min-w-0 flex-1 text-sm"
          />
          {alone ? (
            <Button type="button" variant="ghost" size="sm" className="h-8 text-muted-foreground" disabled={alone.disabled} onClick={alone.onReset}>
              {alone.label}
            </Button>
          ) : (
            <>
              {/* The list runs down the side: earlier is up. */}
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t("definition.stages.moveEarlier")}
                disabled={index === 0}
                onClick={() => move(-1)}
              >
                <ArrowUpIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t("definition.stages.moveLater")}
                disabled={index === stages.length - 1}
                onClick={() => move(1)}
              >
                <ArrowDownIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 text-muted-foreground"
                disabled={stages.length === 1}
                onClick={() => {
                  onChange(lined(stages.filter((_, at) => at !== index)))
                  onChoose(stages[index === 0 ? 1 : index - 1].id)
                }}
              >
                {t("definition.stages.remove")}
              </Button>
            </>
          )}
        </div>
      </Part>
      {stage.check ? (
        <CheckParts check={stage.check} skip={stage.skip} onChange={check => set({ check })} />
      ) : (
        <>
          {/* Left empty, the definition's; a task's own choice comes before both. */}
          <Part>
            <div className="grid gap-4 @5xl/page:grid-cols-2">
              <ModelPicker kind="stage" inherited={model} value={stage.model ?? null} onChange={next => set({ model: next ?? undefined })} />
              <HarnessPicker
                inherited={{ harness }}
                model={stage.model ?? model}
                value={stage.harness ?? null}
                onChange={next => set({ harness: next ?? undefined })}
              />
              <EffortPicker
                inherited={{ effort }}
                model={stage.model ?? model}
                value={stage.effort ?? null}
                onChange={next => set({ effort: next ?? undefined })}
              />
            </div>
          </Part>
          <Part>
            <label htmlFor={`${id}-prompt`} className="text-sm">
              {t("definition.stages.prompt")}
            </label>
            <Textarea
              id={`${id}-prompt`}
              value={stage.prompt}
              onChange={event => set({ prompt: event.target.value })}
              spellCheck={false}
              className="max-h-96 min-h-32 text-sm leading-relaxed"
            />
            <p className="text-xs text-muted-foreground">
              <code>{"{{task}}"}</code>
              {t("definition.stages.taskIs")}
              <code>{"{{feedback}}"}</code>
              {t("definition.stages.feedbackIs")}
            </p>
            <p className="text-xs text-muted-foreground">
              {stage.log?.length
                ? t("definition.stages.logFormat", { lines: stage.log.map(line => localize(line.title)).join(t("definition.listSeparator")) })
                : t("definition.stages.logNone")}
            </p>
            {elsewhere.length > 0 && (
              <p className="text-xs text-pretty">{t("definition.stages.elsewhere", { repos: elsewhere.join(t("definition.listSeparator")) })}</p>
            )}
            {stage.skip && <p className="text-xs text-muted-foreground">{t("definition.stages.skip", { when: stage.skip })}</p>}
            {stage.gate && <p className="text-xs text-muted-foreground">{t("definition.stages.gate", { when: stage.gate })}</p>}
          </Part>
          <Part>
            <ReportItems items={stage.report ?? []} onChange={report => set({ report: report.length ? report : undefined })} />
          </Part>
        </>
      )}
    </>
  )
}
