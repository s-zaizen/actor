import { useMemo, useState } from "react"

import { Button } from "@/components/ui/button"
import { EffortPicker, ModelPicker } from "@/features/factory/definition/model"
import { Repositories } from "@/features/factory/definition/repositories"
import type { Definition } from "@/features/factory/definition/shared"
import { Stages } from "@/features/factory/definition/stages"
import { Yaml } from "@/features/factory/definition/yaml"
import { Row } from "@/features/factory/setting-row"
import { useFactory } from "@/hooks/use-factory"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import type { FactoryConfig } from "@/lib/types"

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

/** How the factory is defined: its repositories, its model and its line. Edited here, saved as one definition. */
export function DefinitionSection({ onSaved }: { onSaved: () => void }) {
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
  if (!config || !saved || !draft) return null

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved)
  // A recipe that did not start the last time it was tried, or that waits for a value only the operator has.
  const troubled = config.repositories.some(repository => {
    const recipe = repository.recipe
    return recipe?.lastStart?.ok === false || recipe?.secrets.some(secret => secret.required && !repository.env.includes(secret.name))
  })
  const change = (patch: Partial<Definition>) => {
    setDraft({ ...draft, ...patch })
    setError(undefined)
  }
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

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline gap-3">
        <h2 className="text-sm">{t("definition.section.title")}</h2>
        <p className="text-xs text-muted-foreground">{config.custom ? t("definition.section.usingCustom") : t("definition.section.usingFile")}</p>
      </div>
      <div className="flex flex-col divide-y border">
        <Row
          group="definition"
          title={t("definition.section.rows.repositories")}
          ok={troubled ? false : undefined}
          status={
            draft.repositories
              .map(repository => {
                const services = config.repositories.find(candidate => candidate.github === repository.github)?.recipe?.services ?? []
                return services.length
                  ? t("definition.section.withServices", {
                      name: repository.name,
                      services: services.map(service => service.name).join(t("definition.listSeparator")),
                    })
                  : repository.name
              })
              .join(t("definition.listSeparator")) || t("definition.section.none")
          }
        >
          {() => (
            <Repositories
              value={draft.repositories}
              onChange={repositories => change({ repositories })}
              known={config.repositories}
              defaultTemplate={config.prTemplateDefault}
              defaultTitle={config.prTitleDefault}
              onRecipeChanged={refreshConfig}
            />
          )}
        </Row>
        <Row
          group="definition"
          title={t("definition.section.rows.model")}
          status={`${draft.model || t("definition.model.default")}${draft.effort ? ` · effort ${draft.effort}` : ""}${draft.subagents ? ` · ${t("definition.section.subagents", { model: draft.subagents })}` : ""}`}
        >
          {() => (
            <div className="flex flex-col gap-4">
              <ModelPicker value={draft.model} onChange={model => change({ model })} />
              <EffortPicker value={draft.effort} onChange={effort => change({ effort })} />
              <ModelPicker subagents value={draft.subagents} onChange={subagents => change({ subagents })} />
            </div>
          )}
        </Row>
        <Row
          group="definition"
          title={t("definition.section.rows.stages")}
          status={`${draft.stages.map(stage => localize(stage.title) || t("definition.stages.unnamed")).join(" → ")} → [ ${t("common.steps.review")} ] → ${t("common.steps.publish")}`}
        >
          {() => <Stages value={draft.stages} onChange={stages => change({ stages })} />}
        </Row>
        <Row
          group="definition"
          title={t("definition.section.rows.yaml")}
          status={dirty ? t("definition.section.yamlLocked") : t("definition.section.yamlStatus")}
        >
          {() =>
            dirty ? (
              <p className="text-xs text-muted-foreground">{t("definition.section.unsavedFirst")}</p>
            ) : (
              // Read again whenever the definition changes, from here or from the rows above.
              <Yaml key={`${savedText}${config.custom}`} onSave={text => apply(() => api.saveFactoryYaml(text))} />
            )
          }
        </Row>
      </div>

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {/* Always there, so that it is plain where a change gets saved; it waits, greyed out, until there is one. */}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={saving || !dirty} onClick={() => void apply(() => api.saveFactory(draft))}>
          {saving ? t("definition.section.saving") : t("definition.section.save")}
        </Button>
        <Button size="sm" variant="ghost" disabled={saving || !dirty} onClick={() => (setDraft(saved), setError(undefined))}>
          {t("definition.section.discard")}
        </Button>
        {dirty && (
          <span role="status" className="text-xs text-muted-foreground">
            {t("definition.section.unsaved")}
          </span>
        )}
        {config.custom && !dirty && (
          <button
            type="button"
            onClick={() => void apply(api.resetFactory)}
            className="cursor-pointer text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            {t("definition.section.reset")}
          </button>
        )}
      </div>
    </section>
  )
}
