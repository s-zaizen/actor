import { useId } from "react"

import { useModels } from "@/hooks/use-models"
import { t } from "@/i18n"
import { ALIASES, effortsOf, harnessFits, HARNESSES, listedAs, takes } from "@/lib/models"
import { EFFORTS } from "@/lib/types"
import type { Harness, ListedModel } from "@/lib/types"

/** The places a model is asked at, in the order the page lists them. */
const PLACES: ListedModel["place"][] = ["claude", "own", "openrouter"]

/** An agent by the name the connections give it. */
export const harnessName = (harness: Harness) => t(`shell.connections.harness.${harness === "claude-code" ? "claude" : harness}`)

/**
 * A choice of the definition, as a native select under its label: customizable where the browser has it
 * (`.select-base`), the system's own elsewhere. Each option is plain text that reads whole either way. A
 * `warning` says what is wrong with the value chosen.
 */
function Choice({
  label,
  help,
  warning,
  value,
  onChange,
  children,
}: {
  label: string
  help: string
  warning?: string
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
        aria-invalid={warning ? true : undefined}
        aria-describedby={warning ? `${id}-warning ${id}-help` : `${id}-help`}
        className="select-base h-8 w-full max-w-md min-w-0 rounded-lg border border-field bg-transparent px-2.5 text-sm aria-invalid:border-destructive dark:bg-input/30"
      >
        {children}
      </select>
      {warning && (
        <p id={`${id}-warning`} className="text-xs text-destructive">
          {warning}
        </p>
      )}
      <p id={`${id}-help`} className="text-xs text-muted-foreground">
        {help}
      </p>
    </div>
  )
}

/**
 * How much the agent thinks and does per turn. The efforts the model does not take are listed but cannot be
 * chosen. A stage's (`inherited` given) falls back on the definition's effort, which it names.
 */
export function EffortPicker({
  value,
  onChange,
  model,
  inherited,
}: {
  value: string | null
  onChange: (next: string | null) => void
  /** The model it is for, by name or alias; null for the agent's default. */
  model: string | null
  inherited?: { effort: string | null }
}) {
  const { models } = useModels()
  const efforts = effortsOf(model, models)
  const unset = inherited ? t("definition.effort.asDefinition", { value: inherited.effort ?? t("definition.model.default") }) : t("definition.model.default")
  return (
    <Choice
      label={inherited ? t("definition.effort.labelStage") : t("definition.effort.label")}
      help={inherited ? t("definition.effort.helpStage") : t("definition.effort.help")}
      warning={value && !takes(efforts, value) ? t("definition.effort.notTaken", { model: listedAs(model, models)?.name ?? model, effort: value }) : undefined}
      value={value}
      onChange={onChange}
    >
      <option value="">{unset}</option>
      {EFFORTS.map(effort => (
        <option key={effort} value={effort} disabled={!takes(efforts, effort)}>
          {`${effort} — ${takes(efforts, effort) ? t(`definition.effort.notes.${effort}`) : t("definition.effort.notHere")}`}
        </option>
      ))}
    </Choice>
  )
}

/**
 * Which model the agent runs: its default, the newest of a family, or one model there is to choose. With
 * `subagents` it chooses the model of the subagents a stage starts, whose default is the stage's own model; with
 * `stage` a stage's own, and with `look` the one self improvement asks, whose default is the definition's (`inherited`).
 */
export function ModelPicker({
  value,
  onChange,
  kind = "definition",
  inherited = null,
}: {
  value: string | null
  onChange: (next: string | null) => void
  kind?: "definition" | "subagents" | "stage" | "look"
  inherited?: string | null
}) {
  const { models, error } = useModels()
  const unset =
    kind === "subagents"
      ? t("definition.model.sameAsStage")
      : kind === "stage" || kind === "look"
        ? t("definition.model.asDefinition", { value: inherited ?? t("definition.model.default") })
        : t("definition.model.default")
  // Only the families the account has; all of them while the list is not there.
  const aliases = ALIASES.filter(alias => !models || listedAs(alias, models))
  const listed = value === null || aliases.includes(value) || models?.some(model => model.id === value)
  return (
    <Choice
      label={
        kind === "subagents"
          ? t("definition.model.labelSubagents")
          : kind === "stage"
            ? t("definition.model.labelStage")
            : kind === "look"
              ? t("definition.improve.model")
              : t("definition.model.label")
      }
      help={
        kind === "subagents"
          ? t("definition.model.helpSubagents")
          : kind === "stage"
            ? t("definition.model.helpStage")
            : kind === "look"
              ? t("definition.improve.modelHelp")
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
      {/* The models of each place under its own name: Claude's, the local model, OpenRouter's. */}
      {PLACES.map(place => {
        const here = models?.filter(model => model.place === place) ?? []
        return (
          here.length > 0 && (
            <optgroup key={place} label={t(`definition.model.places.${place}`)}>
              {here.map(model => (
                <option key={model.id} value={model.id}>
                  {t("definition.model.named", { name: model.name, id: model.id })}
                </option>
              ))}
            </optgroup>
          )
        )
      })}
    </Choice>
  )
}

/**
 * Which agent runs the model: the ones that cannot run a model of its place are listed but cannot be chosen. Left
 * empty, the definition's for a workflow (`inherited` given), and the one chosen for the place in the connections
 * for the definition.
 */
export function HarnessPicker({
  value,
  onChange,
  model,
  inherited,
}: {
  value: Harness | null
  onChange: (next: Harness | null) => void
  /** The model it runs, by name or alias; null for the agent's default. */
  model: string | null
  inherited?: { harness: Harness | null }
}) {
  const { models } = useModels()
  const fits = (harness: Harness) => harnessFits(model, models, harness)
  const connections = t("definition.harness.asConnections")
  const unset = inherited ? t("definition.harness.asDefinition", { value: inherited.harness ? harnessName(inherited.harness) : connections }) : connections
  return (
    <Choice
      label={inherited ? t("definition.harness.labelStage") : t("definition.harness.label")}
      help={inherited ? t("definition.harness.helpStage") : t("definition.harness.help")}
      warning={
        value && !fits(value)
          ? t("definition.harness.notTaken", { harness: harnessName(value), model: listedAs(model, models)?.name ?? model ?? t("definition.model.default") })
          : undefined
      }
      value={value}
      onChange={next => onChange(next as Harness | null)}
    >
      <option value="">{unset}</option>
      {HARNESSES.map(harness => (
        <option key={harness} value={harness} disabled={!fits(harness)}>
          {fits(harness) ? harnessName(harness) : `${harnessName(harness)} — ${t("definition.harness.notHere")}`}
        </option>
      ))}
    </Choice>
  )
}
