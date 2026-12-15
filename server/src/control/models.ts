import Anthropic from '@anthropic-ai/sdk'
import { claudeToken, localModel } from '../core/credentials.ts'
import { Problem } from '../core/i18n.ts'

/** A model the connected Claude account can use, as Anthropic lists it. */
export interface Model {
  id: string
  name: string
}

let cached: { token: string; at: number; models: Model[] } | undefined

/** The operator's own model, first in the list, and all of it when no Claude account is connected. */
export async function listModels(): Promise<Model[]> {
  const local = localModel()
  const own = local ? [{ id: local.model, name: local.model }] : []
  if (own.length && !claudeToken()) return own
  return [...own, ...(await listed())]
}

/**
 * The models to choose from, newest first. Asked of Anthropic with the same
 * token Claude Code runs on, and kept for ten minutes.
 */
async function listed(): Promise<Model[]> {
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
