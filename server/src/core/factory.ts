import { readFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { parse } from 'yaml'
import { HARNESSES } from './credentials.ts'
import type { Harness } from './credentials.ts'
import { END, GATE, SKIP, flowProblem } from './flow.ts'
import { complete, each, inLanguage, readLocalized } from './i18n.ts'
import type { Localized } from './i18n.ts'
import { logProblem } from './log.ts'
import type { LogLine } from './log.ts'
import { DATA, ROOT } from './paths.ts'
import { sectionsProblem } from './report.ts'
import type { Section } from './report.ts'
import { DEFAULT_BRANCH_RULE, DEFAULT_TEMPLATE, DEFAULT_TITLE_RULE, templateProblem } from './template.ts'

/**
 * The factory's definition: the repositories it works on and the stages a
 * task goes through. Reading one and checking one; where the definition in
 * use is kept is the server's matter (`control/definition.ts`).
 */

export interface Repository {
  github: string
  /** The branch a task starts from and its pull request targets; the repository's default branch when left out. */
  base?: string
  /** The repository's pull request template (`template.ts`): a pull request's body is the template filled in and nothing else. `DEFAULT_TEMPLATE` when left out. */
  pr_template?: string
  /**
   * The stages this repository's tasks go through, where they differ from the factory's: a stage of the factory
   * by its ID, or a stage of the repository's own. The factory's stages when left out.
   */
  stages?: (string | Stage)[]
  /** How a pull request's title is written here, in words: the convention as the repository states it for people. `DEFAULT_TITLE_RULE` when left out. */
  pr_title?: string
  /** How a branch is named here, in words; the last stage names the pull request's branch to it. `DEFAULT_BRANCH_RULE` when left out: the repository's own guides decide, and without any the branch is `actor/<task>`. */
  pr_branch?: string
  /** The line actor signs its pull requests' descriptions with; `PR_LABEL` when left out, none when `false`. */
  pr_label?: string | false
}

/** The template a repository's pull requests are written into: its own, or actor's. */
export const templateOf = (repo: Repository | undefined): string => repo?.pr_template || DEFAULT_TEMPLATE

/** The rule a repository's pull request titles are written to: its own, or actor's. */
export const titleRuleOf = (repo: Repository | undefined): string => repo?.pr_title || DEFAULT_TITLE_RULE

/** The rule a repository's branches are named to: its own, or what the repository's guides say. */
export const branchRuleOf = (repo: Repository | undefined): string => repo?.pr_branch || DEFAULT_BRANCH_RULE

/** The line a pull request's description ends with where the definition names none: a badge, drawn by shields.io. */
export const PR_LABEL = '![Powered by actor](https://img.shields.io/badge/powered%20by-actor-2B1CF0)'

/** The line a repository's pull requests are signed with, if any. */
export const labelOf = (repo: Repository): string | undefined => (repo.pr_label === false ? undefined : repo.pr_label || PR_LABEL)

/** `owner/repo` from what an operator pastes: a GitHub URL of any form, or `owner/repo` itself. */
export function parseGithub(input: string): string | undefined {
  const match = input
    .trim()
    .replace(/^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])/, '')
    .match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/.*)?$/)
  // The owner and the name become folders here; one that is only dots would be another folder than its own.
  return match && !DOTS.test(match[1]) && !DOTS.test(match[2]) ? `${match[1]}/${match[2]}` : undefined
}

/** A name made of dots alone, which as a part of a path means the folder itself or the one above. */
const DOTS = /^\.+$/

export interface Stage {
  id: string
  /** Its name on the pages: one text, or one per language. Claude Code is told the English. */
  title: Localized
  /** What Claude Code is told in this stage; `{{task}}` and `{{feedback}}` are filled in. */
  prompt: string
  /** The form the stage's final answer has to fit; without one the stage ends in free text. */
  report?: Section[]
  /** The kinds of lines the stage's running record is made of; without them Claude Code comments as it likes. */
  log?: LogLine[]
  /** The model and the effort this stage runs with; the definition's `agent` when left out. A task's own choice comes before both. */
  model?: string
  effort?: Effort
  /** The agent that runs the model: the definition's `agent`, then the choice made for the model's place in the connections, when left out. */
  harness?: Harness
  /** A condition, in words, under which the task goes past this stage (`flow.ts`); the stage before judges it. */
  skip?: string
  /** A condition, in words, under which the task waits for the operator after this stage; the stage judges it. */
  gate?: string
  /**
   * Set for a stage actor runs itself, with no agent: the repository's own checks, on the work as it stands
   * (`node/check.ts`). Such a stage has no instructions, model or form of its own, and judges no gate.
   */
  check?: Check
}

/** How a stage that runs the checks goes about it; `CHECK` says what is meant where a part is left out. */
export interface Check {
  /**
   * How many times a failure that is the change's doing sends the task back to the agent's stage before this one.
   * Once that many have not mended it, the task goes to its review with the failure.
   */
  retries?: number
  /** The minutes one run of the checks may take; a run that takes longer is stopped and counts as failed. */
  minutes?: number
}

export const CHECK = { retries: 3, minutes: 60 }

/** A check stage's settings, with actor's where the definition names none. */
export const checkOf = (stage: Pick<Stage, 'check'>): Required<Check> => ({ ...CHECK, ...stage.check })

/** The stage a check sends a task back to: the nearest one before it that an agent runs. */
export const agentBefore = <S extends Pick<Stage, 'id' | 'check'>>(stages: S[], stage: Pick<Stage, 'id'>): S | undefined =>
  stages
    .slice(
      0,
      stages.findIndex(entry => entry.id === stage.id),
    )
    .findLast(entry => !entry.check)

/** How much Claude Code thinks and does per turn; its own default when left out. */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

export type Effort = (typeof EFFORTS)[number]

export interface Factory {
  repositories: Record<string, Repository>
  /** `subagents` is the model Claude Code's subagents run on; the stage's own model when left out. */
  agent: { model?: string; effort?: Effort; harness?: Harness; subagents?: string }
  stages: Stage[]
  /** False: no stage's `gate` holds a task, unless the task was asked to judge them. Left out, the gates hold. */
  gates?: false
  /** When the factory looks at its own records for changes to this definition, and what a look reads. */
  improve?: Improve
  /** Where a goal the factory carries through by itself stops. */
  automatic?: Automatic
}

/** The amounts at which a goal is given back to the operator, and how many of its tasks are at work at once. */
export const LIMITS = {
  /** Dollars a goal may cost, and the rounds of evaluating and making tasks it may take. */
  goal_cost: { usual: 20, most: 100_000, whole: false },
  goal_rounds: { usual: 6, most: 1000, whole: true },
  /** How often one task of a goal may be sent back. */
  task_reworks: { usual: 3, most: 100, whole: true },
  /** Dollars the goals' tasks may cost in a day; past it nothing new is started that day. */
  daily_cost: { usual: 50, most: 100_000, whole: false },
  /** Rounds in a row without a better score, after which a goal is stopped. */
  stall_rounds: { usual: 2, most: 100, whole: true },
  /** How many of a goal's tasks are at work at once. */
  parallel: { usual: 3, most: 50, whole: true },
} as const

export type Limit = keyof typeof LIMITS

/**
 * How the factory carries a goal through, as the definition sets it; what is left out is as `automaticOf` has it.
 * A goal is always carried through by the factory itself, from its conditions to the merge of its tasks' pull
 * requests: what is set here is where that stops.
 */
export interface Automatic {
  limits?: Partial<Record<Limit, number>>
  /**
   * The workflow of a goal's own run, in place of the shipped one (`stages/factory.yaml`): it settles what the
   * goal is measured by, checks it, and asks for the tasks that come next. Written as a stage is.
   */
  workflow?: Stage
  /**
   * The design template, in place of the shipped one (`stages/design.md`): what a goal with screens starts from.
   * The task that lays the ground writes it into the repository as `DESIGN.md` where there is none, and the
   * goal's other tasks keep to that. Empty: the factory gives none.
   */
  template?: string
  /** True: the template is given. Left out, it is given to nobody, and stays as it is written for when it is turned on. */
  design?: true
}

/** These settings in full: what the definition sets, and the usual for the rest. */
export function automaticOf(factory: Pick<Factory, 'automatic'>) {
  const { limits } = factory.automatic ?? {}
  return {
    limits: Object.fromEntries(Object.entries(LIMITS).map(([name, { usual }]) => [name, limits?.[name as Limit] ?? usual])) as Record<Limit, number>,
  }
}

/** These settings in full, as the page shows and sends them. */
export type AutomaticSettings = ReturnType<typeof automaticOf>

/** These settings as the definition keeps them: only what differs from the usual, so a definition that changes nothing says nothing. */
export function automaticWritten(settings: AutomaticSettings): Automatic | undefined {
  // What a page sends is read as leniently as a file: a part it lacks is as usual.
  const limits = Object.fromEntries(
    Object.entries(LIMITS).flatMap(([name, { usual }]) => {
      const amount = settings.limits?.[name as Limit]
      return amount === undefined || amount === null || amount === usual ? [] : [[name, Number(amount)]]
    }),
  )
  const kept: Automatic = {
    ...(Object.keys(limits).length ? { limits } : {}),
  }
  return Object.keys(kept).length ? kept : undefined
}

/**
 * These settings as they are written. What they may be is checked by `factoryProblem`, which says so in words. A
 * definition from before a goal was always carried through may still say whether and how far (`on`, `reach`,
 * `measure`), or which changes are left to a person (`hand_over`): those are passed over.
 */
function readAutomatic(raw: unknown): Automatic | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { limits, workflow, template, design } = raw as {
    limits?: Record<string, unknown> | null
    workflow?: Partial<StageEntry> | null
    template?: unknown
    design?: unknown
  }
  const amounts = Object.fromEntries(
    Object.keys(LIMITS).flatMap(name => (limits?.[name] === undefined || limits[name] === null ? [] : [[name, Number(limits[name])]])),
  )
  const automatic: Automatic = {
    ...(Object.keys(amounts).length ? { limits: amounts } : {}),
    // One stage: there is none before it to pass it over, and none after it to wait before.
    ...(workflow ? { workflow: readStage({ ...workflow, id: FACTORY_STAGE, skip: undefined, gate: undefined }) } : {}),
    ...(typeof template === 'string' ? { template } : {}),
    ...(design === true ? { design: true as const } : {}),
  }
  return Object.keys(automatic).length ? automatic : undefined
}

/** The ID of the workflow of a goal's own run, whatever a definition calls it: the events of such a run are kept under it. */
export const FACTORY_STAGE = 'factory'

/**
 * What is wrong with the workflow of a goal's own run, if anything: actor reads the conditions and the next tasks
 * out of its report, so its form has to have them where they are looked for.
 */
export function workflowProblem(stage: Stage): Localized | undefined {
  const typed = (key: string, type: string) => stage.report?.some(section => section.key === key && section.type === type)
  if (!typed('conditions', 'checks') || !typed('tasks', 'list'))
    return {
      ja: 'ファクトリーのワークフローの報告には、key が conditions で type が checks の項目と、key が tasks で type が list の項目が要ります。',
      en: "The report of the factory's workflow needs a section with the key conditions and the type checks, and one with the key tasks and the type list.",
    }
  if (typeof stage.title === 'string' ? !stage.title.trim() : !complete(stage.title))
    return { ja: 'ファクトリーのワークフローに名前がありません。', en: "The factory's workflow has no name." }
  if (!stage.prompt.trim()) return { ja: 'ファクトリーのワークフローの指示が空です。', en: "The factory's workflow has no instructions." }
  return sectionsProblem(stage.title, stage.report ?? [])
}

/** What is wrong with these settings, if anything. */
function automaticProblem(automatic: Automatic): Localized | undefined {
  for (const [name, { most, whole }] of Object.entries(LIMITS)) {
    const amount = automatic.limits?.[name as Limit]
    if (amount === undefined) continue
    if (!(amount > 0 && amount <= most) || (whole && !Number.isInteger(amount)))
      return {
        ja: `ファクトリーの上限 ${name} は、${whole ? '1 以上' : '0 より大きく'} ${most} までの${whole ? '整数' : '数'}です。`,
        en: `A goal's limit ${name} is a ${whole ? 'whole number from 1' : 'number above 0'} up to ${most}.`,
      }
  }
  const unfit = automatic.workflow && workflowProblem(automatic.workflow)
  if (unfit) return unfit
  return undefined
}

/** Self improvement as the definition sets it (`control/improve.ts`); what is left out is as `IMPROVE` has it. */
export interface Improve {
  /** False: a look is made only when the operator asks for one. Left out, the factory also makes them by itself. */
  auto?: false
  /**
   * How many have to come since the last look for the factory to make the next: tasks sent back, failed or
   * discarded (`setbacks`), and tasks that came to their end (`finished`). `false` for a count that starts none.
   */
  after?: { setbacks?: number | false; finished?: number | false }
  /** The most looks the factory makes by itself in a day. */
  daily?: number
  /** How many days of records a look reads. */
  days?: number
  /** The model a look asks; the definition's `agent` model when left out. */
  model?: string
  /**
   * How many tasks have to come after a change is approved for the factory to judge whether it did what it was
   * made for (`control/effect.ts`). `false`: approved changes are not judged.
   */
  effect?: { after?: number } | false
}

/** Self improvement where the definition says nothing about it. */
export const IMPROVE = { setbacks: 3, finished: 10, daily: 1, days: 14, effect: 10 } as const

/**
 * Self improvement in full: what the definition sets, and `IMPROVE` for the rest. A count that starts no look is
 * null, and so is `effect` where approved changes are not judged.
 */
export function improveOf(factory: Pick<Factory, 'improve'>) {
  const { auto, after, daily, days, model, effect } = factory.improve ?? {}
  const count = (own: number | false | undefined, usual: number) => (own === false ? null : (own ?? usual))
  return {
    auto: auto !== false,
    setbacks: count(after?.setbacks, IMPROVE.setbacks),
    finished: count(after?.finished, IMPROVE.finished),
    daily: daily ?? IMPROVE.daily,
    days: days ?? IMPROVE.days,
    model: model ?? null,
    effect: effect === false ? null : (effect?.after ?? IMPROVE.effect),
  }
}

/** Self improvement as it is written: a count as a number, or `false` (or 0) for none. */
function readImprove(raw: unknown): Improve | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const { auto, after, daily, days, model, effect } = raw as {
    auto?: unknown
    after?: { setbacks?: unknown; finished?: unknown } | null
    daily?: unknown
    days?: unknown
    model?: unknown
    effect?: { after?: unknown } | false | null
  }
  // Checked by `factoryProblem`, which says what a count may be.
  const count = (value: unknown): number | false => (value === false || value === 0 ? false : Number(value))
  const counts = {
    ...(after?.setbacks !== undefined && after.setbacks !== null ? { setbacks: count(after.setbacks) } : {}),
    ...(after?.finished !== undefined && after.finished !== null ? { finished: count(after.finished) } : {}),
  }
  const improve: Improve = {
    ...(auto === false ? { auto: false as const } : {}),
    ...(Object.keys(counts).length ? { after: counts } : {}),
    ...(daily !== undefined && daily !== null ? { daily: Number(daily) } : {}),
    ...(days !== undefined && days !== null ? { days: Number(days) } : {}),
    ...(model ? { model: String(model).trim() } : {}),
    ...(effect === false
      ? { effect: false as const }
      : effect?.after !== undefined && effect.after !== null
        ? { effect: { after: Number(effect.after) } }
        : {}),
  }
  return Object.keys(improve).length ? improve : undefined
}

/** Whether a task's stages judge their gates: the task's own choice, else the definition's. */
export const gatesOn = (factory: Pick<Factory, 'gates'>, task: { gates: string | null }) => (task.gates ? task.gates === 'on' : factory.gates !== false)

/** The definition without its gates, for a task whose stages do not judge them. */
export const withoutGates = (factory: Factory): Factory => ({ ...factory, stages: factory.stages.map(({ gate: _gate, ...stage }) => stage) })

/** The model and the effort a stage runs with, by name: a task's own choice, then the stage's, then the definition's; null for the agent's own default. */
export const runsWith = (factory: Factory, stage: Pick<Stage, 'model' | 'effort'> | undefined, task?: { model: string | null; effort: string | null }) => ({
  model: task?.model ?? stage?.model ?? factory.agent.model ?? null,
  effort: task?.effort ?? stage?.effort ?? factory.agent.effort ?? null,
})

/** A stage as written in a file: its prompt inline, or the path of a file that holds it. */
type StageEntry = {
  id: string
  title: Localized
  prompt?: string
  instructions?: string
  report?: Section[]
  log?: LogLine[]
  model?: string
  effort?: string
  harness?: string
  skip?: string
  gate?: string
  check?: unknown
}

/** A check stage's settings as written: `true` for actor's, or the parts that differ. None for a stage an agent runs. */
export function readCheck(value: unknown): Check | undefined {
  if (value === undefined || value === null || value === false) return undefined
  const { retries, minutes } = (typeof value === 'object' ? value : {}) as Record<string, unknown>
  const number = (entry: unknown) => (entry === undefined || entry === null || entry === '' ? undefined : Number(entry))
  return {
    ...(number(retries) !== undefined ? { retries: number(retries) } : {}),
    ...(number(minutes) !== undefined ? { minutes: number(minutes) } : {}),
  }
}

/** A stage as it is written: its instructions inline, or `prompt` naming a file of this installation that holds them. */
export function readStage(stage: Partial<StageEntry> | undefined): Stage {
  // A stage actor runs itself has nothing an agent would be told or would fill in: what is written of that is left out.
  const check = readCheck(stage?.check)
  if (check) {
    const { skip } = flowOf(stage)
    return { id: String(stage?.id ?? ''), title: readLocalized(stage?.title), prompt: '', check, ...(skip ? { skip } : {}) }
  }
  const file = resolve(ROOT, String(stage?.prompt ?? ''))
  // `instructions:` with nothing after it is no instructions, not the word "null".
  const inline = stage?.instructions ?? undefined
  if (inline === undefined && !stage?.prompt) throw new Error(`stage ${stage?.id} needs \`instructions\``)
  if (inline === undefined && !file.startsWith(ROOT + sep)) throw new Error(`stage ${stage?.id}: \`prompt\` must name a file under ${ROOT}`)
  // What the installation keeps to itself is no stage's instructions: its data (the saved credentials among them)
  // and its hidden files (`.env`) would go to the page and to the model as they are.
  if (
    inline === undefined &&
    (file === DATA ||
      file.startsWith(DATA + sep) ||
      relative(ROOT, file)
        .split(sep)
        .some(part => part.startsWith('.')))
  )
    throw new Error(`stage ${stage?.id}: \`prompt\` cannot name a file of actor's data, or a hidden one`)
  return {
    id: String(stage?.id ?? ''),
    title: readLocalized(stage?.title),
    prompt: inline === undefined ? readFileSync(file, 'utf8') : String(inline),
    ...(Array.isArray(stage?.report) && stage.report.length
      ? {
          report: stage.report.map(section => ({
            key: String(section?.key ?? ''),
            title: readLocalized(section?.title),
            type: String(section?.type ?? 'text') as Section['type'],
            ...(section?.description ? { description: String(section.description) } : {}),
            ...(section?.attention === true ? { attention: true } : {}),
          })),
        }
      : {}),
    ...(Array.isArray(stage?.log) && stage.log.length
      ? {
          log: stage.log.map(line => ({
            key: String(line?.key ?? ''),
            title: readLocalized(line?.title),
            ...(line?.description ? { description: String(line.description) } : {}),
          })),
        }
      : {}),
    ...flowOf(stage),
  }
}

/** A stage's model, effort and conditions as they are written. */
export function flowOf(stage: Partial<StageEntry> | undefined): Pick<Stage, 'model' | 'effort' | 'harness' | 'skip' | 'gate'> {
  return {
    ...(stage?.model ? { model: String(stage.model).trim() } : {}),
    // Checked by `factoryProblem`, which names the levels and the agents there are.
    ...(stage?.effort ? { effort: String(stage.effort) as Effort } : {}),
    ...(stage?.harness ? { harness: String(stage.harness) as Harness } : {}),
    ...(stage?.skip && String(stage.skip).trim() ? { skip: String(stage.skip).trim() } : {}),
    ...(stage?.gate && String(stage.gate).trim() ? { gate: String(stage.gate).trim() } : {}),
  }
}

/**
 * The repository a definition has under a name; none under a name it does not have. Asked this way wherever the
 * name comes from outside, because under a name such as `constructor` every object has something.
 */
export const repositoryOf = (factory: Pick<Factory, 'repositories'>, name: string): Repository | undefined =>
  Object.hasOwn(factory.repositories, name) ? factory.repositories[name] : undefined

/** The stages a repository's tasks go through: its own list, with the factory's stages it names by ID, or the factory's. */
export function stagesOf(factory: Factory, repository: string): Stage[] {
  const own = factory.repositories[repository]?.stages
  if (!own?.length) return factory.stages
  return own.flatMap(entry => (typeof entry === 'string' ? factory.stages.filter(stage => stage.id === entry) : [entry]))
}

/** The definition as a task of this repository sees it: with the repository's stages as the stages. */
export const forRepository = (factory: Factory, repository: string): Factory => ({ ...factory, stages: stagesOf(factory, repository) })

/** A definition from its YAML. A stage's `prompt` is a file of this installation, named from its root. */
export function parseFactory(text: string): Factory {
  const raw = parse(text) as
    | {
        repositories?: Record<string, (Partial<Omit<Repository, 'stages'>> & { stages?: unknown[] }) | null>
        agent?: { model?: string; effort?: string; harness?: string; subagents?: string }
        stages?: Partial<StageEntry>[]
        gates?: unknown
        improve?: unknown
        automatic?: unknown
      }
    | undefined
  if (!raw?.repositories || typeof raw.repositories !== 'object' || !Array.isArray(raw.stages) || raw.stages.length === 0) {
    throw new Error('factory.yaml needs `repositories` and at least one entry in `stages`')
  }
  // YAML reads `off` and `no` as words; taken for "not false", they would leave on what was meant to be turned off.
  if (raw.gates !== undefined && raw.gates !== null && typeof raw.gates !== 'boolean') throw new Error('`gates` is true or false')
  const auto = (raw.improve as { auto?: unknown } | null | undefined)?.auto
  if (auto !== undefined && auto !== null && typeof auto !== 'boolean') throw new Error('`improve.auto` is true or false')
  return {
    repositories: Object.fromEntries(
      Object.entries(raw.repositories).map(([name, repo]) => [
        name,
        {
          github: String(repo?.github ?? ''),
          ...(repo?.base ? { base: String(repo.base) } : {}),
          ...(repo?.pr_template ? { pr_template: String(repo.pr_template) } : {}),
          ...(repo?.pr_title ? { pr_title: String(repo.pr_title).trim() } : {}),
          ...(repo?.pr_branch ? { pr_branch: String(repo.pr_branch).trim() } : {}),
          ...(Array.isArray(repo?.stages) && repo.stages.length
            ? { stages: (repo.stages as unknown[]).map(entry => (typeof entry === 'string' ? entry : readStage(entry as Partial<StageEntry>))) }
            : {}),
          ...(repo?.pr_label === false ? { pr_label: false as const } : repo?.pr_label ? { pr_label: String(repo.pr_label).trim() } : {}),
        },
      ]),
    ),
    agent: {
      ...(raw.agent?.model ? { model: String(raw.agent.model) } : {}),
      // Checked by `factoryProblem`, which names the levels there are.
      ...(raw.agent?.effort ? { effort: String(raw.agent.effort) as Effort } : {}),
      ...(raw.agent?.harness ? { harness: String(raw.agent.harness) as Harness } : {}),
      ...(raw.agent?.subagents ? { subagents: String(raw.agent.subagents) } : {}),
    },
    stages: raw.stages.map(readStage),
    ...(raw.gates === false ? { gates: false as const } : {}),
    ...(readImprove(raw.improve) ? { improve: readImprove(raw.improve) } : {}),
    ...(readAutomatic(raw.automatic) ? { automatic: readAutomatic(raw.automatic) } : {}),
  }
}

/** What is wrong with the settings of self improvement, if anything. */
function improveProblem(improve: Improve): Localized | undefined {
  const whole = (value: number | false | undefined, most: number) =>
    value === undefined || value === false || (Number.isInteger(value) && value >= 1 && value <= most)
  if (!whole(improve.after?.setbacks, 1000) || !whole(improve.after?.finished, 1000))
    return {
      ja: '自己改善のきっかけの件数は、1 から 1000 までの整数です。',
      en: 'A count that starts a look of self improvement is a whole number from 1 to 1000.',
    }
  if (!whole(improve.daily, 24))
    return { ja: '自己改善を自動で作る回数は、1 日に 1 回から 24 回までです。', en: 'Self improvement makes from 1 to 24 looks a day by itself.' }
  if (!whole(improve.days, 90))
    return { ja: '自己改善が読む記録は、直近 1 日から 90 日までです。', en: 'Self improvement reads the records of the last 1 to 90 days.' }
  if (improve.effect && !whole(improve.effect.after, 1000))
    return {
      ja: '自己改善の効果を判定するまでのタスク数は、1 から 1000 までの整数です。',
      en: 'Self improvement judges the effect of a change after a whole number of tasks, from 1 to 1000.',
    }
  if (improve.model && /\s/.test(improve.model))
    return { ja: '自己改善のモデル名に空白は使えません。', en: 'The model name of self improvement cannot have spaces.' }
  return undefined
}

/** Names actor uses for its own steps; a stage cannot take one. */
const RESERVED = ['prepare', 'review', 'publish', 'queued', 'done', END, SKIP, GATE]

/** What is wrong with a line of stages, if anything. */
function stagesProblem(stages: Stage[]): Localized | undefined {
  if (stages.length === 0) return { ja: 'ワークフローが 1 つは要ります。', en: 'At least one workflow is needed.' }
  const ids = new Set<string>()
  // A check sends a task back to the agent's stage before it, so it cannot be where the line starts.
  if (stages[0]?.check)
    return {
      ja: `「${inLanguage(stages[0].title, 'ja')}」は Actor が走らせる検査なので、最初には置けません。前にエージェントのワークフローが要ります。`,
      en: `"${inLanguage(stages[0].title, 'en')}" is a check actor runs itself and cannot come first: it needs a workflow of an agent before it.`,
    }
  for (const stage of stages) {
    if (!/^[a-z][a-z0-9-]*$/.test(stage.id) || RESERVED.includes(stage.id))
      return { ja: `ワークフローの ID「${stage.id}」は使えません。`, en: `The workflow ID "${stage.id}" cannot be used.` }
    if (ids.has(stage.id)) return { ja: `ワークフローの ID「${stage.id}」が重なっています。`, en: `The workflow ID "${stage.id}" is used twice.` }
    ids.add(stage.id)
    if (typeof stage.title === 'string' && !stage.title.trim()) return { ja: '名前のないワークフローがあります。', en: 'A workflow has no name.' }
    if (!complete(stage.title))
      return {
        ja: `ワークフロー「${stage.id}」の title は ja と en の両方を書いてください。`,
        en: `The title of the workflow "${stage.id}" needs both ja and en.`,
      }
    if (stage.check) {
      const whole = (value: number | undefined, least: number, most: number) =>
        value === undefined || (Number.isInteger(value) && value >= least && value <= most)
      if (!whole(stage.check.retries, 0, 20))
        return {
          ja: `「${inLanguage(stage.title, 'ja')}」の戻す回数は、0 から 20 までの整数です。`,
          en: `"${inLanguage(stage.title, 'en')}" sends a task back a whole number of times, from 0 to 20.`,
        }
      if (!whole(stage.check.minutes, 1, 720))
        return {
          ja: `「${inLanguage(stage.title, 'ja')}」の 1 回の上限は、1 分から 720 分までの整数です。`,
          en: `One run of "${inLanguage(stage.title, 'en')}" may take a whole number of minutes, from 1 to 720.`,
        }
      continue
    }
    if (!stage.prompt.trim())
      return { ja: `「${inLanguage(stage.title, 'ja')}」の指示が空です。`, en: `"${inLanguage(stage.title, 'en')}" has no instructions.` }
    const problem = (stage.report && sectionsProblem(stage.title, stage.report)) || (stage.log && logProblem(stage.title, stage.log))
    if (problem) return problem
    if (stage.model && /\s/.test(stage.model))
      return {
        ja: `「${inLanguage(stage.title, 'ja')}」のモデル名に空白は使えません。`,
        en: `The model name of "${inLanguage(stage.title, 'en')}" cannot have spaces.`,
      }
    if (stage.effort && !EFFORTS.includes(stage.effort))
      return {
        ja: `「${inLanguage(stage.title, 'ja')}」の effort は ${EFFORTS.join('、')} のどれかです。`,
        en: `The effort of "${inLanguage(stage.title, 'en')}" is one of ${EFFORTS.join(', ')}.`,
      }
    if (stage.harness && !HARNESSES.includes(stage.harness))
      return {
        ja: `「${inLanguage(stage.title, 'ja')}」の harness は ${HARNESSES.join('、')} のどれかです。`,
        en: `The harness of "${inLanguage(stage.title, 'en')}" is one of ${HARNESSES.join(', ')}.`,
      }
  }
  return flowProblem(stages)
}

/** Check a definition that came from the page. Returns what is wrong with it, in the operator's language. */
export function factoryProblem(factory: Factory): Localized | undefined {
  const names = Object.keys(factory.repositories)
  if (names.length === 0) return { ja: 'リポジトリが 1 つは要ります。', en: 'At least one repository is needed.' }
  for (const [name, repo] of Object.entries(factory.repositories)) {
    if (!name) return { ja: '名前のないリポジトリがあります。', en: 'A repository has no name.' }
    if (!/^[\w.-]+$/.test(name) || DOTS.test(name))
      return {
        ja: `リポジトリの名前「${name}」に使えない文字があります（英数字と . _ - のみ）。`,
        en: `The repository name "${name}" has characters that cannot be used (letters, digits and . _ - only).`,
      }
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo.github ?? '') || repo.github.split('/').some(part => DOTS.test(part)))
      return { ja: `${name}: GitHub は owner/repo の形で入れてください。`, en: `${name}: enter GitHub as owner/repo.` }
    if (repo.base && !/^[\w./-]+$/.test(repo.base))
      return { ja: `${name}: ベースブランチの名前に使えない文字があります。`, en: `${name}: the base branch's name has characters that cannot be used.` }
    if (typeof repo.pr_label === 'string' && (repo.pr_label.length > 200 || repo.pr_label.includes('\n')))
      return { ja: `${name}: PR のラベルは 1 行で、200 文字までです。`, en: `${name}: a pull request's label is one line of at most 200 characters.` }
    if (repo.pr_branch && repo.pr_branch.length > 4000)
      return {
        ja: `${name}: ブランチ名の決まりが長すぎます（4,000 字まで）。`,
        en: `${name}: the rule for branch names is too long (4,000 characters at most).`,
      }
    if (repo.pr_title && repo.pr_title.length > 4000)
      return {
        ja: `${name}: PR のタイトルの決まりが長すぎます（4,000 字まで）。`,
        en: `${name}: the rule for pull request titles is too long (4,000 characters at most).`,
      }
    const problem = repo.pr_template && templateProblem(repo.pr_template)
    if (problem) return each(language => `${name}: ${inLanguage(problem, language)}`)
  }
  if (factory.agent.model && /\s/.test(factory.agent.model)) return { ja: 'モデル名に空白は使えません。', en: 'A model name cannot have spaces.' }
  if (factory.agent.subagents && /\s/.test(factory.agent.subagents))
    return { ja: 'サブエージェントのモデル名に空白は使えません。', en: "The subagents' model name cannot have spaces." }
  if (factory.agent.effort && !EFFORTS.includes(factory.agent.effort))
    return { ja: `effort は ${EFFORTS.join('、')} のどれかです。`, en: `effort is one of ${EFFORTS.join(', ')}.` }
  if (factory.agent.harness && !HARNESSES.includes(factory.agent.harness))
    return { ja: `harness は ${HARNESSES.join('、')} のどれかです。`, en: `harness is one of ${HARNESSES.join(', ')}.` }
  const unfit = (factory.improve && improveProblem(factory.improve)) ?? (factory.automatic && automaticProblem(factory.automatic))
  if (unfit) return unfit
  const problem = stagesProblem(factory.stages)
  if (problem) return problem
  for (const [name, repo] of Object.entries(factory.repositories)) {
    if (!repo.stages) continue
    const missing = repo.stages.find(entry => typeof entry === 'string' && !factory.stages.some(stage => stage.id === entry))
    if (missing)
      return { ja: `${name}: ワークフロー「${missing}」は工場のワークフローにありません。`, en: `${name}: the factory has no workflow "${missing}".` }
    const own = stagesProblem(stagesOf(factory, name))
    if (own) return each(language => `${name}: ${inLanguage(own, language)}`)
  }
  return undefined
}
