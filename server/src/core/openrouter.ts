import { OpenRouter } from '@openrouter/sdk'
import { NotFoundResponseError } from '@openrouter/sdk/models/errors'
import { openrouterKey } from './credentials.ts'
import { Problem } from './i18n.ts'

/**
 * OpenRouter (https://openrouter.ai): one key for the models of many providers, asked through its own SDK. A model
 * of actor's whose name begins with `openrouter/` is one of them, and what follows is OpenRouter's name for it.
 * After an `@` the name may say which provider is to serve the model (`author/model@provider`), by OpenRouter's
 * slug for that provider's endpoint; without one OpenRouter chooses among the providers that have the model.
 */

const PREFIX = 'openrouter/'

/** OpenRouter's name for a model of actor's, with the provider chosen for it, when the model is one of OpenRouter's. */
export const routed = (model: string | undefined): string | undefined => (model?.startsWith(PREFIX) ? model.slice(PREFIX.length) : undefined)

/** actor's name for a model of OpenRouter's. */
export const prefixed = (name: string) => `${PREFIX}${name}`

/** The two parts of such a name: OpenRouter's name for the model, and its slug for the provider where one was chosen. */
export function parts(name: string): { id: string; provider?: string } {
  const at = name.indexOf('@')
  return at < 0 ? { id: name } : { id: name.slice(0, at), provider: name.slice(at + 1) }
}

/** The SDK's client, with the saved key. What OpenRouter lists can be read without one. */
export const openRouter = () => new OpenRouter({ apiKey: openrouterKey() })

/** A model as OpenRouter lists it, as far as actor reads it. */
export interface Listed {
  id: string
  /** The one provider that is to serve it, where one was chosen: what is said below is then said of that provider's endpoint. */
  provider?: string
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

/** A provider that serves a model, as OpenRouter lists its endpoint. */
export interface Provider {
  /** OpenRouter's slug for the endpoint: what a request names to be served there and nowhere else. */
  slug: string
  name: string
  /** How far the weights were rounded there, where the provider says. */
  quantization: string | null
  tools: boolean
  /** What a million tokens read and a million tokens answered cost there, in USD. */
  input: number
  output: number
}

/** OpenRouter's price for one token, as the price of a million. A router's `-1` ("it depends") is no price. */
function perMillion(price: string | undefined): number | undefined {
  const value = Number(price)
  return price !== undefined && Number.isFinite(value) && value >= 0 ? Math.round(value * 1e12) / 1e6 : undefined
}

function prices(pricing: { prompt: string; completion: string; inputCacheRead?: string; inputCacheWrite?: string }): Listed['price'] {
  const input = perMillion(pricing.prompt) ?? 0
  return {
    input,
    output: perMillion(pricing.completion) ?? 0,
    // Without a price of its own, a token of the cache costs what any token read costs.
    cacheRead: perMillion(pricing.inputCacheRead) ?? input,
    cacheWrite: perMillion(pricing.inputCacheWrite) ?? input,
  }
}

/** Ask OpenRouter about a model by its name there: an author and a slug with a slash between. */
async function about<T>(id: string, ask: (model: { author: string; slug: string }) => Promise<T>): Promise<T> {
  const missing = new Problem({ ja: `OpenRouter に ${id} というモデルはありません。`, en: `OpenRouter has no model named ${id}.` })
  const slash = id.indexOf('/')
  if (slash < 1 || slash === id.length - 1) throw missing
  try {
    return await ask({ author: id.slice(0, slash), slug: id.slice(slash + 1) })
  } catch (cause) {
    if (cause instanceof NotFoundResponseError) throw missing
    const why = (cause as Error).message
    throw new Problem({ ja: `OpenRouter から ${id} のことを聞けませんでした: ${why}`, en: `OpenRouter did not say what ${id} is: ${why}` })
  }
}

const endpoints = (id: string) => about(id, model => openRouter().endpoints.list(model, { timeoutMs: 15_000 }))

/** What was looked up, kept for ten minutes: the pages ask for the same models again and again, and so do the calls of a task. */
const kept = new Map<string, { at: number; model: Listed }>()

/** Look a model up by OpenRouter's name for it, with the provider chosen for it where the name has one. */
export async function listed(name: string): Promise<Listed> {
  const known = kept.get(name)
  if (known && Date.now() - known.at < 600_000) return known.model
  const model = await asked(name)
  kept.set(name, { at: Date.now(), model })
  return model
}

async function asked(name: string): Promise<Listed> {
  const { id, provider } = parts(name)
  if (provider === undefined) {
    const { data } = await about(id, model => openRouter().models.get(model, { timeoutMs: 15_000 }))
    return {
      id: data.id,
      name: data.name,
      tools: data.supportedParameters.includes('tools'),
      reasoning: data.supportedParameters.includes('reasoning'),
      images: data.architecture.inputModalities.includes('image'),
      context: data.contextLength,
      output: data.topProvider.maxCompletionTokens ?? null,
      price: prices(data.pricing),
    }
  }
  // The limits, the prices and what can be asked for differ from one provider of a model to the next.
  const { data } = await endpoints(id)
  const endpoint = data.endpoints.find(candidate => candidate.tag === provider)
  if (!endpoint)
    throw new Problem({
      ja: `OpenRouter で ${id} を出しているプロバイダーに、${provider} はありません。`,
      en: `OpenRouter has no provider named ${provider} for ${id}.`,
    })
  return {
    id: data.id,
    provider,
    name: `${data.name} (${provider})`,
    tools: endpoint.supportedParameters.includes('tools'),
    reasoning: endpoint.supportedParameters.includes('reasoning'),
    images: data.architecture.inputModalities.includes('image'),
    context: endpoint.contextLength,
    output: endpoint.maxCompletionTokens,
    price: prices(endpoint.pricing),
  }
}

/** The providers that serve a model, in the order OpenRouter lists them. */
export async function providers(id: string): Promise<Provider[]> {
  const { data } = await endpoints(id)
  return data.endpoints.map(endpoint => {
    const { input, output } = prices(endpoint.pricing)
    return {
      slug: endpoint.tag,
      name: endpoint.providerName,
      quantization: endpoint.quantization && endpoint.quantization !== 'unknown' ? endpoint.quantization : null,
      tools: endpoint.supportedParameters.includes('tools'),
      input,
      output,
    }
  })
}
