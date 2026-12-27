import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parse, stringify } from 'yaml'
import { listTasks } from './db.ts'
import { factoryProblem, forRepository, parseFactory, readStage, repositoryOf, stagesOf } from '../core/factory.ts'
import type { Factory, Stage } from '../core/factory.ts'
import type { Task } from '../core/task.ts'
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

/** The workflow of a goal's own run as it ships, written as a stage is. */
const FACTORY_WORKFLOW = join(ROOT, 'stages', 'factory.yaml')

export const shippedWorkflow = (): Stage => readStage(parse(readFileSync(FACTORY_WORKFLOW, 'utf8')) as Parameters<typeof readStage>[0])

/** The workflow of a goal's own run: the definition's own where it has one, else the shipped one. */
export const factoryStage = (factory: Factory): Stage => factory.automatic?.workflow ?? shippedWorkflow()

/** The design template as it ships: what a goal with screens starts from, and what becomes the repository's `DESIGN.md`. */
export const shippedTemplate = (): string => readFileSync(join(ROOT, 'stages', 'design.md'), 'utf8').trim()

/** The design template as it is written: the definition's own where it has one (an empty one is none at all), else the shipped one. */
export const writtenTemplate = (factory: Factory): string => (factory.automatic?.template ?? shippedTemplate()).trim()

/** The design template a goal's run and its tasks are given: the one written where the design is turned on, else none. */
export const designTemplate = (factory: Factory): string => (factory.automatic?.design === true ? writtenTemplate(factory) : '')

/** The template as it is handed to an agent: fenced, so that where it begins and ends cannot be mistaken, whatever headings it has. */
const fenced = (template: string) => `\`\`\`\`markdown\n${template}\n\`\`\`\``

/**
 * What a goal's own run is told of the design template: when the template counts, what the tasks do with it, and
 * the template itself. Said here and not in the workflow's instructions, so that a workflow the operator has
 * rewritten is told as well.
 */
const forRun = (template: string) => `# The factory's design template

For a goal with screens a person uses, and only for such a goal. The task that lays the ground of the project writes \`DESIGN.md\` at the repository's root from this template where the repository has none, and starts the project as the template says: say so in that task's request (the task is given the template itself). Where the goal names examples to look like, sites or pictures, name them in that request too, each with what the goal says of it: that task looks at them and writes into \`DESIGN.md\` what is taken from each. Every task that makes or changes a screen keeps to \`DESIGN.md\`. Each check the template names is one of the goal's conditions, worded so that it is checked by opening the screens. A repository that has a \`DESIGN.md\` keeps it: the template is not used there, and that document's checks are the ones that count. Where the goal names a stack or a look of its own, the goal stands.

${fenced(template)}`

/**
 * A workflow's instructions with a part put in before the request: before the heading the request stands under,
 * where it has one, so that the instructions still end with the request. At the end where they name no request.
 */
function before(prompt: string, part: string): string {
  const at = prompt.lastIndexOf('{{task}}')
  if (at < 0) return `${prompt.trimEnd()}\n\n${part}\n`
  const heading = /(^|\n)#+ [^\n]*\n\s*$/.exec(prompt.slice(0, at))
  const cut = heading ? heading.index + heading[1].length : at
  return `${prompt.slice(0, cut).trimEnd()}\n\n${part}\n\n${prompt.slice(cut)}`
}

/** What a task of a goal is told of the design template, after its request. */
export const designPart = (factory: Factory): string => {
  const template = designTemplate(factory)
  return template
    ? `\n\n---\n\nThe factory's design template is below. It concerns a task that makes or changes a screen a person uses; any other task leaves it aside. A repository that has a DESIGN.md keeps to that one, and this template is not used there. Where the repository has none and this task lays the ground of the project, write DESIGN.md at the repository's root from this template, its opening lines filled in from the goal and from the examples the request names, each of them looked at first, and start the project as it says. Every other task keeps to the DESIGN.md that is there. Where the request names a stack or a look of its own, the request stands.\n\n${fenced(template)}`
    : ''
}

/**
 * The definition as one task sees it: with the stages it goes through as the stages. For a task that changes the
 * repository those are the repository's; for a goal's own run, the one workflow of such a run.
 */
export const forTask = (factory: Factory, task: Pick<Task, 'repo' | 'role'>): Factory => {
  if (task.role !== 'factory') return forRepository(factory, task.repo)
  const stage = factoryStage(factory)
  const template = designTemplate(factory)
  return { ...factory, stages: [template ? { ...stage, prompt: before(stage.prompt, forRun(template)) } : stage] }
}

/** The stages of one repository's line as YAML, each with its instructions in full: what a look at that repository's instructions reads. */
export const lineYaml = (factory: Factory, repository: string): string => stringify({ stages: stagesOf(factory, repository).map(written) }, { lineWidth: 0 })

/**
 * How a stage stood in a repository's line before the repository was given instructions of its own for it: the
 * instructions it had, whether they were the factory's (the line named the stage by its ID, or there was no line
 * of its own), and whether the repository had a line of its own at all.
 */
export interface Before {
  instructions: string
  shared: boolean
  line: boolean
}

/**
 * The definition with one stage of one repository's line given other instructions. Where the stage was the
 * factory's, the repository gets it as its own, and the other repositories keep the factory's. Returns how the
 * stage stood before as well, which is what puts it back; nothing where the repository's line has no such stage.
 */
export function withInstructions(factory: Factory, repository: string, stage: string, instructions: string): { factory: Factory; before: Before } | undefined {
  const repo = repositoryOf(factory, repository)
  const now = repo && stagesOf(factory, repository).find(entry => entry.id === stage)
  if (!repo || !now) return undefined
  const line = repo.stages ?? factory.stages.map(entry => entry.id)
  const before: Before = {
    instructions: now.prompt,
    shared: !repo.stages || repo.stages.some(entry => entry === stage),
    line: Boolean(repo.stages?.length),
  }
  const stages = line.map(entry => ((typeof entry === 'string' ? entry : entry.id) === stage ? { ...now, prompt: instructions } : entry))
  return { factory: { ...factory, repositories: { ...factory.repositories, [repository]: { ...repo, stages } } }, before }
}

/**
 * The definition with a stage of a repository's line put back to how it stood `before`, where it still has the
 * instructions `given` it then. Nothing where they have been changed since, or the stage is gone: what somebody
 * wrote after is not thrown away.
 */
export function withoutInstructions(factory: Factory, repository: string, stage: string, given: string, before: Before): Factory | undefined {
  const repo = repositoryOf(factory, repository)
  const own = repo?.stages?.find((entry): entry is Stage => typeof entry !== 'string' && entry.id === stage)
  if (!repo?.stages || !own || own.prompt !== given) return undefined
  const stages = repo.stages.map(entry => (entry === own ? (before.shared ? stage : { ...own, prompt: before.instructions }) : entry))
  // A line that is the factory's again, stage for stage, where the repository had none of its own, is none again.
  const same = !before.line && stages.length === factory.stages.length && stages.every((entry, at) => entry === factory.stages[at].id)
  const { stages: _line, ...rest } = repo
  return { ...factory, repositories: { ...factory.repositories, [repository]: same ? rest : { ...repo, stages } } }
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
      // The workflow of a goal's own run is written the way a stage is: instructions in the file itself.
      ...(factory.automatic
        ? { automatic: factory.automatic.workflow ? { ...factory.automatic, workflow: written(factory.automatic.workflow) } : factory.automatic }
        : {}),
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
  // The workflow of a goal's own run is an agent's work like any stage.
  const lines = [factory.stages, ...Object.keys(factory.repositories).map(name => stagesOf(factory, name)), [factoryStage(factory)]]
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
