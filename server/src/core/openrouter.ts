import { OpenRouter } from '@openrouter/sdk'
import { NotFoundResponseError } from '@openrouter/sdk/models/errors'
import { openrouterKey } from './credentials.ts'
import { Problem } from './i18n.ts'

/**
 * OpenRouter (https://openrouter.ai): one key for the models of many providers, asked through its own SDK. A model
 * of actor's whose name begins with `openrouter/` is one of them, and what follows is OpenRouter's name for it.
 */

const PREFIX = 'openrouter/'

/** OpenRouter's name for a model of actor's, when the model is one of OpenRouter's. */
export const routed = (model: string | undefined): string | undefined => (model?.startsWith(PREFIX) ? model.slice(PREFIX.length) : undefined)

/** actor's name for a model of OpenRouter's. */
export const prefixed = (id: string) => `${PREFIX}${id}`

/** The SDK's client, with the saved key. What OpenRouter lists can be read without one. */
export const openRouter = () => new OpenRouter({ apiKey: openrouterKey() })

/** A model as OpenRouter lists it, as far as actor reads it. */
export interface Listed {
  id: string
  name: string
  /** Whether it calls tools: a stage is work with tools. */
  tools: boolean
  reasoning: boolean
  images: boolean
  /** How many tokens it reads, and how many it answers with at most; `null` where OpenRouter does not say. */
  context: number | null
  output: number | null
  /** What a million tokens cost, in USD. */
  price: { input: number; output: number; cacheRead: number; cacheWrite: number }
}

/** OpenRouter's price for one token, as the price of a million. A router's `-1` ("it depends") is no price. */
function perMillion(price: string | undefined): number | undefined {
  const value = Number(price)
  return price !== undefined && Number.isFinite(value) && value >= 0 ? Math.round(value * 1e12) / 1e6 : undefined
}

/** What was looked up, kept for ten minutes: the pages ask for the same models again and again, and so do the calls of a task. */
const kept = new Map<string, { at: number; model: Listed }>()

/** Look a model up by OpenRouter's name for it. */
export async function listed(id: string): Promise<Listed> {
  const known = kept.get(id)
  if (known && Date.now() - known.at < 600_000) return known.model
  const model = await asked(id)
  kept.set(id, { at: Date.now(), model })
  return model
}

async function asked(id: string): Promise<Listed> {
  const missing = new Problem({ ja: `OpenRouter に ${id} というモデルはありません。`, en: `OpenRouter has no model named ${id}.` })
  const slash = id.indexOf('/')
  if (slash < 1 || slash === id.length - 1) throw missing
  try {
    const { data } = await openRouter().models.get({ author: id.slice(0, slash), slug: id.slice(slash + 1) }, { timeoutMs: 15_000 })
    const input = perMillion(data.pricing.prompt) ?? 0
    return {
      id: data.id,
      name: data.name,
      tools: data.supportedParameters.includes('tools'),
      reasoning: data.supportedParameters.includes('reasoning'),
      images: data.architecture.inputModalities.includes('image'),
      context: data.contextLength,
      output: data.topProvider.maxCompletionTokens ?? null,
      price: {
        input,
        output: perMillion(data.pricing.completion) ?? 0,
        // Without a price of its own, a token of the cache costs what any token read costs.
        cacheRead: perMillion(data.pricing.inputCacheRead) ?? input,
        cacheWrite: perMillion(data.pricing.inputCacheWrite) ?? input,
      },
    }
  } catch (cause) {
    if (cause instanceof NotFoundResponseError) throw missing
    const why = (cause as Error).message
    throw new Problem({ ja: `OpenRouter から ${id} のことを聞けませんでした: ${why}`, en: `OpenRouter did not say what ${id} is: ${why}` })
  }
}
