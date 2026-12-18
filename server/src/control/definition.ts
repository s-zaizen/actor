import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { listTasks } from './db.ts'
import { factoryProblem, parseFactory, readStage, repositoryOf } from '../core/factory.ts'
import type { Factory, Stage } from '../core/factory.ts'
import type { Localized } from '../core/i18n.ts'
import { DATA, ROOT, save } from '../core/paths.ts'

/**
 * The definition in use: `factory.yaml` as shipped, or the one saved from the
 * settings page.
 */

/** The definition saved from the settings page. While it exists it replaces `factory.yaml`. */
const SAVED_FACTORY = join(DATA, 'factory.yaml')

export const factoryIsCustom = () => existsSync(SAVED_FACTORY)

/** Read on every use, so an edit applies to the next task without a restart. */
export function loadFactory(): Factory {
  return parseFactory(readFileSync(factoryIsCustom() ? SAVED_FACTORY : join(ROOT, 'factory.yaml'), 'utf8'))
}

/** More stages to start from on the settings page, beside the shipped line: written as the stages of `factory.yaml` are. */
const TEMPLATES = join(ROOT, 'stages', 'templates.yaml')

/**
 * The stages a stage added on the settings page can start from, each with its instructions read from its file: the
 * shipped line's, then the others that ship.
 */
export function shippedStages(): Stage[] {
  const line = parseFactory(readFileSync(join(ROOT, 'factory.yaml'), 'utf8')).stages
  const more = existsSync(TEMPLATES) ? ((parse(readFileSync(TEMPLATES, 'utf8')) as unknown[] | null) ?? []) : []
  return [...line, ...more.map(entry => readStage(entry as Parameters<typeof readStage>[0]))]
}

const written = (stage: Stage) => ({
  id: stage.id,
  title: stage.title,
  ...(stage.model ? { model: stage.model } : {}),
  ...(stage.effort ? { effort: stage.effort } : {}),
  instructions: stage.prompt,
  ...(stage.report ? { report: stage.report } : {}),
  ...(stage.log ? { log: stage.log } : {}),
  ...(stage.skip ? { skip: stage.skip } : {}),
  ...(stage.gate ? { gate: stage.gate } : {}),
})

/** A definition as the YAML the page saves: every stage's instructions in the file itself. */
const factoryYaml = (factory: Factory) =>
  stringify(
    {
      // A repository's own stages are written the way the factory's are: instructions in the file itself.
      repositories: Object.fromEntries(
        Object.entries(factory.repositories).map(([name, repo]) => [
          name,
          repo.stages ? { ...repo, stages: repo.stages.map(entry => (typeof entry === 'string' ? entry : written(entry))) } : repo,
        ]),
      ),
      agent: factory.agent,
      stages: factory.stages.map(written),
    },
    // No folding: a prompt keeps the line breaks it was written with.
    { lineWidth: 0 },
  )

export function saveFactory(factory: Factory): void {
  saveFactoryText(`# Saved from actor's settings page. Remove this file to go back to factory.yaml.\n${factoryYaml(factory)}`)
}

/** The definition in use, as YAML to edit: the saved one as it was written, or `factory.yaml` with its prompts filled in. */
export function factoryText(): string {
  return factoryIsCustom() ? readFileSync(SAVED_FACTORY, 'utf8') : factoryYaml(loadFactory())
}

/** Save a definition as written, comments and all. Check it with `parseFactory` and `factoryProblem` first. */
export function saveFactoryText(text: string): void {
  save(SAVED_FACTORY, text.endsWith('\n') ? text : `${text}\n`)
}

export function resetFactory(): void {
  rmSync(SAVED_FACTORY, { force: true })
}

/** What keeps a definition from being saved, if anything. */
export function definitionProblem(factory: Factory): Localized | undefined {
  const problem = factoryProblem(factory)
  if (problem) return problem
  // A task still on the line clones from and publishes to its repository.
  const stranded = listTasks().find(task => !['done', 'discarded'].includes(task.status) && !repositoryOf(factory, task.repo))
  return (
    stranded && {
      ja: `${stranded.repo} は進行中のタスク（${stranded.title}）が使っています。先にそのタスクを終えてください。`,
      en: `${stranded.repo} is in use by a task in progress (${stranded.title}). End that task first.`,
    }
  )
}
