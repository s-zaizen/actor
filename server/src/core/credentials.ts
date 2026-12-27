import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DATA, save } from './paths.ts'

/**
 * What actor signs in with: the Claude token, the GitHub token, the git
 * identity, and each repository's own variables. The server reads them from
 * its settings and the environment; a node's worker uses the ones its job
 * brought.
 */

/** Credentials saved from the settings page. They win over the environment, which stays the fallback. */
export interface Secrets {
  claudeToken?: string
  githubToken?: string
  gitName?: string
  gitEmail?: string
  /** A model served on the operator's own machines: where its API is, the name it is asked for by, and the agent that runs a stage on it. */
  localUrl?: string
  localModel?: string
  localHarness?: string
  /** OpenRouter: the key, the models the pages offer from it, by OpenRouter's names for them (`author/model`, or `author/model@provider`) with a space between two, and the agent that runs a stage on one. */
  openrouterKey?: string
  openrouterModels?: string
  openrouterHarness?: string
}

/**
 * The coding agent that runs a stage on a model asked elsewhere than Claude: pi, or Claude Code pointed at that
 * place's Messages API. Claude Code is Anthropic's, installed from Anthropic in each environment and never part of
 * actor; it is asked there as it would ask Claude, with that place's address and key in place of the Claude account.
 */
export const HARNESSES = ['pi', 'claude-code', 'codex'] as const

export type Harness = (typeof HARNESSES)[number]

/** The agent chosen for the stages on the operator's own model, or on OpenRouter's; pi where none was. */
export function harnessOf(place: 'own' | 'openrouter'): Harness {
  const saved = place === 'own' ? readSecrets().localHarness : readSecrets().openrouterHarness
  return saved === 'claude-code' || (saved === 'codex' && place === 'openrouter') ? saved : 'pi'
}

const SECRETS = join(DATA, 'secrets.json')

export type Saved = Secrets & { env?: Record<string, Record<string, string>> }

/**
 * A repository's own environment variables and secrets, entered on the
 * settings page: API keys, client secrets, anything its `.env` would hold.
 * Every environment of the repository's tasks gets them.
 */
export function repositoryEnv(github: string): Record<string, string> {
  return (readSecrets() as Saved).env?.[github] ?? {}
}

/** Set one of a repository's variables; an empty value removes it. */
export function saveRepositoryEnv(github: string, name: string, value: string): void {
  const saved = readSecrets() as Saved
  const env = { ...saved.env?.[github] }
  if (value) env[name] = value
  else delete env[name]
  save(SECRETS, JSON.stringify({ ...saved, env: { ...saved.env, [github]: env } }, null, 2), 0o600)
}

/** The credentials a job brought with it. A node's worker uses these and nothing of its own. */
let carried: Secrets | undefined

export function useCredentials(secrets: Secrets): void {
  carried = secrets
}

/** The credentials in use, to hand to a node with a job. */
export function credentials(): Secrets {
  const identity = gitIdentity()
  const local = localModel()
  const key = openrouterKey()
  const saved = readSecrets()
  return {
    claudeToken: claudeToken(),
    githubToken: githubToken(),
    gitName: identity?.name,
    gitEmail: identity?.email,
    ...(local ? { localUrl: local.url, localModel: local.model, ...(saved.localHarness ? { localHarness: saved.localHarness } : {}) } : {}),
    ...(key ? { openrouterKey: key, ...(saved.openrouterHarness ? { openrouterHarness: saved.openrouterHarness } : {}) } : {}),
  }
}

export function readSecrets(): Secrets {
  if (carried) return carried
  try {
    return JSON.parse(readFileSync(SECRETS, 'utf8')) as Secrets
  } catch {
    return {}
  }
}

/** Merge a change into the saved credentials; an empty value removes the entry. */
export function saveSecrets(patch: Secrets): void {
  const next = { ...readSecrets() } as Record<string, string>
  for (const [key, value] of Object.entries(patch)) {
    if (value?.trim()) next[key] = value.trim()
    else delete next[key]
  }
  save(SECRETS, JSON.stringify(next, null, 2), 0o600)
}

/** Where a credential in use comes from. */
export type Source = 'saved' | 'env'

const fromEnv = (name: string) => process.env[name]?.trim() || undefined

/**
 * The token `claude setup-token` prints. It signs the Claude Code CLI inside a
 * devcontainer in with the operator's Claude account.
 */
export function claudeToken(): string | undefined {
  return readSecrets().claudeToken ?? fromEnv('CLAUDE_CODE_OAUTH_TOKEN')
}

/**
 * A secret as the page may show it, to tell which one is set: the prefix of its kind (`sk-ant-oat01-`, `github_pat_`,
 * `sk-or-v1-`) and, where enough is left hidden, its last four characters. Never more.
 */
export function masked(secret: string | undefined): string | null {
  if (!secret) return null
  const prefix = secret.match(/^(?:[a-z0-9]{1,8}[-_]){1,3}/i)?.[0] ?? ''
  return secret.length - prefix.length > 12 ? `${prefix}••••${secret.slice(-4)}` : `${prefix}••••`
}

export function claudeSource(): Source | undefined {
  return readSecrets().claudeToken ? 'saved' : fromEnv('CLAUDE_CODE_OAUTH_TOKEN') ? 'env' : undefined
}

/**
 * The model the operator serves themselves, when one is set: an API that speaks Anthropic's Messages (`/v1/messages`)
 * at `url`, and the name the model has there.
 */
export function localModel(): { url: string; model: string } | undefined {
  const { localUrl, localModel } = readSecrets()
  return localUrl && localModel ? { url: localUrl, model: localModel } : undefined
}

/** The operator's own model when `model` is its name: such a call is not Claude Code's to make. */
export function ownModel(model: string | undefined): { url: string; model: string } | undefined {
  const local = localModel()
  return local && model === local.model ? local : undefined
}

/** The key for OpenRouter, when one is saved: a stage on one of OpenRouter's models is asked with it. */
export function openrouterKey(): string | undefined {
  return readSecrets().openrouterKey
}

/** The models of OpenRouter's that the pages offer, by OpenRouter's names for them, each with the provider chosen for it where one was. */
export function openrouterModels(): string[] {
  return readSecrets().openrouterModels?.split(' ').filter(Boolean) ?? []
}

/**
 * The name actor's key for OpenRouter has in a task's environment. Not `OPENROUTER_API_KEY`: a project that asks
 * OpenRouter itself keeps a key of its own under that name.
 */
export const OPENROUTER_KEY = 'ACTOR_OPENROUTER_KEY'

/**
 * The key of Higgsfield's API as its console gives it (`KEY_ID:KEY_SECRET`), for the tool that has pictures made:
 * from the server's environment. A task is given it only while that tool is on. What `.env.example` has in its
 * place is no key.
 */
export function higgsfieldKey(): string | undefined {
  const key = fromEnv('ACTOR_HIGGSFIELD_KEY')?.replace(BESIDE, '').trim()
  return key && key.includes(':') && !key.startsWith('dummy') ? key : undefined
}

/**
 * What a terminal leaves beside a value typed or pasted at a prompt that does not show it: the sequence of a key
 * that was pressed there (Home, an arrow), and other control characters. They are part of no key, and a key
 * saved with them is refused by the service as a wrong one.
 */
// eslint-disable-next-line no-control-regex
const BESIDE = /\u001b\[[0-?]*[ -/]*[@-~]|[\u0000-\u001f\u007f]/g

/** A GitHub token for push and `gh`; without one, both use the host's own git and gh login. */
export function githubToken(): string | undefined {
  return readSecrets().githubToken ?? fromEnv('GH_TOKEN')
}

export function githubSource(): Source | undefined {
  return readSecrets().githubToken ? 'saved' : fromEnv('GH_TOKEN') ? 'env' : undefined
}

/** The author of actor's commits, when set; otherwise git's own configuration decides. */
export function gitIdentity(): { name: string; email: string; source: Source } | undefined {
  const saved = readSecrets()
  if (saved.gitName && saved.gitEmail) return { name: saved.gitName, email: saved.gitEmail, source: 'saved' }
  const name = fromEnv('ACTOR_GIT_NAME')
  const email = fromEnv('ACTOR_GIT_EMAIL')
  return name && email ? { name, email, source: 'env' } : undefined
}

/** The environment of a `gh` call: the token in use, if any, over the host's gh login. */
export function ghEnv(): NodeJS.ProcessEnv {
  const token = githubToken()
  return token ? { ...process.env, GH_TOKEN: token } : process.env
}

function dockerHost(): string | undefined {
  if (process.env.DOCKER_HOST) return process.env.DOCKER_HOST
  try {
    const host = execFileSync('docker', ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}'], {
      encoding: 'utf8',
    }).trim()
    return host || undefined
  } catch {
    return undefined
  }
}

/**
 * The environment of every devcontainer and docker call. HOME points into the
 * data folder: a devcontainer may mount `${HOME}/.claude`, and a task must
 * not get the operator's own Claude settings, hooks and memory. Moving HOME
 * hides the Docker context and the git identity, so both are passed on.
 */
export function containerEnv(): NodeJS.ProcessEnv {
  const home = join(DATA, 'home')
  const gitconfig = join(homedir(), '.gitconfig')
  const host = dockerHost()
  const token = claudeToken()
  const key = openrouterKey()
  return {
    ...process.env,
    HOME: home,
    // The devcontainer CLI resolves `${localEnv:CLAUDE_CODE_OAUTH_TOKEN}` from here, and the key for OpenRouter the same way.
    ...(token ? { CLAUDE_CODE_OAUTH_TOKEN: token } : {}),
    ...(key ? { [OPENROUTER_KEY]: key } : {}),
    ...(host ? { DOCKER_HOST: host } : {}),
    ...(existsSync(gitconfig) ? { GIT_CONFIG_GLOBAL: gitconfig } : {}),
  }
}
