import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { listTasks } from './db.ts'
import { factoryProblem, parseFactory, readStage, repositoryOf, stagesOf } from '../core/factory.ts'
import type { Factory, Stage } from '../core/factory.ts'
import { inLanguage } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import type { Harness } from '../core/credentials.ts'
import { harnessFits, sourceOf } from '../core/source.ts'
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
  ...(stage.harness ? { harness: stage.harness } : {}),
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
      ...(factory.gates === false ? { gates: false } : {}),
      ...(factory.improve ? { improve: factory.improve } : {}),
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

/** The names the pages give the agents. */
const AGENT_NAMES: Record<Harness, string> = { pi: 'pi', 'claude-code': 'Claude Code', codex: 'Codex' }

/**
 * An agent named for a workflow, or for the definition, that cannot run the model it would run: what is wrong, said
 * of the first such. A task's own model is not known here; on it, a misfit falls back on the connections' choice.
 */
function harnessProblem(factory: Factory): Localized | undefined {
  const misfit = (model: string | undefined, harness: Harness | undefined) => harness !== undefined && !harnessFits(sourceOf(model), harness)
  const said = (where: Localized, model: string | undefined, harness: Harness): Localized => {
    const name: Localized = model ?? { ja: 'Claude Code の既定のモデル', en: "Claude Code's default model" }
    return {
      ja: `${inLanguage(where, 'ja')}: ${AGENT_NAMES[harness]} では ${inLanguage(name, 'ja')} を動かせません。Claude のモデルは Claude Code で、ローカルモデルは pi か Claude Code で、プロバイダーを決めた OpenRouter のモデルは pi で動かします。`,
      en: `${inLanguage(where, 'en')}: ${AGENT_NAMES[harness]} cannot run ${inLanguage(name, 'en')}. Claude's models run on Claude Code, the local model on pi or Claude Code, and an OpenRouter model with a provider chosen on pi.`,
    }
  }
  if (misfit(factory.agent.model, factory.agent.harness)) return said({ ja: 'モデル', en: 'Model' }, factory.agent.model, factory.agent.harness!)
  const lines = [factory.stages, ...Object.keys(factory.repositories).map(name => stagesOf(factory, name))]
  for (const stage of lines.flat()) {
    const model = stage.model ?? factory.agent.model
    const harness = stage.harness ?? factory.agent.harness
    if (misfit(model, harness)) return said(stage.title, model, harness!)
  }
  return undefined
}

/** What keeps a definition from being saved, if anything. */
export function definitionProblem(factory: Factory): Localized | undefined {
  const problem = factoryProblem(factory)
  if (problem) return problem
  const misfit = harnessProblem(factory)
  if (misfit) return misfit
  // A task still on the line clones from and publishes to its repository.
  const stranded = listTasks().find(task => !['done', 'discarded'].includes(task.status) && !repositoryOf(factory, task.repo))
  return (
    stranded && {
      ja: `${stranded.repo} は進行中のタスク（${stranded.title}）が使っています。先にそのタスクを終えてください。`,
      en: `${stranded.repo} is in use by a task in progress (${stranded.title}). End that task first.`,
    }
  )
}
