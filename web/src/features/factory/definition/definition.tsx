import { createContext, useContext, useId, useMemo, useState } from "react"

import { Button } from "@/components/ui/button"
import { EffortPicker, ModelPicker } from "@/features/factory/definition/model"
import { Repositories } from "@/features/factory/definition/repositories"
import type { Definition } from "@/features/factory/definition/shared"
import { Stages } from "@/features/factory/definition/stages"
import { Yaml } from "@/features/factory/definition/yaml"
import { useFactory } from "@/hooks/use-factory"
import { t } from "@/i18n"
import { api } from "@/lib/api"
import type { FactoryConfig } from "@/lib/types"
import { Part } from "@/features/factory/settings"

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
  subagents: config.subagents,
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

/** The model the stages run with, and the stages themselves. */
export function LinePanel() {
  const id = useId()
  const editing = useDefinition()
  if (!editing) return null
  const { draft, change } = editing
  return (
    // Two boxes, as the other tabs' panels: the models, each choice a part of its own; and the stages.
    <div className="flex flex-col gap-6">
      <section aria-labelledby={`${id}-model`} className="border">
        <h2 id={`${id}-model`} className="flex min-h-11 items-center px-3 text-sm font-medium">
          {t("definition.section.rows.model")}
        </h2>
        <Part>
          <ModelPicker value={draft.model} onChange={model => change({ model })} />
        </Part>
        <Part>
          <EffortPicker value={draft.effort} model={draft.model} onChange={effort => change({ effort })} />
        </Part>
        <Part>
          <ModelPicker kind="subagents" value={draft.subagents} onChange={subagents => change({ subagents })} />
        </Part>
      </section>
      <section aria-labelledby={`${id}-stages`} className="border">
        <h2 id={`${id}-stages`} className="flex min-h-11 items-center px-3 text-sm font-medium">
          {t("definition.section.rows.stages")}
        </h2>
        <Part>
          <Stages value={draft.stages} onChange={stages => change({ stages })} model={draft.model} effort={draft.effort} />
        </Part>
      </section>
    </div>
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
