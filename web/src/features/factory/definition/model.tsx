import { useEffect, useId, useState } from "react"

import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { t } from "@/i18n"
import { api } from "@/lib/api"
import { EFFORTS } from "@/lib/types"

/** Claude Code's own names for "the newest model of this family". */
const ALIASES = ["fable", "opus", "sonnet", "haiku"]

/** How much Claude Code thinks and does per turn. */
export function EffortPicker({ value, onChange }: { value: string | null; onChange: (next: string | null) => void }) {
  const id = useId()
  const items = [{ value: "", label: t("definition.model.default") }, ...EFFORTS.map(effort => ({ value: effort, label: effort }))]
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-sm">
        {t("definition.effort.label")}
      </span>
      <Select items={items} value={value ?? ""} onValueChange={next => onChange((next as string) || null)}>
        <SelectTrigger aria-labelledby={id} aria-describedby={`${id}-help`} className="w-full max-w-md">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="">{t("definition.model.default")}</SelectItem>
            {EFFORTS.map(effort => (
              <SelectItem key={effort} value={effort}>
                <span className="font-mono">{effort}</span>
                <span className="text-xs text-muted-foreground">{t(`definition.effort.notes.${effort}`)}</span>
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {t("definition.effort.help")}
      </p>
    </div>
  )
}

/**
 * Which model Claude Code runs: its default, the newest of a family, or one model the account can use.
 * With `subagents` it chooses the model of the subagents a stage starts, whose default is the stage's own model.
 */
export function ModelPicker({ value, onChange, subagents = false }: { value: string | null; onChange: (next: string | null) => void; subagents?: boolean }) {
  const unset = subagents ? t("definition.model.sameAsStage") : t("definition.model.default")
  const id = useId()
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
  const items = [
    { value: "", label: unset },
    ...aliases.map(alias => ({ value: alias, label: t("definition.model.alias", { alias, family: `${alias[0].toUpperCase()}${alias.slice(1)}` }) })),
    ...(models ?? []).map(model => ({ value: model.id, label: t("definition.model.named", { name: model.name, id: model.id }) })),
    ...(listed ? [] : [{ value: value!, label: t("definition.model.unlisted", { model: value }) }]),
  ]
  return (
    <div className="flex flex-col gap-1.5">
      <span id={id} className="text-sm">
        {subagents ? t("definition.model.labelSubagents") : t("definition.model.label")}
      </span>
      <Select items={items} value={value ?? ""} onValueChange={next => onChange((next as string) || null)}>
        <SelectTrigger aria-labelledby={id} aria-describedby={`${id}-help`} className="w-full max-w-md">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="">{unset}</SelectItem>
            {!listed && <SelectItem value={value!}>{t("definition.model.unlisted", { model: value })}</SelectItem>}
          </SelectGroup>
          {aliases.length > 0 && (
            <SelectGroup>
              <SelectLabel>{t("definition.model.aliasesGroup")}</SelectLabel>
              {aliases.map(alias => (
                <SelectItem key={alias} value={alias}>
                  <span className="font-mono">{alias}</span>
                </SelectItem>
              ))}
            </SelectGroup>
          )}
          {models && models.length > 0 && (
            <SelectGroup>
              <SelectLabel>{t("definition.model.pinGroup")}</SelectLabel>
              {models.map(model => (
                <SelectItem key={model.id} value={model.id}>
                  {model.name}
                  <span className="font-mono text-xs text-muted-foreground">{model.id}</span>
                </SelectItem>
              ))}
            </SelectGroup>
          )}
        </SelectContent>
      </Select>
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {subagents
          ? t("definition.model.helpSubagents")
          : error
            ? t("definition.model.aliasesStill", { error })
            : models
              ? t("definition.model.helpListed")
              : t("definition.model.helpLoading")}
      </p>
    </div>
  )
}
