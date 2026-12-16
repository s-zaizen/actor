import { lastAgentSuccess } from './db.ts'
import { loadFactory } from './definition.ts'
import { ResponseValidationError, UnauthorizedResponseError } from '@openrouter/sdk/models/errors'
import { claudeSource, ghEnv, gitIdentity, githubSource, localModel, openrouterKey, openrouterModels } from '../core/credentials.ts'
import { run } from '../core/exec.ts'
import type { Localized } from '../core/i18n.ts'
import { openRouter } from '../core/openrouter.ts'

export interface Connections {
  claude: { connected: boolean; source: 'saved' | 'env' | null; lastSuccess: string | null }
  github: {
    connected: boolean
    /** `gh` is the host's own gh login, used when no token is set. */
    source: 'saved' | 'env' | 'gh' | null
    login: string | null
    error: Localized | null
    repositories: { name: string; github: string; push: boolean; error: Localized | null }[]
  }
  git: { name: string | null; email: string | null; source: 'saved' | 'env' | 'gitconfig' | null }
  /** The operator's own model, when one is set; `error` is why its API did not answer with it. */
  local: { url: string; model: string; error: Localized | null } | null
  /** OpenRouter, when a key is saved: the models chosen from it, and why OpenRouter did not take the key. */
  openrouter: { models: string[]; error: Localized | null } | null
}

const lastLine = (text: string) => text.trim().split('\n').pop() ?? ''

/** `gh api`, as whoever actor would push as. A missing gh is an answer, not a crash. */
async function gh(path: string, jq: string): Promise<{ ok: true; text: string } | { ok: false; text: Localized }> {
  try {
    const result = await run('gh', ['api', path, '--jq', jq], { env: ghEnv() })
    return result.code === 0 ? { ok: true, text: result.stdout.trim() } : { ok: false, text: lastLine(result.stderr) }
  } catch {
    return { ok: false, text: { ja: 'gh が見つかりません', en: 'gh was not found' } }
  }
}

async function gitConfig(key: string): Promise<string | null> {
  try {
    const result = await run('git', ['config', '--global', key])
    return result.code === 0 ? result.stdout.trim() || null : null
  } catch {
    return null
  }
}

/** Ask the operator's own model's API for its models: the one that is set has to be among them. */
async function answers(local: { url: string; model: string }): Promise<Localized | null> {
  try {
    const response = await fetch(`${local.url}/v1/models`, { signal: AbortSignal.timeout(3000) })
    if (!response.ok) return `HTTP ${response.status}`
    const { data = [] } = (await response.json()) as { data?: { id?: string }[] }
    if (data.some(model => model.id === local.model)) return null
    const served = data.map(model => model.id).join(', ')
    return { ja: `この API にあるモデルは ${served} です`, en: `The models this API has are: ${served}` }
  } catch {
    return { ja: '応答がありません', en: 'No answer' }
  }
}

/** Ask OpenRouter whose key the saved one is: an answer means it takes the key. */
async function takesKey(): Promise<Localized | null> {
  try {
    // Asked once: the page waits for this, and has its own way of asking again.
    await openRouter().apiKeys.getCurrentKeyMetadata(undefined, { timeoutMs: 5000, retries: { strategy: 'none' } })
    return null
  } catch (cause) {
    // An answer in a shape this release of the SDK does not know is still an answer to the key.
    if (cause instanceof ResponseValidationError) return null
    if (cause instanceof UnauthorizedResponseError) return { ja: 'OpenRouter がこの API キーを受け付けません', en: 'OpenRouter does not take this key' }
    return { ja: `OpenRouter に確かめられませんでした: ${(cause as Error).message}`, en: `OpenRouter could not be asked: ${(cause as Error).message}` }
  }
}

async function check(): Promise<Connections> {
  const factory = loadFactory()
  const local = localModel()
  const routed = Boolean(openrouterKey())
  const [user, repositories, name, email, localError, keyError] = await Promise.all([
    gh('user', '.login'),
    Promise.all(
      Object.entries(factory.repositories).map(async ([repoName, repo]) => {
        const access = await gh(`repos/${repo.github}`, '.permissions.push')
        return {
          name: repoName,
          github: repo.github,
          push: access.ok && access.text === 'true',
          error: access.ok ? null : access.text,
        }
      }),
    ),
    gitConfig('user.name'),
    gitConfig('user.email'),
    local ? answers(local) : null,
    routed ? takesKey() : null,
  ])
  const identity = gitIdentity()
  const source = claudeSource()
  return {
    claude: { connected: Boolean(source), source: source ?? null, lastSuccess: lastAgentSuccess() ?? null },
    github: {
      connected: user.ok,
      source: user.ok ? (githubSource() ?? 'gh') : (githubSource() ?? null),
      login: user.ok ? user.text : null,
      error: user.ok ? null : user.text,
      repositories,
    },
    git: identity ? { name: identity.name, email: identity.email, source: identity.source } : { name, email, source: name && email ? 'gitconfig' : null },
    local: local ? { ...local, error: localError } : null,
    openrouter: routed ? { models: openrouterModels(), error: keyError } : null,
  }
}

// The GitHub calls take a second or two, so an answer is kept for a minute.
let cached: { at: number; value: Promise<Connections> } | undefined

export function connections(fresh = false): Promise<Connections> {
  if (fresh || !cached || Date.now() - cached.at > 60_000) cached = { at: Date.now(), value: check() }
  return cached.value
}
