import { Fragment, useId, useState } from "react"
import { cn } from "cn"
import { ArrowLeftIcon, ArrowRightIcon, PlusIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { EffortPicker, ModelPicker } from "@/features/factory/definition/model"
import type { Definition } from "@/features/factory/definition/shared"
import { language, localize, t } from "@/i18n"
import type { Localized } from "@/i18n"

/** A stage's ID never shows; it only has to be stable and unlike the others. */
const newStageId = (taken: string[]) => {
  for (let index = taken.length + 1; ; index++) if (!taken.includes(`stage-${index}`)) return `stage-${index}`
}

/** A title after an edit: a plain one stays plain, one with translations changes in the language in use only. */
const retitle = (title: Localized, value: string): Localized => (typeof title === "string" ? value : { ...title, [language()]: value })

/** The line's stages: their order, and the name, prompt, model and effort of the one picked. `model` and `effort` are the definition's. */
export function Stages({
  value,
  onChange,
  model,
  effort,
}: {
  value: Definition["stages"]
  onChange: (next: Definition["stages"]) => void
  model: string | null
  effort: string | null
}) {
  const id = useId()
  const [selected, setSelected] = useState(value[0]?.id)
  const index = Math.max(
    0,
    value.findIndex(stage => stage.id === selected),
  )
  const stage = value[index]
  const set = (patch: Partial<Definition["stages"][number]>) => onChange(value.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)))
  const move = (by: number) => {
    const next = [...value]
    ;[next[index], next[index + by]] = [next[index + by], next[index]]
    onChange(next)
  }
  return (
    <div className="flex flex-col gap-3">
      {/* The line, as the task page draws it; a station is picked to edit it. */}
      <div role="tablist" aria-label={t("definition.stages.label")} className="flex flex-wrap items-center gap-1.5">
        {value.map((entry, at) => (
          <Fragment key={entry.id}>
            {at > 0 && <ArrowRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/60" />}
            <button
              type="button"
              role="tab"
              aria-selected={at === index}
              onClick={() => setSelected(entry.id)}
              className="label flex h-7 cursor-pointer items-center gap-1.5 border px-2 text-foreground hover:bg-muted aria-selected:border-brand aria-selected:bg-brand aria-selected:text-brand-foreground"
            >
              <span className={cn(at !== index && "opacity-60")}>{String(at + 1).padStart(2, "0")}</span>
              {localize(entry.title) || t("definition.stages.unnamed")}
            </button>
          </Fragment>
        ))}
        <ArrowRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/60" />
        <Button
          type="button"
          variant="outline"
          size="xs"
          className="h-8 border-dashed"
          onClick={() => {
            const stageId = newStageId(value.map(entry => entry.id))
            onChange([...value, { id: stageId, title: "", prompt: "{{task}}\n\n{{feedback}}" }])
            setSelected(stageId)
          }}
        >
          <PlusIcon /> {t("definition.stages.add")}
        </Button>
        <ArrowRightIcon aria-hidden className="size-3 shrink-0 text-muted-foreground/60" />
        <span className="label">{`[ ${t("common.steps.review")} ] → ${t("common.steps.publish")}`}</span>
      </div>

      {stage && (
        <div role="tabpanel" className="flex flex-col gap-3 border p-3">
          <div className="flex items-end gap-2">
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              <label htmlFor={`${id}-title`} className="text-sm">
                {t("definition.stages.name")}
              </label>
              <Input
                id={`${id}-title`}
                value={localize(stage.title)}
                onChange={event => set({ title: retitle(stage.title, event.target.value) })}
                placeholder={t("definition.stages.namePlaceholder")}
                className="h-8 text-sm"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("definition.stages.moveEarlier")}
              disabled={index === 0}
              onClick={() => move(-1)}
            >
              <ArrowLeftIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={t("definition.stages.moveLater")}
              disabled={index === value.length - 1}
              onClick={() => move(1)}
            >
              <ArrowRightIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 text-muted-foreground"
              disabled={value.length === 1}
              onClick={() => {
                onChange(value.filter((_, at) => at !== index))
                setSelected(value[index === 0 ? 1 : index - 1]?.id)
              }}
            >
              {t("definition.stages.remove")}
            </Button>
          </div>
          <div className="flex flex-col gap-1.5">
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
              {stage.report?.length
                ? t("definition.stages.reportFormat", { sections: stage.report.map(section => localize(section.title)).join(t("definition.listSeparator")) })
                : t("definition.stages.reportNone")}
            </p>
            <p className="text-xs text-muted-foreground">
              {stage.log?.length
                ? t("definition.stages.logFormat", { lines: stage.log.map(line => localize(line.title)).join(t("definition.listSeparator")) })
                : t("definition.stages.logNone")}
            </p>
            {stage.skip && <p className="text-xs text-muted-foreground">{t("definition.stages.skip", { when: stage.skip })}</p>}
            {stage.gate && <p className="text-xs text-muted-foreground">{t("definition.stages.gate", { when: stage.gate })}</p>}
          </div>
          {/* Left empty, the definition's; a task's own choice comes before both. */}
          <div className="grid gap-3 @3xl/page:grid-cols-2">
            <ModelPicker kind="stage" inherited={model} value={stage.model ?? null} onChange={next => set({ model: next ?? undefined })} />
            <EffortPicker
              inherited={{ effort }}
              model={stage.model ?? model}
              value={stage.effort ?? null}
              onChange={next => set({ effort: next ?? undefined })}
            />
          </div>
        </div>
      )}
    </div>
  )
}
