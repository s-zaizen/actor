import type { Factory } from './factory.ts'
import { Problem } from './i18n.ts'
import type { Localized } from './i18n.ts'
import { DEFAULT_RESOURCES } from './protocol.ts'
import type { Resources } from './protocol.ts'

/**
 * A repository's recipe: what has to run beside it and how the project is set
 * up and checked. Its form and reading one as written; the server keeps the
 * recipes (`control/recipes.ts`).
 */

/** Something that has to run beside a repository's environment: a backend, a database. */
export interface Service {
  /** Its host name on the task's network. */
  name: string
  /** `owner/repo` of a repository in the definition, started in its own environment. */
  repository?: string
  /** Or an image to run as it is. */
  image?: string
  /** Runs in the foreground: for a repository in its checkout, for an image in place of its default command. */
  command?: string
  /** The port it listens on; actor waits for it. */
  port?: number
  env?: Record<string, string>
  /** Seconds to wait for the port, for a service that builds first. */
  timeout?: number
  /** For a repository: folders of its environment kept between tasks, as in `Recipe.caches`. */
  caches?: string[]
}

/** How the repository's own application is started in a task's environment, for the operator to try what the task made. */
export interface Preview {
  /** Runs in the foreground, in the task's checkout, as a service's command does. */
  command: string
  /** The port it listens on in the environment; actor waits for it and carries the browser's requests to it. */
  port: number
  /** The page the link opens, where that is not `/`. */
  path?: string
  /** Given to the command, over the recipe's `env`. */
  env?: Record<string, string>
  /** Seconds to wait for the port, for an application that builds first. */
  timeout?: number
}

/**
 * How the repository's own CI is run on a node, by a stage that checks the work with no agent (`node/ci.ts`): its
 * GitHub Actions workflows, under act, the way a pull request starts them.
 */
export interface Ci {
  /** The workflow files to run, each from the repository's root. Empty: every workflow a pull request starts. */
  workflows: string[]
  /** `runs-on` labels and the image a job with that label runs in, where it is not act's usual one. */
  runners: Record<string, string>
  /** What the workflows read as `vars.NAME`. Not for secrets: a run is given none. */
  vars: Record<string, string>
}

/**
 * What a repository needs running to be developed and verified. Claude Code
 * works it out once, in the repository's first task; later tasks start from it.
 */
export interface Recipe {
  services: Service[]
  /** Given to the repository's own environment, so its code finds the services. */
  env: Record<string, string>
  /**
   * What the environment itself needs installed, apart from the project: system packages, a browser, fonts. Run
   * once, in an environment as it was created, which is then saved with it: the tasks after it start with it.
   */
  install: string[]
  /** The project's own setup, run in the repository's environment once the services are up: install, build, migrate. */
  setup: string[]
  /** The project's own tests and checks; the stages are told to run the ones a change touches. */
  checks: string[]
  /**
   * Folders of the repository's environment that are kept on the node between
   * tasks: downloaded dependencies, build output. A path is absolute or
   * relative to the repository's root. The clone itself is never shared.
   */
  caches: string[]
  /** What a task of this repository may use on its node. Left out, a measurement or actor's default decides. */
  resources?: Partial<Resources>
  /**
   * How the application is started for a preview. `null` says the repository has nothing a browser could open;
   * left out, nobody has looked yet, and the first preview of a recipe Claude Code wrote has it worked out.
   */
  preview?: Preview | null
  /**
   * How the repository's CI is run by a stage that checks the work. `null` says it is not run on the nodes (the
   * recipe's `checks` are, in its place); left out, nobody has looked yet.
   */
  ci?: Ci | null
  /** The most memory (GiB) one container of a task held, as measured on earlier tasks. */
  measured?: { memory: number; at: string }
  /** Values only the operator has, by the name of the environment variable they are entered under on the settings page. */
  secrets: { name: string; description: string; required: boolean }[]
  /** What could not be set up without the operator, such as a secret. */
  missing: string[]
  /** Checks found to fail on the unchanged base. A task is not to take them for its own doing. */
  known: Known[]
  notes: string
  /** Who wrote it last. An operator's recipe is not rewritten by Claude Code. */
  source: 'agent' | 'operator'
  updatedAt: string
  /** How the last start from it went. */
  lastStart?: { ok: boolean; at: string; error?: Localized }
}

/** A check that fails on the unchanged base: what fails in it, why as far as that is known, and the commit it was seen on. */
export interface Known {
  command: string
  failure: string
  cause: string
  commit: string
}

/** An entry of `known` as written. Before its parts had fields of their own it was one line, "command: what fails (commit)". */
function knownOf(entry: unknown): Known | undefined {
  if (typeof entry === 'object' && entry !== null) {
    const { command, failure, cause, commit } = entry as Record<string, unknown>
    const text = (value: unknown) => (value === undefined || value === null ? '' : String(value).trim())
    return text(command) ? { command: text(command), failure: text(failure), cause: text(cause), commit: text(commit) } : undefined
  }
  const line = String(entry ?? '').trim()
  if (!line) return undefined
  const at = line.indexOf(': ')
  return { command: at > 0 ? line.slice(0, at) : line, failure: at > 0 ? line.slice(at + 2) : '', cause: '', commit: '' }
}

export const knownList = (value: unknown): Known[] => (Array.isArray(value) ? value : []).map(knownOf).filter(entry => entry !== undefined)

/** A known failure in a line, as Claude Code is told about it. */
export const knownLine = ({ command, failure, cause, commit }: Known) =>
  [`\`${command}\``, failure && `: ${failure}`, cause && ` (cause: ${cause})`, commit && ` (seen on commit ${commit})`].filter(Boolean).join('')

/** The part of a recipe that is written, by Claude Code or the operator, as opposed to found out by running it. */
export function written(recipe: Recipe) {
  const { services, env, install, setup, checks, secrets, caches, resources, preview, ci, missing, known, notes } = recipe
  // A recipe written before it had the part has nothing to install.
  return {
    services,
    env,
    install: install ?? [],
    setup,
    checks,
    secrets,
    caches,
    ...(resources ? { resources } : {}),
    ...(preview !== undefined ? { preview } : {}),
    ...(ci !== undefined ? { ci } : {}),
    missing,
    known,
    notes,
  }
}

/** What an environment variable can be called. */
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A field of the recipe as an error names it: the field, or a service's. */
const fieldOf = (field: string, service?: string) => ({ ja: service ? `${service} の ${field}` : field, en: service ? `${field} of ${service}` : field })

function stringMap(value: unknown, where: { ja: string; en: string }): Record<string, string> {
  if (value === undefined) return {}
  if (!isRecord(value)) throw new Problem({ ja: `${where.ja} は名前と値の組で書いてください。`, en: `Write ${where.en} as pairs of a name and a value.` })
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, String(entry)]))
}

/** Folders to keep between tasks. One that could reach outside its place, or name the whole clone, is refused. */
function paths(value: unknown, where: { ja: string; en: string }): string[] {
  return (Array.isArray(value) ? value : []).map(entry => {
    const path = String(entry).trim().replace(/\/+$/, '')
    if (!path || path === '.' || path.split('/').includes('..') || /[\s,:="'$]/.test(path))
      throw new Problem({ ja: `${where.ja} の「${entry}」は使えません。`, en: `"${entry}" in ${where.en} cannot be used.` })
    return path
  })
}

function resources(value: unknown): Partial<Resources> | undefined {
  if (!isRecord(value)) return undefined
  const amount = (entry: unknown, most: number) => (Number(entry) > 0 ? Math.min(Number(entry), most) : undefined)
  const found = { cpus: amount(value.cpus, 1024), memory: amount(value.memory, 4096) }
  return found.cpus || found.memory ? { ...(found.cpus ? { cpus: found.cpus } : {}), ...(found.memory ? { memory: found.memory } : {}) } : undefined
}

/**
 * The recipe's `preview` as written: how the application is started, `null` for a repository with nothing to show
 * in a browser, undefined where it says nothing.
 */
export function parsePreview(value: unknown): Preview | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === false) return null
  if (!isRecord(value)) throw new Problem({ ja: 'preview はオブジェクトか null で書いてください。', en: 'Write preview as an object, or as null.' })
  const command = String(value.command ?? '').trim()
  if (!command) throw new Problem({ ja: 'preview: アプリを起動する command が要ります。', en: 'preview: a command that starts the application is needed.' })
  const port = Number(value.port)
  if (!(Number.isInteger(port) && port > 0 && port < 65536)) throw new Problem({ ja: 'preview: port が正しくありません。', en: 'preview: port is not valid.' })
  const path = value.path === undefined || value.path === null ? '' : String(value.path).trim()
  // A path of this application, and nothing that could name another host.
  if (path && (!path.startsWith('/') || path.startsWith('//') || /[\s\\]/.test(path)))
    throw new Problem({
      ja: `preview: path の「${path}」は使えません（/ で始まるパス）。`,
      en: `preview: the path "${path}" cannot be used (a path that starts with /).`,
    })
  const env = stringMap(value.env, fieldOf('env', 'preview'))
  const timeout = value.timeout === undefined || value.timeout === null ? undefined : Math.min(Math.max(Number(value.timeout) || 0, 10), 3600)
  return {
    command,
    port,
    ...(path && path !== '/' ? { path } : {}),
    ...(Object.keys(env).length ? { env } : {}),
    ...(timeout ? { timeout } : {}),
  }
}

/**
 * The recipe's `ci` as written: which workflows are run and with what, `null` for a repository whose CI is not run
 * on the nodes, undefined where it says nothing.
 */
export function parseCi(value: unknown): Ci | null | undefined {
  if (value === undefined) return undefined
  if (value === null || value === false) return null
  if (!isRecord(value)) throw new Problem({ ja: 'ci はオブジェクトか null で書いてください。', en: 'Write ci as an object, or as null.' })
  const workflows = (Array.isArray(value.workflows) ? value.workflows : []).map(entry => String(entry).trim()).filter(Boolean)
  for (const file of workflows) {
    // A workflow of this repository, by its place in it: nothing that could name another file.
    if (!/^\.github\/workflows\/[\w.-]+\.ya?ml$/.test(file))
      throw new Problem({
        ja: `ci: workflows の「${file}」は使えません（.github/workflows/ の下の .yml か .yaml）。`,
        en: `ci: "${file}" in workflows cannot be used (a .yml or .yaml file under .github/workflows/).`,
      })
  }
  const runners = stringMap(value.runners, fieldOf('runners', 'ci'))
  for (const [label, image] of Object.entries(runners)) {
    if (!/^[\w.-]+$/.test(label) || !/^[\w][\w./:@-]*$/.test(image))
      throw new Problem({
        ja: `ci: runners の「${label}=${image}」は使えません（ラベルと、その代わりに使うイメージ）。`,
        en: `ci: "${label}=${image}" in runners cannot be used (a label, and the image to run it in).`,
      })
  }
  const vars = stringMap(value.vars, fieldOf('vars', 'ci'))
  for (const name of Object.keys(vars)) {
    if (!ENV_NAME.test(name)) throw new Problem({ ja: `ci: vars の名前「${name}」は使えません。`, en: `ci: the name "${name}" in vars cannot be used.` })
  }
  return { workflows, runners, vars }
}

/** How much of the memory measured on earlier runs is still believed after a run that held less. */
const FADE = 0.97

/**
 * What is measured (GiB) after a run that held less than that: the run's high, but no less than `FADE` of what it
 * was. One run that held far more than the others is so forgotten over the runs that follow, while what a task
 * asks for (one and a half times this) stays above every one of the last fourteen runs.
 */
export const faded = (measured: number, peak: number): number => Math.round(Math.max(peak, measured * FADE) * 10) / 10

/**
 * What a task of the repository asks its node for: what the recipe says, else
 * one and a half times what earlier tasks were seen to hold, else actor's
 * default.
 */
export function requested(recipe: Recipe | undefined): Resources {
  const measured = recipe?.measured ? Math.max(4, Math.ceil(recipe.measured.memory * 1.5)) : undefined
  return {
    cpus: recipe?.resources?.cpus ?? DEFAULT_RESOURCES.cpus,
    memory: recipe?.resources?.memory ?? measured ?? DEFAULT_RESOURCES.memory,
  }
}

/**
 * Read a recipe as written by Claude Code or the operator, for the repository
 * `github`. Throws what is wrong with it, in words either of them can act on.
 */
export function parseRecipe(input: unknown, github: string, factory: Factory, source: Recipe['source']): Recipe {
  if (!isRecord(input)) throw new Problem({ ja: '手順書は JSON のオブジェクトで書いてください。', en: 'Write the recipe as a JSON object.' })
  const known = Object.values(factory.repositories).map(repo => repo.github)
  const names = new Set<string>()
  const services = (Array.isArray(input.services) ? input.services : []).map((entry: unknown): Service => {
    if (!isRecord(entry)) throw new Problem({ ja: 'services の各項目はオブジェクトで書いてください。', en: 'Write each entry of services as an object.' })
    const name = String(entry.name ?? '')
    if (!/^[a-z][a-z0-9-]*$/.test(name))
      throw new Problem({
        ja: `サービスの名前「${name}」は使えません（英小文字、数字、- のみ）。`,
        en: `The service name "${name}" cannot be used (lower-case letters, digits and - only).`,
      })
    if (names.has(name)) throw new Problem({ ja: `サービスの名前「${name}」が重なっています。`, en: `The service name "${name}" is used twice.` })
    names.add(name)
    const repository = entry.repository ? String(entry.repository) : undefined
    const image = entry.image ? String(entry.image) : undefined
    if (Boolean(repository) === Boolean(image))
      throw new Problem({ ja: `${name}: repository か image のどちらか一方を書いてください。`, en: `${name}: write either repository or image, not both.` })
    if (repository && !known.includes(repository)) {
      throw new Problem({
        ja: `${name}: ${repository} は工場の定義にありません。使えるのは ${known.join('、')} です。足りないものは missing に書いてください。`,
        en: `${name}: ${repository} is not in the factory's definition. The ones there are ${known.join(', ')}. Write what is lacking under missing.`,
      })
    }
    if (repository === github)
      throw new Problem({ ja: `${name}: このリポジトリ自身は services に入れません。`, en: `${name}: this repository itself cannot be in services.` })
    const command = entry.command ? String(entry.command) : undefined
    if (repository && !command)
      throw new Problem({ ja: `${name}: リポジトリを起動する command が要ります。`, en: `${name}: a command that starts the repository is needed.` })
    const port = entry.port === undefined || entry.port === null ? undefined : Number(entry.port)
    if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536))
      throw new Problem({ ja: `${name}: port が正しくありません。`, en: `${name}: port is not valid.` })
    const timeout = entry.timeout === undefined ? undefined : Math.min(Math.max(Number(entry.timeout) || 0, 10), 3600)
    const caches = paths(entry.caches, fieldOf('caches', name))
    if (caches.length && !repository)
      throw new Problem({
        ja: `${name}: caches はリポジトリから起動するサービスにだけ書けます。`,
        en: `${name}: caches can only be written for a service started from a repository.`,
      })
    return { name, repository, image, command, port, env: stringMap(entry.env, fieldOf('env', name)), timeout, ...(caches.length ? { caches } : {}) }
  })
  const commands = (value: unknown) => (Array.isArray(value) ? value : []).map(String).filter(command => command.trim())
  const secrets = (Array.isArray(input.secrets) ? input.secrets : []).map((entry: unknown) => {
    const secret = isRecord(entry) ? entry : { name: entry }
    const name = String(secret.name ?? '')
    if (!ENV_NAME.test(name))
      throw new Problem({
        ja: `secrets の名前「${name}」は環境変数の名前として使えません。`,
        en: `The name "${name}" in secrets cannot be the name of an environment variable.`,
      })
    return { name, description: String(secret.description ?? ''), required: secret.required === true }
  })
  const preview = parsePreview(input.preview)
  const ci = parseCi(input.ci)
  return {
    services,
    env: stringMap(input.env, fieldOf('env')),
    install: commands(input.install),
    setup: commands(input.setup),
    checks: commands(input.checks),
    secrets,
    caches: paths(input.caches, fieldOf('caches')),
    ...(resources(input.resources) ? { resources: resources(input.resources) } : {}),
    ...(preview !== undefined ? { preview } : {}),
    ...(ci !== undefined ? { ci } : {}),
    missing: (Array.isArray(input.missing) ? input.missing : []).map(String).filter(Boolean),
    known: knownList(input.known),
    notes: typeof input.notes === 'string' ? input.notes : '',
    source,
    updatedAt: new Date().toISOString(),
  }
}
