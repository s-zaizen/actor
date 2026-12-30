import { Hono } from 'hono'
import {
  definitionProblem,
  factoryIsCustom,
  factoryStage,
  factoryText,
  loadFactory,
  resetFactory,
  saveFactory,
  saveFactoryText,
  shippedStages,
  shippedTemplate,
  shippedWorkflow,
  writtenTemplate,
} from '../definition.ts'
import { lookAgain } from '../goals.ts'
import { listModels } from '../models.ts'
import { readRecipe, removeRecipe, saveRecipe } from '../recipes.ts'
import { claudeToken, ghEnv, repositoryEnv, saveRepositoryEnv } from '../../core/credentials.ts'
import { run } from '../../core/exec.ts'
import { DEFAULT_TEMPLATE, DEFAULT_TITLE_RULE } from '../../core/template.ts'
import {
  automaticOf,
  automaticWritten,
  FACTORY_STAGE,
  flowOf,
  IMPROVE,
  improveOf,
  labelOf,
  parseFactory,
  parseGithub,
  PR_LABEL,
  readCheck,
  readStage,
  repositoryOf,
  stagesOf,
} from '../../core/factory.ts'
import type { AutomaticSettings, Stage } from '../../core/factory.ts'
import type { Factory, Improve } from '../../core/factory.ts'
import { inLanguage, mapped, readLocalized, said } from '../../core/i18n.ts'
import type { Localized } from '../../core/i18n.ts'
import { ENV_NAME, requested } from '../../core/recipe.ts'
import { parseRecipe } from '../../core/recipe.ts'

/** The factory's definition and what belongs to each repository: its recipe, its variables. */
export const routes = new Hono()

routes.get('/api/config', c => {
  const factory = loadFactory()
  return c.json({
    repositories: Object.entries(factory.repositories).map(([name, repo]) => ({
      name,
      github: repo.github,
      base: repo.base ?? '',
      pr_template: repo.pr_template ?? '',
      pr_title: repo.pr_title ?? '',
      pr_branch: repo.pr_branch ?? '',
      // The stages its tasks go through, and whether that is a line of its own.
      stages: stagesOf(factory, name),
      ownStages: Boolean(repo.stages?.length),
      // Its line as the definition has it: a stage of the factory by its ID, or a stage of its own; null where it has none of its own.
      line: repo.stages?.length ? repo.stages : null,
      // The line its pull requests' descriptions are signed with; empty for none.
      pr_label: labelOf(repo) ?? '',
      // What runs beside it, once its first task has worked that out.
      recipe: readRecipe(repo.github) ?? null,
      // The names of the variables entered for it. Their values never come back.
      env: Object.keys(repositoryEnv(repo.github)),
      // What a task of it asks its node for.
      resources: requested(readRecipe(repo.github)),
    })),
    stages: factory.stages,
    model: factory.agent.model ?? null,
    effort: factory.agent.effort ?? null,
    harness: factory.agent.harness ?? null,
    subagents: factory.agent.subagents ?? null,
    // Whether the stages' gates hold a task that was not asked otherwise.
    gates: factory.gates !== false,
    // Self improvement in full: when the factory looks at its records by itself, and what a look reads.
    improve: improveOf(factory),
    // Where a goal the factory carries through stops, in full.
    automatic: automaticOf(factory),
    // The workflow of a goal's own run, and whether it is this definition's own or the shipped one.
    workflow: factoryStage(factory),
    workflowOwn: Boolean(factory.automatic?.workflow),
    workflowShipped: shippedWorkflow(),
    // The design template a goal with screens starts from: this definition's own, or the shipped one.
    template: writtenTemplate(factory),
    templateShipped: shippedTemplate(),
    // Whether the template is given at all. It is not until it is turned on: off, it is kept as it is written.
    design: factory.automatic?.design === true,
    signedIn: Boolean(claudeToken()),
    // Saved from the settings page, as opposed to read from factory.yaml.
    custom: factoryIsCustom(),
    // What a repository without a pull request template of its own gets.
    prTemplateDefault: DEFAULT_TEMPLATE,
    prTitleDefault: DEFAULT_TITLE_RULE,
  })
})

/** Self improvement as the definition keeps it: only what differs from `IMPROVE`, so a definition that changes nothing says nothing. */
function written(improve: {
  auto?: boolean
  setbacks?: number | null
  finished?: number | null
  daily?: number
  days?: number
  model?: string | null
  effect?: number | null
}): Improve | undefined {
  // A count the page turned off comes as null; one it does not know is left as usual.
  const count = (own: number | null | undefined, usual: number) =>
    own === null ? { value: false as const } : own !== undefined && own !== usual ? { value: own } : undefined
  const setbacks = count(improve.setbacks, IMPROVE.setbacks)
  const finished = count(improve.finished, IMPROVE.finished)
  const kept: Improve = {
    ...(improve.auto === false ? { auto: false as const } : {}),
    ...(setbacks || finished ? { after: { ...(setbacks ? { setbacks: setbacks.value } : {}), ...(finished ? { finished: finished.value } : {}) } } : {}),
    ...(improve.daily !== undefined && improve.daily !== IMPROVE.daily ? { daily: improve.daily } : {}),
    ...(improve.days !== undefined && improve.days !== IMPROVE.days ? { days: improve.days } : {}),
    ...(improve.model?.trim() ? { model: improve.model.trim() } : {}),
    // Null: approved changes are not judged. A page that does not know the setting leaves it as usual.
    ...(improve.effect === null
      ? { effect: false as const }
      : improve.effect !== undefined && improve.effect !== IMPROVE.effect
        ? { effect: { after: improve.effect } }
        : {}),
  }
  return Object.keys(kept).length ? kept : undefined
}

/**
 * The workflow of a goal's own run as the page sent it, where it is not the shipped one: a definition that changes
 * nothing of it says nothing, and goes with the shipped one as that changes.
 */
function ownWorkflow(stage: Stage): Stage | undefined {
  const own = readStage({
    id: FACTORY_STAGE,
    title: mapped(readLocalized(stage.title), text => text.trim()),
    instructions: stage.prompt,
    ...(stage.report?.length ? { report: stage.report } : {}),
    ...(stage.log?.length ? { log: stage.log } : {}),
    // One stage: there is none before it to pass it over, and none after it to wait before.
    ...flowOf({ ...stage, skip: undefined, gate: undefined }),
  })
  return JSON.stringify(own) === JSON.stringify(shippedWorkflow()) ? undefined : own
}

/** A stage as the page sent it, as the definition keeps one: the factory's, or one of a repository's own. */
const stageWritten = (stage: Stage): Stage =>
  // A check keeps its settings and the condition it is passed over on, and nothing an agent's stage has.
  readCheck(stage.check)
    ? readStage({ id: stage.id, title: mapped(readLocalized(stage.title), text => text.trim()), check: stage.check, skip: stage.skip })
    : agentWritten(stage)

const agentWritten = (stage: Stage): Stage => ({
  id: stage.id,
  // A title comes as one text or as a map of the languages, and is kept as it came.
  title: mapped(readLocalized(stage.title), text => text.trim()),
  prompt: stage.prompt,
  ...(stage.report?.length ? { report: stage.report.map(section => ({ ...section, title: mapped(readLocalized(section?.title), text => text.trim()) })) } : {}),
  ...(stage.log?.length ? { log: stage.log.map(line => ({ ...line, title: mapped(readLocalized(line?.title), text => text.trim()) })) } : {}),
  // The stage's model, effort and harness as the page chose them; its conditions as the page was given them.
  ...flowOf(stage),
})

/**
 * A repository's line as the page sent it: a stage of the factory by its ID, or a stage of the repository's own.
 * None where it names the factory's stages one for one, in their order: such a line says nothing, and goes with
 * the factory's as those change.
 */
function lineWritten(line: (string | Stage)[] | null, stages: Stage[]): (string | Stage)[] | undefined {
  const entries: (string | Stage)[] = []
  for (const entry of line ?? []) {
    if (typeof entry === 'string') {
      if (entry.trim()) entries.push(entry.trim())
    } else if (entry && typeof entry === 'object') entries.push(stageWritten(entry))
  }
  const same = entries.length === stages.length && entries.every((entry, at) => entry === stages[at].id)
  return entries.length === 0 || same ? undefined : entries
}

routes.post('/api/factory', async c => {
  const body = (await c.req.json()) as {
    repositories?: {
      name?: string
      github?: string
      base?: string
      pr_template?: string
      pr_title?: string
      pr_branch?: string
      pr_label?: string
      /** Its line: a stage of the factory by its ID, or one of its own; `null` for the factory's line. A page that does not edit lines sends none, and the line stays. */
      line?: (string | Stage)[] | null
    }[]
    model?: string | null
    effort?: string | null
    harness?: string | null
    subagents?: string | null
    stages?: Factory['stages']
    gates?: boolean
    improve?: Parameters<typeof written>[0]
    automatic?: AutomaticSettings
    /** The workflow of a goal's own run; `null` for the shipped one again. */
    workflow?: Stage | null
    /** The design template; `null` for the shipped one again, empty for none. */
    template?: string | null
    /** Whether the template is given; a page that does not know of the switch sends none, and it stays as it is. */
    design?: boolean
  }
  const stages = (body.stages ?? []).map(stageWritten)
  const repositories: Factory['repositories'] = {}
  const before = loadFactory()
  for (const entry of body.repositories ?? []) {
    const github = parseGithub(entry.github ?? '')
    if (!github) {
      return c.json(
        {
          error: {
            ja: `「${entry.github}」は GitHub のリポジトリとして読めません。URL か owner/repo を入れてください。`,
            en: `"${entry.github}" cannot be read as a GitHub repository. Enter a URL or owner/repo.`,
          },
        },
        400,
      )
    }
    const name = entry.name?.trim() || github.split('/')[1]
    if (Object.hasOwn(repositories, name))
      return c.json({ error: { ja: `同じ名前のリポジトリがあります（${name}）。`, en: `Two repositories have the same name (${name}).` } }, 400)
    let base = entry.base?.trim()
    if (!base) {
      // Asking GitHub for the default branch also shows, before any task, that the repository can be read.
      const found = await run('gh', ['api', `repos/${github}`, '--jq', '.default_branch'], { env: ghEnv() })
      if (found.code !== 0) {
        return c.json(
          {
            error: {
              ja: `${github} が見つからないか、読む権限がありません。GitHub の連携を確かめてください。`,
              en: `${github} was not found, or may not be read. Check the GitHub connection.`,
            },
          },
          400,
        )
      }
      base = found.stdout.trim()
    }
    // An entry without the field is from a page loaded before the field was there: the label stays as the default has it.
    const label = entry.pr_label?.trim()
    repositories[name] = {
      github,
      base,
      ...(entry.pr_template?.trim() ? { pr_template: entry.pr_template.trim() } : {}),
      ...(entry.pr_title?.trim() ? { pr_title: entry.pr_title.trim() } : {}),
      ...(entry.pr_branch?.trim() ? { pr_branch: entry.pr_branch.trim() } : {}),
      // A page from before a repository's line could be edited sends none: it stays as the definition has it.
      ...(entry.line === undefined
        ? repositoryOf(before, name)?.github === github && before.repositories[name].stages
          ? { stages: before.repositories[name].stages }
          : {}
        : lineWritten(entry.line, stages)
          ? { stages: lineWritten(entry.line, stages) }
          : {}),
      ...(label === '' ? { pr_label: false as const } : label && label !== PR_LABEL ? { pr_label: label } : {}),
    }
  }
  // A page loaded before goals had settings sends none, and one from before a goal's run had a
  // workflow to edit sends none of that: either stays as the definition has it.
  const { workflow: keptWorkflow, template: keptTemplate, design: keptDesign, ...keptSettings } = before.automatic ?? {}
  const workflow = body.workflow === undefined ? keptWorkflow : body.workflow === null ? undefined : ownWorkflow(body.workflow)
  // The template is written down only where it is not the shipped one: a definition that changes nothing of it goes with the shipped one as that changes.
  const template =
    body.template === undefined ? keptTemplate : body.template === null || body.template.trim() === shippedTemplate() ? undefined : body.template.trim()
  const settings = {
    ...(body.automatic ? automaticWritten(body.automatic) : keptSettings),
    ...(workflow ? { workflow } : {}),
    ...(template !== undefined ? { template } : {}),
    ...((body.design === undefined ? keptDesign === true : body.design) ? { design: true as const } : {}),
  }
  const automatic = Object.keys(settings).length ? settings : undefined
  const factory: Factory = {
    repositories,
    agent: {
      ...(body.model?.trim() ? { model: body.model.trim() } : {}),
      ...(body.effort ? { effort: body.effort as Factory['agent']['effort'] } : {}),
      ...(body.harness ? { harness: body.harness as Factory['agent']['harness'] } : {}),
      ...(body.subagents?.trim() ? { subagents: body.subagents.trim() } : {}),
    },
    ...(body.gates === false ? { gates: false as const } : {}),
    // A page loaded before self improvement had settings sends none: they stay as the definition has them.
    ...((body.improve ? written(body.improve) : before.improve) ? { improve: body.improve ? written(body.improve) : before.improve } : {}),
    ...(automatic ? { automatic } : {}),
    stages,
  }
  const problem = definitionProblem(factory)
  if (problem) return c.json({ error: problem }, 400)
  saveFactory(factory)
  // Where a goal stops may have changed: the goals under way are looked at again at once.
  lookAgain()
  return c.json({ ok: true })
})

/** Where GitHub looks for a repository's pull request template. */
const TEMPLATE_PATHS = ['.github', '', 'docs'].flatMap(folder =>
  ['pull_request_template.md', 'PULL_REQUEST_TEMPLATE.md'].map(file => (folder ? `${folder}/${file}` : file)),
)

/** A repository's own pull request template, read from GitHub, for the settings page to take over. */
routes.post('/api/github/pr-template', async c => {
  const body = (await c.req.json()) as { github?: string; base?: string }
  const github = parseGithub(body.github ?? '')
  if (!github) return c.json({ error: { ja: 'GitHub のリポジトリとして読めません。', en: 'This cannot be read as a GitHub repository.' } }, 400)
  const base = body.base?.trim()
  if (base && !/^[\w./-]+$/.test(base))
    return c.json({ error: { ja: 'ベースブランチの名前に使えない文字があります。', en: "The base branch's name has characters that cannot be used." } }, 400)
  for (const path of TEMPLATE_PATHS) {
    const found = await run(
      'gh',
      ['api', '-H', 'Accept: application/vnd.github.raw', `repos/${github}/contents/${path}${base ? `?ref=${encodeURIComponent(base)}` : ''}`],
      { env: ghEnv() },
    )
    if (found.code === 0 && found.stdout.trim()) return c.json({ path, template: found.stdout })
  }
  return c.json(
    {
      error: {
        ja: `${github} に PR のテンプレートが見つかりません（.github、ルート、docs の pull_request_template.md）。`,
        en: `${github} has no pull request template (pull_request_template.md in .github, the root or docs).`,
      },
    },
    404,
  )
})

/** The models the connected account can use, for choosing one on the settings page. */
routes.get('/api/models', async c => {
  try {
    return c.json({ models: await listModels() })
  } catch (cause) {
    const why = said(cause)
    return c.json(
      { error: { ja: `モデルの一覧を取得できません: ${inLanguage(why, 'ja')}`, en: `The list of models cannot be fetched: ${inLanguage(why, 'en')}` } },
      502,
    )
  }
})

/** The definition as YAML, for editing it whole. */
routes.get('/api/factory/yaml', c => c.json({ text: factoryText() }))

/** The shipped stages, whatever the definition in use has: a stage added on the settings page starts from one of them, or from nothing. */
routes.get('/api/stage-templates', c => c.json({ stages: shippedStages() }))

routes.post('/api/factory/yaml', async c => {
  const { text = '' } = (await c.req.json()) as { text?: string }
  let factory: Factory
  try {
    factory = parseFactory(text)
  } catch (cause) {
    const why = said(cause)
    return c.json({ error: { ja: `定義として読めません: ${inLanguage(why, 'ja')}`, en: `This cannot be read as a definition: ${inLanguage(why, 'en')}` } }, 400)
  }
  const problem = definitionProblem(factory)
  if (problem) return c.json({ error: problem }, 400)
  saveFactoryText(text)
  return c.json({ ok: true })
})

routes.post('/api/factory/reset', c => {
  resetFactory()
  return c.json({ ok: true })
})

const NO_REPOSITORY: Localized = { ja: 'そのリポジトリは定義にありません。', en: 'That repository is not in the definition.' }

/** Replace a repository's recipe with the operator's own. */
routes.post('/api/recipes/:name', async c => {
  const factory = loadFactory()
  const repo = repositoryOf(factory, c.req.param('name'))
  if (!repo) return c.json({ error: NO_REPOSITORY }, 404)
  try {
    // What was measured is not the operator's to write, and stays.
    saveRecipe(repo.github, { ...parseRecipe(await c.req.json(), repo.github, factory, 'operator'), measured: readRecipe(repo.github)?.measured })
  } catch (error) {
    return c.json({ error: said(error) }, 400)
  }
  return c.json({ ok: true })
})

/** Set one of a repository's environment variables or secrets; an empty value removes it. */
routes.post('/api/repositories/:name/env', async c => {
  const repo = repositoryOf(loadFactory(), c.req.param('name'))
  if (!repo) return c.json({ error: NO_REPOSITORY }, 404)
  const { name = '', value = '' } = (await c.req.json()) as { name?: string; value?: string }
  if (!ENV_NAME.test(name.trim()))
    return c.json(
      {
        error: {
          ja: '名前は英数字と _ で、数字以外から始めてください（例: OPENAI_API_KEY）。',
          en: 'A name has letters, digits and _, and does not start with a digit (e.g. OPENAI_API_KEY).',
        },
      },
      400,
    )
  saveRepositoryEnv(repo.github, name.trim(), value)
  return c.json({ ok: true })
})

/** Forget a repository's recipe; Claude Code works it out again in the next task. */
routes.post('/api/recipes/:name/reset', c => {
  const repo = repositoryOf(loadFactory(), c.req.param('name'))
  if (!repo) return c.json({ error: NO_REPOSITORY }, 404)
  removeRecipe(repo.github)
  return c.json({ ok: true })
})
