import { createContext, useContext, useEffect, useMemo, useState } from "react"

import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { EffortPicker, harnessName, HarnessPicker, ModelPicker } from "@/features/factory/definition/model"
import { RepositoryFlow } from "@/features/factory/definition/flow"
import { RepositoryColumn } from "@/features/factory/definition/repositories"
import type { Definition } from "@/features/factory/definition/shared"
import { AutomaticParts } from "@/features/factory/definition/automatic"
import { AddStage, StageParts } from "@/features/factory/definition/stages"
import { Yaml } from "@/features/factory/definition/yaml"
import { ListAndPanel, Panel, Part } from "@/features/factory/settings"
import type { Entry } from "@/features/factory/settings"
import { useFactory } from "@/hooks/use-factory"
import { useModels } from "@/hooks/use-models"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { followed, withChangedLines } from "@/lib/line"
import { effortsOf, harnessFits, listedAs, takes } from "@/lib/models"
import { lined, moved } from "@/lib/order"
import type { FactoryConfig, Harness } from "@/lib/types"

const pick = (config: FactoryConfig): Definition => ({
  repositories: config.repositories.map(({ name, github, base, pr_template, pr_title, pr_branch, pr_label, line }) => ({
    name,
    github,
    base,
    pr_template,
    pr_title,
    pr_branch,
    pr_label,
    line,
  })),
  stages: config.stages,
  model: config.model,
  effort: config.effort,
  harness: config.harness,
  subagents: config.subagents,
  gates: config.gates,
  improve: config.improve,
  automatic: config.automatic,
  workflow: config.workflow,
  template: config.template,
  design: config.design,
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
  /** Save the draft. */
  save: () => Promise<boolean>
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
  // So does the one that arrives after a save, even where it reads as the one before: the server may have written
  // what was typed in its own way (a name without the spaces around it, the default branch for an empty one),
  // and a draft that kept what was typed would stay unsaved however often it was saved.
  const [settling, setSettling] = useState(false)
  const [read, setRead] = useState(config)
  if (config !== read) {
    setRead(config)
    if (settling) {
      setSettling(false)
      setDraft(saved)
    }
  }
  if (!config || !saved || !draft || !savedText) return <DefinitionContext.Provider value={undefined}>{children}</DefinitionContext.Provider>

  async function apply(action: () => Promise<unknown>) {
    setSaving(true)
    try {
      await action()
      setSettling(true)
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
    change: patch => {
      const next = { ...draft, ...patch }
      // A repository's line goes with the factory's workflows: where one was added, taken out or moved, a line
      // that named them one for one names them so again, and none keeps the name of one that is gone.
      const ids = (stages: Definition["stages"]) => stages.map(stage => stage.id).join(" ")
      if (patch.stages && ids(patch.stages) !== ids(draft.stages))
        next.repositories = next.repositories.map(repository => ({ ...repository, line: followed(repository.line, draft.stages, patch.stages!) }))
      setDraft(next)
      // What is typed after a save is not given up for the definition that is still on its way.
      setSettling(false)
      setError(undefined)
    },
    discard: () => (setDraft(saved), setError(undefined)),
    // A repository's line that was not changed here is not sent: the server keeps the one it has by now.
    save: () => apply(() => api.saveFactory({ ...draft, repositories: withChangedLines(draft.repositories, saved.repositories) })),
    apply,
    refreshConfig,
  }
  return <DefinitionContext.Provider value={editing}>{children}</DefinitionContext.Provider>
}

/** The definition being edited; undefined until the configuration has arrived. */
export const useDefinition = () => useContext(DefinitionContext)

/** The entries of the definition's own model and effort, of its other settings, of the design template, and of the workflow of a goal's own run; a stage's ID never begins with a sign. */
const MODEL = "+model"
const ADVANCED = "+advanced"
const TEMPLATE = "+template"
const FACTORY = "+factory"

/** How many entries stand before the workflows a task goes through. */
const FIXED = 4

/**
 * The workflows, and whose they are. A column of the repositories at the side chooses: the factory's own, which
 * every repository runs on unless it has something of its own, or one repository's. Beside it the list of what
 * was chosen, in the order it runs, and the panel of the entry chosen in that. The factory's own list has its
 * model, its other settings, the design template, the workflow of a goal's own run and the workflows of a task;
 * a repository's has everything its tasks go through (`RepositoryFlow`).
 */
export function LinePanel() {
  const editing = useDefinition()
  const { models } = useModels()
  // The repository whose flow is shown, by its GitHub name; none for the factory's own.
  const [scope, setScope] = useState<string>()
  const [chosen, setChosen] = useState(MODEL)
  if (!editing) return null
  const { config, draft, change, refreshConfig } = editing
  const repository = draft.repositories.find(candidate => candidate.github === scope)
  const named = (model: string | null) => listedAs(model, models)?.name ?? model ?? t("definition.model.default")
  /** What a workflow runs with, in short (the agent where one is named), and whether the agent and the effort fit the model. */
  const standing = (model: string | null, harness: Harness | null, effort: string | null) => ({
    status: [named(model), harness && harnessName(harness), effort ?? t("definition.model.default")].filter(Boolean).join(" · "),
    ok: (!effort || takes(effortsOf(model, models), effort)) && (!harness || harnessFits(model, models, harness)),
  })
  const factoryName = localize(draft.workflow.title) || t("definition.stages.unnamed")
  const entries: Entry[] = [
    { key: MODEL, title: t("definition.section.rows.model"), ...standing(draft.model, draft.harness, draft.effort) },
    {
      key: ADVANCED,
      title: t("definition.section.rows.advanced"),
      // Where a factory stops, in short: what one may cost, and how many of its tasks are at work at once.
      status: t("definition.advanced.standing", { cost: draft.automatic.limits.goal_cost, parallel: draft.automatic.limits.parallel }),
      ok: true,
    },
    // What a goal with screens starts from: the document its repository gets as DESIGN.md.
    {
      key: TEMPLATE,
      title: t("definition.template.title"),
      status: !draft.design
        ? t("definition.template.off")
        : !draft.template.trim()
          ? t("definition.template.none")
          : draft.template.trim() === config.templateShipped
            ? t("definition.template.shipped")
            : t("definition.template.own"),
      // Hollow while it is off: there is nothing set to stand for.
      ok: draft.design ? true : undefined,
    },
    // What a goal runs first, and again after every round: before the workflows of a task, and not one of them.
    {
      key: FACTORY,
      title: `00 ${factoryName}`,
      name: factoryName,
      ...standing(draft.workflow.model ?? draft.model, draft.workflow.harness ?? draft.harness, draft.workflow.effort ?? draft.effort),
    },
    ...draft.stages.map((stage, at) => {
      const name = localize(stage.title) || t("definition.stages.unnamed")
      return {
        key: stage.id,
        title: `${String(at + 1).padStart(2, "0")} ${name}`,
        name,
        movable: true,
        // A stage actor runs itself has no model to stand ready.
        ...(stage.check
          ? { status: t("definition.check.standing"), ok: true }
          : standing(stage.model ?? draft.model, stage.harness ?? draft.harness, stage.effort ?? draft.effort)),
      }
    }),
  ]
  const current = entries.find(entry => entry.key === chosen) ?? entries[0]
  const index = draft.stages.findIndex(stage => stage.id === current.key)
  const usual = (
    <ListAndPanel
      label={t("definition.page.views.line")}
      entries={entries}
      current={current.key}
      onChoose={setChosen}
      // The entries before the workflows stay where they are: a workflow's place in the list is that many more than in the line.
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
          <AutomaticParts settings={draft.automatic} onChange={automatic => change({ automatic })} />
        ) : current.key === TEMPLATE ? (
          <>
            <Part>
              <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                <div className="flex min-w-48 flex-1 flex-col gap-1">
                  <label htmlFor="definition-design" className="cursor-pointer text-sm font-medium">
                    {t("definition.template.on")}
                  </label>
                  <p id="definition-design-help" className="max-w-prose text-xs text-pretty text-muted-foreground">
                    {t("definition.template.onHelp")}
                  </p>
                </div>
                <input
                  id="definition-design"
                  type="checkbox"
                  role="switch"
                  {...({ switch: "" } as Record<string, string>)}
                  checked={draft.design}
                  onChange={event => change({ design: event.target.checked })}
                  aria-describedby="definition-design-help"
                  className="size-4 shrink-0 cursor-pointer accent-foreground"
                />
              </div>
            </Part>
            <Part>
              <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
                <div className="flex min-w-0 flex-1 basis-80 flex-col gap-2.5">
                  <p className="text-sm text-pretty">{t("definition.template.about")}</p>
                  <p className="text-xs text-pretty text-muted-foreground">{t("definition.template.when")}</p>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 text-muted-foreground"
                  // Nothing to go back to while it is the shipped one.
                  disabled={draft.template.trim() === config.templateShipped}
                  onClick={() => change({ template: config.templateShipped })}
                >
                  {t("definition.workflow.reset")}
                </Button>
              </div>
            </Part>
            <Part>
              <label htmlFor="definition-template" className="text-sm">
                {t("definition.template.label")}
              </label>
              <Textarea
                id="definition-template"
                value={draft.template}
                onChange={event => change({ template: event.target.value })}
                spellCheck={false}
                className="max-h-[32rem] min-h-32 text-sm leading-relaxed"
              />
              <p className="text-xs text-muted-foreground">{t("definition.template.help")}</p>
            </Part>
          </>
        ) : current.key === FACTORY ? (
          <>
            <Part>
              <p className="text-sm text-pretty">{t("definition.workflow.about")}</p>
              <p className="text-xs text-pretty text-muted-foreground">{t("definition.workflow.form")}</p>
            </Part>
            <StageParts
              stages={[draft.workflow]}
              index={0}
              onChange={([workflow]) => change({ workflow })}
              onChoose={setChosen}
              model={draft.model}
              harness={draft.harness}
              effort={draft.effort}
              alone={{
                label: t("definition.workflow.reset"),
                // Nothing to go back to while it is the shipped one.
                disabled: JSON.stringify(draft.workflow) === JSON.stringify(editing.config.workflowShipped),
                onReset: () => change({ workflow: editing.config.workflowShipped }),
              }}
            />
          </>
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
            // A repository whose line has this workflow with other instructions: its own, written in the YAML or by Self Improvement.
            elsewhere={editing.config.repositories
              .filter(repository => {
                const own = repository.ownStages && repository.stages.find(stage => stage.id === current.key)
                return own && own.prompt !== editing.config.stages.find(stage => stage.id === current.key)?.prompt
              })
              .map(repository => repository.name)}
          />
        )}
      </Panel>
    </ListAndPanel>
  )
  return (
    <div className="grid items-start gap-6 @4xl/page:grid-cols-[11.5rem_minmax(0,1fr)]">
      <RepositoryColumn
        value={draft.repositories}
        onChange={repositories => change({ repositories })}
        known={config.repositories}
        chosen={repository?.github}
        onChoose={setScope}
      />
      {repository ? (
        // Drawn anew for each repository: the entry chosen in its flow, and what is typed into its parts, belong to that one.
        <RepositoryFlow
          key={repository.github}
          config={config}
          draft={draft}
          change={change}
          github={repository.github}
          standing={standing}
          onUsual={entry => (setScope(undefined), setChosen(entry === "template" ? TEMPLATE : FACTORY))}
          onGone={() => setScope(undefined)}
          onRecipeChanged={refreshConfig}
        />
      ) : (
        usual
      )}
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
  const { dirty, saving, error, save, discard } = editing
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
        <Button size="sm" disabled={saving || !dirty} onClick={() => void save()}>
          {saving ? t("definition.section.saving") : t("definition.section.save")}
        </Button>
      </div>
    </div>
  )
}
