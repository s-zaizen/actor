import { createContext, useContext, useEffect, useMemo, useState } from "react"

import { Button } from "@/components/ui/button"
import { EffortPicker, harnessName, HarnessPicker, ModelPicker } from "@/features/factory/definition/model"
import { Repositories } from "@/features/factory/definition/repositories"
import type { Definition } from "@/features/factory/definition/shared"
import { AddStage, StageParts } from "@/features/factory/definition/stages"
import { Yaml } from "@/features/factory/definition/yaml"
import { ListAndPanel, Panel, Part } from "@/features/factory/settings"
import type { Entry } from "@/features/factory/settings"
import { useFactory } from "@/hooks/use-factory"
import { useModels } from "@/hooks/use-models"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { effortsOf, harnessFits, listedAs, takes } from "@/lib/models"
import { lined, moved } from "@/lib/order"
import type { FactoryConfig, Harness } from "@/lib/types"

const pick = (config: FactoryConfig): Definition => ({
  repositories: config.repositories.map(({ name, github, base, pr_template, pr_title, pr_branch, pr_label }) => ({
    name,
    github,
    base,
    pr_template,
    pr_title,
    pr_branch,
    pr_label,
  })),
  stages: config.stages,
  model: config.model,
  effort: config.effort,
  harness: config.harness,
  subagents: config.subagents,
  gates: config.gates,
  improve: config.improve,
})

/** The definition as it is being edited: one draft behind the views of the settings page, saved as one. */
interface Editing {
  config: FactoryConfig
  draft: Definition
  /** The saved definition as text; changes when another one arrives. */
  savedText: string
  dirty: boolean
  saving: boolean
  error?: string
  /** A recipe that did not start the last time it was tried, or that waits for a value only the operator has. */
  troubled: boolean
  change: (patch: Partial<Definition>) => void
  discard: () => void
  apply: (action: () => Promise<unknown>) => Promise<boolean>
  refreshConfig: () => void
}

const DefinitionContext = createContext<Editing | undefined>(undefined)

/** Holds the draft of the definition for the views inside. They draw nothing until the configuration has arrived. */
export function DefinitionProvider({ onSaved, children }: { onSaved: () => void; children: React.ReactNode }) {
  const { config, refreshConfig } = useFactory()
  // Compared by content: reading the configuration again for a recipe must not throw the draft away.
  const savedText = config && JSON.stringify(pick(config))
  const saved = useMemo(() => (savedText ? (JSON.parse(savedText) as Definition) : undefined), [savedText])
  const [draft, setDraft] = useState(saved)
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  // Read anew when the settings open: the definition may have been changed since the page loaded, by a proposal
  // that was approved, by the factory's own file, or in another tab.
  useEffect(refreshConfig, [refreshConfig])
  // A definition that arrives from the server replaces the draft: after a save, a reset, or the first load.
  const [arrived, setArrived] = useState(saved)
  if (saved !== arrived) {
    setArrived(saved)
    setDraft(saved)
  }
  if (!config || !saved || !draft || !savedText) return <DefinitionContext.Provider value={undefined}>{children}</DefinitionContext.Provider>

  async function apply(action: () => Promise<unknown>) {
    setSaving(true)
    try {
      await action()
      refreshConfig()
      onSaved()
      setError(undefined)
      return true
    } catch (cause) {
      setError((cause as Error).message)
      return false
    } finally {
      setSaving(false)
    }
  }
  const editing: Editing = {
    config,
    draft,
    savedText,
    dirty: JSON.stringify(draft) !== savedText,
    saving,
    error,
    troubled: config.repositories.some(repository => {
      const recipe = repository.recipe
      return recipe?.lastStart?.ok === false || recipe?.secrets.some(secret => secret.required && !repository.env.includes(secret.name))
    }),
    change: patch => (setDraft({ ...draft, ...patch }), setError(undefined)),
    discard: () => (setDraft(saved), setError(undefined)),
    apply,
    refreshConfig,
  }
  return <DefinitionContext.Provider value={editing}>{children}</DefinitionContext.Provider>
}

/** The definition being edited; undefined until the configuration has arrived. */
export const useDefinition = () => useContext(DefinitionContext)

/** The repositories the factory works on. */
export function RepositoriesPanel() {
  const editing = useDefinition()
  if (!editing) return null
  const { config, draft, change, refreshConfig } = editing
  return (
    <Repositories
      value={draft.repositories}
      onChange={repositories => change({ repositories })}
      known={config.repositories}
      defaultTemplate={config.prTemplateDefault}
      defaultTitle={config.prTitleDefault}
      onRecipeChanged={refreshConfig}
    />
  )
}

/** The entries of the definition's own model and effort, and of its other settings; a stage's ID never begins with a sign. */
const MODEL = "+model"
const ADVANCED = "+advanced"

/** How many entries stand before the workflows. */
const FIXED = 2

/** The definition's settings that are not about a model: whether the stages' gates hold a task. */
function AdvancedParts({ draft, onChange }: { draft: Definition; onChange: (patch: Partial<Definition>) => void }) {
  const gated = draft.stages.filter(stage => stage.gate)
  return (
    <>
      <Part>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input
            type="checkbox"
            role="switch"
            {...({ switch: "" } as Record<string, string>)}
            checked={draft.gates}
            onChange={event => onChange({ gates: event.target.checked })}
            aria-describedby="gates-help"
            className="size-4 shrink-0 cursor-pointer accent-foreground"
          />
          {t("definition.advanced.gates")}
        </label>
        <p id="gates-help" className="text-xs text-muted-foreground">
          {t("definition.advanced.gatesHelp")} {t("definition.advanced.holdIsOther")}
        </p>
      </Part>
      <Part>
        {gated.length ? (
          <>
            <p className="label">{t("definition.advanced.gated")}</p>
            <ul className="flex flex-col gap-2 text-sm">
              {gated.map(stage => (
                <li key={stage.id} className="flex flex-col gap-0.5">
                  <span>{localize(stage.title) || t("definition.stages.unnamed")}</span>
                  <span className="text-xs text-muted-foreground">{stage.gate}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="text-xs text-muted-foreground">{t("definition.advanced.noGates")}</p>
        )}
      </Part>
    </>
  )
}

/**
 * The model the stages run with, and the stages themselves, as the other tabs are laid out: the list down the side,
 * the definition's model first and then the stages in the order they run, each with the model and effort it runs
 * with; the panel of the one chosen beside it.
 */
export function LinePanel() {
  const editing = useDefinition()
  const { models } = useModels()
  const [chosen, setChosen] = useState(MODEL)
  if (!editing) return null
  const { draft, change } = editing
  const named = (model: string | null) => listedAs(model, models)?.name ?? model ?? t("definition.model.default")
  /** What a workflow runs with, in short (the agent where one is named), and whether the agent and the effort fit the model. */
  const standing = (model: string | null, harness: Harness | null, effort: string | null) => ({
    status: [named(model), harness && harnessName(harness), effort ?? t("definition.model.default")].filter(Boolean).join(" · "),
    ok: (!effort || takes(effortsOf(model, models), effort)) && (!harness || harnessFits(model, models, harness)),
  })
  const entries: Entry[] = [
    { key: MODEL, title: t("definition.section.rows.model"), ...standing(draft.model, draft.harness, draft.effort) },
    {
      key: ADVANCED,
      title: t("definition.section.rows.advanced"),
      status: draft.gates ? t("definition.advanced.gatesOn") : t("definition.advanced.gatesOff"),
      ok: true,
    },
    ...draft.stages.map((stage, at) => {
      const name = localize(stage.title) || t("definition.stages.unnamed")
      return {
        key: stage.id,
        title: `${String(at + 1).padStart(2, "0")} ${name}`,
        name,
        movable: true,
        ...standing(stage.model ?? draft.model, stage.harness ?? draft.harness, stage.effort ?? draft.effort),
      }
    }),
  ]
  const current = entries.find(entry => entry.key === chosen) ?? entries[0]
  const index = draft.stages.findIndex(stage => stage.id === current.key)
  return (
    <ListAndPanel
      label={t("definition.page.views.line")}
      entries={entries}
      current={current.key}
      onChoose={setChosen}
      // The model's and the settings' entries come first and stay there: a workflow's place in the list is two more than in the line.
      onMove={(from, to) => change({ stages: lined(moved(draft.stages, from - FIXED, to - FIXED)) })}
      below={
        <AddStage
          taken={draft.stages.map(stage => stage.id)}
          onAdd={stage => {
            change({ stages: [...draft.stages, stage] })
            setChosen(stage.id)
          }}
        />
      }
    >
      <Panel key={current.key} entry={current}>
        {current.key === ADVANCED ? (
          <AdvancedParts draft={draft} onChange={change} />
        ) : index < 0 ? (
          <>
            <Part>
              <ModelPicker value={draft.model} onChange={model => change({ model })} />
            </Part>
            <Part>
              <HarnessPicker value={draft.harness} model={draft.model} onChange={harness => change({ harness })} />
            </Part>
            <Part>
              <EffortPicker value={draft.effort} model={draft.model} onChange={effort => change({ effort })} />
            </Part>
            <Part>
              <ModelPicker kind="subagents" value={draft.subagents} onChange={subagents => change({ subagents })} />
            </Part>
          </>
        ) : (
          <StageParts
            stages={draft.stages}
            index={index}
            onChange={stages => change({ stages })}
            onChoose={setChosen}
            model={draft.model}
            harness={draft.harness}
            effort={draft.effort}
          />
        )}
      </Panel>
    </ListAndPanel>
  )
}

/** The whole definition as one file. */
export function YamlPanel() {
  const editing = useDefinition()
  if (!editing) return null
  const { config, dirty, savedText, apply } = editing
  return (
    <div className="flex flex-col gap-3">
      <p className="text-xs text-muted-foreground">{config.custom ? t("definition.section.usingCustom") : t("definition.section.usingFile")}</p>
      {dirty ? (
        <p className="text-sm">{t("definition.section.unsavedFirst")}</p>
      ) : (
        // Read again whenever the definition changes, from here or from the other views.
        <Yaml key={`${savedText}${config.custom}`} onSave={text => apply(() => api.saveFactoryYaml(text))} />
      )}
      {config.custom && !dirty && (
        <button
          type="button"
          onClick={() => void apply(api.resetFactory)}
          className="w-fit cursor-pointer text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          {t("definition.section.reset")}
        </button>
      )}
    </div>
  )
}

/**
 * Where a change to the definition gets saved: a bar that stays at the foot of the page while there is one,
 * whichever view it was made in.
 */
export function SaveBar() {
  const editing = useDefinition()
  if (!editing || (!editing.dirty && !editing.error)) return null
  const { draft, dirty, saving, error, apply, discard } = editing
  return (
    <div className="sticky bottom-0 z-10 -mx-4 flex flex-col gap-2 border-t bg-background px-4 py-3 @xl/page:-mx-6 @xl/page:px-6">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span role="status" className="min-w-0 flex-1 text-xs text-muted-foreground">
          {dirty && t("definition.section.unsaved")}
        </span>
        <Button size="sm" variant="ghost" disabled={saving || !dirty} onClick={discard}>
          {t("definition.section.discard")}
        </Button>
        <Button size="sm" disabled={saving || !dirty} onClick={() => void apply(() => api.saveFactory(draft))}>
          {saving ? t("definition.section.saving") : t("definition.section.save")}
        </Button>
      </div>
    </div>
  )
}
