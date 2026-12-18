import { useId } from "react"
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { EffortPicker, ModelPicker } from "@/features/factory/definition/model"
import type { Definition } from "@/features/factory/definition/shared"
import { Part } from "@/features/factory/settings"
import { language, localize, t } from "@/i18n"
import type { Localized } from "@/i18n"

/** A stage's ID never shows; it only has to be stable and unlike the others. */
export const newStageId = (taken: string[]) => {
  for (let index = taken.length + 1; ; index++) if (!taken.includes(`stage-${index}`)) return `stage-${index}`
}

/** A title after an edit: a plain one stays plain, one with translations changes in the language in use only. */
const retitle = (title: Localized, value: string): Localized => (typeof title === "string" ? value : { ...title, [language()]: value })

/**
 * The parts of one stage's panel: its name and place in the line, the model and effort it runs with, and its
 * instructions. `model` and `effort` are the definition's; `onChoose` picks another entry once this one has moved
 * out of the way or is gone.
 */
export function StageParts({
  stages,
  index,
  onChange,
  onChoose,
  model,
  effort,
}: {
  stages: Definition["stages"]
  index: number
  onChange: (next: Definition["stages"]) => void
  onChoose: (key: string) => void
  model: string | null
  effort: string | null
}) {
  const id = useId()
  const stage = stages[index]
  const set = (patch: Partial<Definition["stages"][number]>) => onChange(stages.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)))
  const move = (by: number) => {
    const next = [...stages]
    ;[next[index], next[index + by]] = [next[index + by], next[index]]
    onChange(next)
  }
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
          {/* The list runs down the side: earlier is up. */}
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t("definition.stages.moveEarlier")} disabled={index === 0} onClick={() => move(-1)}>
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
              onChange(stages.filter((_, at) => at !== index))
              onChoose(stages[index === 0 ? 1 : index - 1].id)
            }}
          >
            {t("definition.stages.remove")}
          </Button>
        </div>
      </Part>
      {/* Left empty, the definition's; a task's own choice comes before both. */}
      <Part>
        <div className="grid gap-4 @5xl/page:grid-cols-2">
          <ModelPicker kind="stage" inherited={model} value={stage.model ?? null} onChange={next => set({ model: next ?? undefined })} />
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
      </Part>
    </>
  )
}
