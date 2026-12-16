import Anthropic from '@anthropic-ai/sdk'
import { claudeToken, localModel, openrouterKey, openrouterModels } from '../core/credentials.ts'
import { Problem } from '../core/i18n.ts'
import { listed, prefixed } from '../core/openrouter.ts'

/** A model to choose: one the connected Claude account can use, as Anthropic lists it, or one that pi runs. */
export interface Model {
  id: string
  name: string
}

/** The models of OpenRouter's that were chosen on the settings page, by actor's names for them. One OpenRouter does not answer for keeps its name. */
async function routedModels(): Promise<Model[]> {
  if (!openrouterKey()) return []
  return Promise.all(
    openrouterModels().map(async name => ({
      id: prefixed(name),
      name: await listed(name).then(
        model => model.name,
        () => name,
      ),
    })),
  )
}

/** The operator's own model and the ones of OpenRouter's first, and only those when no Claude account is connected. */
export async function listModels(): Promise<Model[]> {
  const local = localModel()
  const others = [...(local ? [{ id: local.model, name: local.model }] : []), ...(await routedModels())]
  if (others.length && !claudeToken()) return others
  return [...others, ...(await claudeModels())]
}

let cached: { token: string; at: number; models: Model[] } | undefined

/**
 * Claude's models, newest first. Asked of Anthropic with the same
 * token Claude Code runs on, and kept for ten minutes.
 */
async function claudeModels(): Promise<Model[]> {
  const token = claudeToken()
  if (!token) throw new Problem({ ja: 'Claude が未接続です。', en: 'Claude is not connected.' })
  if (cached && cached.token === token && Date.now() - cached.at < 600_000) return cached.models
  // The token is an OAuth token, not an API key: it goes in the Authorization header, with this beta.
  const client = new Anthropic({ authToken: token, apiKey: null, defaultHeaders: { 'anthropic-beta': 'oauth-2025-04-20' } })
  const models: Model[] = []
  for await (const model of client.models.list({ limit: 100 })) models.push({ id: model.id, name: model.display_name })
  cached = { token, at: Date.now(), models }
  return models
}
