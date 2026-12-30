import { useId, useState } from "react"
import { XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PullRequestTemplate } from "@/features/factory/definition/pull-request-template"
import { Companions } from "@/features/factory/definition/recipe"
import { awaits, Label, PR_LABEL } from "@/features/factory/definition/repositories"
import type { Definition } from "@/features/factory/definition/shared"
import { StageParts } from "@/features/factory/definition/stages"
import { ListAndPanel, Panel, Part } from "@/features/factory/settings"
import type { Entry } from "@/features/factory/settings"
import { localize, t } from "@/i18n"
import { lineOf, withOwn, withShared } from "@/lib/line"
import type { FactoryConfig, Harness } from "@/lib/types"

/** The entries of a repository's flow that are no workflow of its line; a workflow's ID never begins with a sign. */
const REPOSITORY = "+repository"
const ENVIRONMENT = "+environment"
const TEMPLATE = "+template"
const FACTORY = "+factory"
const PULL = "+pull"

/**
 * Everything one repository's tasks go through, in the order they go through it: the repository itself, its
 * environment, the template and the factory's own workflow (the same for every repository), the workflows of its
 * line, each the factory's or the repository's own, and its pull request. A workflow the repository runs as the
 * factory has it becomes its own on request, and goes back to the factory's the same way.
 */
export function RepositoryFlow({
  config,
  draft,
  change,
  github,
  standing,
  onUsual,
  onGone,
  onRecipeChanged,
}: {
  config: FactoryConfig
  draft: Definition
  change: (patch: Partial<Definition>) => void
  /** The repository shown, by its GitHub name. */
  github: string
  /** What a workflow runs with, in short, and whether that fits its model. */
  standing: (model: string | null, harness: Harness | null, effort: string | null) => { status: string; ok: boolean }
  /** Show the factory's own flow, at the template (`template`) or at its own workflow (`factory`). */
  onUsual: (entry: "template" | "factory") => void
  /** The repository was taken out of the definition. */
  onGone: () => void
  onRecipeChanged: () => void
}) {
  const id = useId()
  const [chosen, setChosen] = useState(REPOSITORY)
  const index = draft.repositories.findIndex(candidate => candidate.github === github)
  const repository = draft.repositories[index]
  if (!repository) return null
  const saved = config.repositories.find(candidate => candidate.name === repository.name && candidate.github === repository.github)
  const patch = (next: Partial<Definition["repositories"][number]>) =>
    change({ repositories: draft.repositories.map((entry, at) => (at === index ? { ...entry, ...next } : entry)) })
  // Turned off and on again, a repository gets back the label it had.
  const label = repository.pr_label || saved?.pr_label || PR_LABEL
  const line = lineOf(repository.line, draft.stages)
  const waiting = awaits(saved)
  const ownPull = Boolean(repository.pr_template || repository.pr_title || repository.pr_branch)
  const entries: Entry[] = [
    {
      key: REPOSITORY,
      title: t("definition.flow.repository"),
      status: `${repository.github} · ${repository.base || t("definition.flow.defaultBranch")}`,
      ok: true,
    },
    {
      key: ENVIRONMENT,
      title: t("definition.flow.environment"),
      status: !saved
        ? t("definition.flow.unsaved")
        : waiting
          ? t("definition.flow.waiting")
          : saved.recipe
            ? t("definition.flow.written")
            : t("definition.flow.unwritten"),
      ok: waiting ? false : saved?.recipe ? true : undefined,
    },
    { key: TEMPLATE, title: t("definition.template.title"), status: t("definition.flow.usual"), ok: true },
    { key: FACTORY, title: `00 ${localize(draft.workflow.title) || t("definition.stages.unnamed")}`, status: t("definition.flow.usual"), ok: true },
    ...line.map(({ stage, own }, at) => ({
      key: stage.id,
      title: `${String(at + 1).padStart(2, "0")} ${localize(stage.title) || t("definition.stages.unnamed")}`,
      status: own ? t("definition.flow.own") : t("definition.flow.usual"),
      ok: stage.check ? true : standing(stage.model ?? draft.model, stage.harness ?? draft.harness, stage.effort ?? draft.effort).ok,
    })),
    { key: PULL, title: t("definition.flow.pull"), status: ownPull ? t("definition.flow.pullOwn") : t("definition.flow.pullUsual"), ok: true },
  ]
  const current = entries.find(entry => entry.key === chosen) ?? entries[0]
  const step = line.find(entry => entry.stage.id === current.key)
  return (
    <ListAndPanel label={t("definition.flow.label", { name: repository.name })} entries={entries} current={current.key} onChoose={setChosen}>
      <Panel key={current.key} entry={current}>
        {current.key === REPOSITORY ? (
          <>
            <Part>
              <label htmlFor={`${id}-base`} className="text-sm">
                {t("definition.flow.base")}
              </label>
              <Input
                id={`${id}-base`}
                value={repository.base}
                onChange={event => patch({ base: event.target.value })}
                placeholder={t("definition.repositories.basePlaceholder")}
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                className="h-8 max-w-md font-mono text-xs"
              />
              <p className="text-xs text-muted-foreground">{t("definition.flow.baseHelp")}</p>
            </Part>
            <Part>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 w-fit text-muted-foreground"
                onClick={() => {
                  change({ repositories: draft.repositories.filter((_, at) => at !== index) })
                  onGone()
                }}
              >
                <XIcon /> {t("definition.flow.remove")}
              </Button>
            </Part>
          </>
        ) : current.key === ENVIRONMENT ? (
          saved ? (
            <Companions
              name={saved.name}
              github={saved.github}
              recipe={saved.recipe}
              env={saved.env}
              resources={saved.resources}
              repositories={config.repositories.map(other => other.github)}
              onChanged={onRecipeChanged}
            />
          ) : (
            <p className="border-t px-4 py-3.5 text-xs text-muted-foreground">{t("definition.repositories.saveFirst")}</p>
          )
        ) : current.key === TEMPLATE ? (
          <Part>
            <p className="text-sm text-pretty">{t("definition.flow.templateSame")}</p>
            <Button type="button" variant="outline" size="sm" className="h-8 w-fit" onClick={() => onUsual("template")}>
              {t("definition.flow.openUsual")}
            </Button>
          </Part>
        ) : current.key === FACTORY ? (
          <Part>
            <p className="text-sm text-pretty">{t("definition.flow.factorySame")}</p>
            <Button type="button" variant="outline" size="sm" className="h-8 w-fit" onClick={() => onUsual("factory")}>
              {t("definition.flow.openUsual")}
            </Button>
          </Part>
        ) : current.key === PULL ? (
          <>
            <div className="border-t px-4 py-3.5">
              <label className="flex w-fit cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  className="shrink-0 cursor-pointer"
                  checked={repository.pr_label !== ""}
                  onChange={event => patch({ pr_label: event.target.checked ? label : "" })}
                />
                {t("definition.repositories.label")}
                <Label value={label} />
              </label>
            </div>
            <PullRequestTemplate
              github={repository.github}
              base={repository.base}
              value={repository.pr_template}
              fallback={config.prTemplateDefault}
              title={repository.pr_title}
              titleFallback={config.prTitleDefault}
              onTitleChange={pr_title => patch({ pr_title })}
              branch={repository.pr_branch}
              onBranchChange={pr_branch => patch({ pr_branch })}
              onChange={pr_template => patch({ pr_template })}
            />
          </>
        ) : step?.own ? (
          <>
            <Part>
              <p className="text-xs text-pretty text-muted-foreground">{t("definition.flow.ownNote")}</p>
            </Part>
            <StageParts
              stages={[step.stage]}
              index={0}
              onChange={([next]) => patch({ line: withOwn(repository.line, draft.stages, next) })}
              onChoose={setChosen}
              model={draft.model}
              harness={draft.harness}
              effort={draft.effort}
              alone={{
                label: t("definition.flow.backToUsual"),
                // Nothing to go back to where the factory has no workflow of this name: it is the repository's alone.
                disabled: !draft.stages.some(stage => stage.id === step.stage.id),
                onReset: () => patch({ line: withShared(repository.line, draft.stages, step.stage.id) }),
              }}
            />
          </>
        ) : step ? (
          <Part>
            <p className="text-sm text-pretty">{t("definition.flow.usualNote")}</p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 w-fit"
              onClick={() => patch({ line: withOwn(repository.line, draft.stages, step.stage) })}
            >
              {t("definition.flow.makeOwn")}
            </Button>
          </Part>
        ) : null}
      </Panel>
    </ListAndPanel>
  )
}
