import { lastAgentSuccess } from './db.ts'
import { loadFactory } from './definition.ts'
import { openrouter, own } from './models.ts'
import {
  claudeSource,
  claudeToken,
  ghEnv,
  gitIdentity,
  githubSource,
  githubToken,
  harnessOf,
  localModel,
  masked,
  openrouterKey,
  openrouterModels,
} from '../core/credentials.ts'
import type { Harness } from '../core/credentials.ts'
import { run } from '../core/exec.ts'
import type { Localized } from '../core/i18n.ts'

/** `masked` is a token or key as the page may show it (`masked` in core/credentials.ts), never the whole of it. */
export interface Connections {
  claude: { connected: boolean; source: 'saved' | 'env' | null; masked: string | null; lastSuccess: string | null }
  github: {
    connected: boolean
    /** `gh` is the host's own gh login, used when no token is set. */
    source: 'saved' | 'env' | 'gh' | null
    masked: string | null
    login: string | null
    error: Localized | null
    repositories: { name: string; github: string; push: boolean; error: Localized | null }[]
  }
  git: { name: string | null; email: string | null; source: 'saved' | 'env' | 'gitconfig' | null }
  /** The operator's own model, when one is set; `error` is why its API did not answer with it. */
  /** The operator's own model, with the agent its stages run on. */
  local: { url: string; model: string; harness: Harness; error: Localized | null } | null
  /** OpenRouter, when a key is saved: the models chosen from it, and why OpenRouter did not take the key. */
  openrouter: { masked: string | null; models: string[]; harness: Harness; error: Localized | null } | null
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
    own.status(),
    openrouter.status(),
  ])
  const identity = gitIdentity()
  const source = claudeSource()
  return {
    claude: { connected: Boolean(source), source: source ?? null, masked: masked(claudeToken()), lastSuccess: lastAgentSuccess() ?? null },
    github: {
      connected: user.ok,
      source: user.ok ? (githubSource() ?? 'gh') : (githubSource() ?? null),
      masked: masked(githubToken()),
      login: user.ok ? user.text : null,
      error: user.ok ? null : user.text,
      repositories,
    },
    git: identity ? { name: identity.name, email: identity.email, source: identity.source } : { name, email, source: name && email ? 'gitconfig' : null },
    local: local ? { ...local, harness: harnessOf('own'), error: localError } : null,
    openrouter: routed ? { masked: masked(openrouterKey()), models: openrouterModels(), harness: harnessOf('openrouter'), error: keyError } : null,
  }
}

// The GitHub calls take a second or two, so an answer is kept for a minute.
let cached: { at: number; value: Promise<Connections> } | undefined

export function connections(fresh = false): Promise<Connections> {
  if (fresh || !cached || Date.now() - cached.at > 60_000) cached = { at: Date.now(), value: check() }
  return cached.value
}
