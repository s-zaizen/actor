import { useEffect, useId, useState } from "react"

import { t } from "@/i18n"
import { api } from "@/lib/api"
import { EFFORTS } from "@/lib/types"

/** Claude Code's own names for "the newest model of this family". */
const ALIASES = ["fable", "opus", "sonnet", "haiku"]

/**
 * A choice of the definition, as a native select under its label: customizable where the browser has it
 * (`.select-base`), the system's own elsewhere. Each option is plain text that reads whole either way.
 */
function Choice({
  label,
  help,
  value,
  onChange,
  children,
}: {
  label: string
  help: string
  value: string | null
  onChange: (next: string | null) => void
  children: React.ReactNode
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
      <select
        id={id}
        value={value ?? ""}
        onChange={event => onChange(event.target.value || null)}
        aria-describedby={`${id}-help`}
        className="select-base h-8 w-full max-w-md min-w-0 rounded-lg border border-field bg-transparent px-2.5 text-sm dark:bg-input/30"
      >
        {children}
      </select>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {help}
      </p>
    </div>
  )
}

/** How much Claude Code thinks and does per turn. */
export function EffortPicker({ value, onChange }: { value: string | null; onChange: (next: string | null) => void }) {
  return (
    <Choice label={t("definition.effort.label")} help={t("definition.effort.help")} value={value} onChange={onChange}>
      <option value="">{t("definition.model.default")}</option>
      {EFFORTS.map(effort => (
        <option key={effort} value={effort}>
          {`${effort} — ${t(`definition.effort.notes.${effort}`)}`}
        </option>
      ))}
    </Choice>
  )
}

/**
 * Which model Claude Code runs: its default, the newest of a family, or one model the account can use.
 * With `subagents` it chooses the model of the subagents a stage starts, whose default is the stage's own model.
 */
export function ModelPicker({ value, onChange, subagents = false }: { value: string | null; onChange: (next: string | null) => void; subagents?: boolean }) {
  const unset = subagents ? t("definition.model.sameAsStage") : t("definition.model.default")
  const [models, setModels] = useState<{ id: string; name: string }[]>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    api.models().then(
      result => setModels(result.models),
      cause => setError((cause as Error).message),
    )
  }, [])
  // Only the families the account has; all of them while the list is not there. A name with a slash is OpenRouter's, not the account's.
  const aliases = ALIASES.filter(alias => !models || models.some(model => !model.id.includes("/") && model.id.includes(`-${alias}-`)))
  const listed = value === null || aliases.includes(value) || models?.some(model => model.id === value)
  return (
    <Choice
      label={subagents ? t("definition.model.labelSubagents") : t("definition.model.label")}
      help={
        subagents
          ? t("definition.model.helpSubagents")
          : error
            ? t("definition.model.aliasesStill", { error })
            : models
              ? t("definition.model.helpListed")
              : t("definition.model.helpLoading")
      }
      value={value}
      onChange={onChange}
    >
      <option value="">{unset}</option>
      {!listed && <option value={value!}>{t("definition.model.unlisted", { model: value })}</option>}
      {aliases.length > 0 && (
        <optgroup label={t("definition.model.aliasesGroup")}>
          {aliases.map(alias => (
            <option key={alias} value={alias}>
              {t("definition.model.alias", { alias, family: `${alias[0].toUpperCase()}${alias.slice(1)}` })}
            </option>
          ))}
        </optgroup>
      )}
      {models && models.length > 0 && (
        <optgroup label={t("definition.model.pinGroup")}>
          {models.map(model => (
            <option key={model.id} value={model.id}>
              {t("definition.model.named", { name: model.name, id: model.id })}
            </option>
          ))}
        </optgroup>
      )}
    </Choice>
  )
}
