import { OpenRouter } from '@openrouter/sdk'
import { NotFoundResponseError } from '@openrouter/sdk/models/errors'
import type { ModelReasoning } from '@openrouter/sdk/models'
import { openrouterKey } from './credentials.ts'
import { EFFORTS } from './factory.ts'
import type { Effort } from './factory.ts'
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

/**
 * How a question to OpenRouter is asked again when it cannot answer just now, because it has too many requests,
 * fails itself or is not reached: with growing pauses, and the pause OpenRouter names where it names one, for a
 * quarter of a minute. Left to itself the SDK goes on asking for an hour, and does not ask again after "too many".
 */
export const AGAIN = {
  retries: {
    strategy: 'backoff' as const,
    backoff: { initialInterval: 500, maxInterval: 5_000, exponent: 1.5, maxElapsedTime: 15_000 },
    retryConnectionErrors: true,
  },
  retryCodes: ['429', '5XX'],
}

/** How OpenRouter is asked what it lists: each try has ten seconds for its answer. */
const LISTING = { timeoutMs: 10_000, ...AGAIN }

/** A model as OpenRouter lists it, as far as actor reads it. */
export interface Listed {
  id: string
  /** The one provider that is to serve it, where one was chosen: what is said below is then said of that provider's endpoint. */
  provider?: string
  name: string
  /** Whether it calls tools: a stage is work with tools. */
  tools: boolean
  reasoning: boolean
  /** The efforts it takes, in actor's levels: none for a model that does not think, `null` where OpenRouter takes every one. */
  efforts: Effort[] | null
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

/**
 * The efforts a model takes, from what can be asked of it and what OpenRouter says of its thinking: none where it
 * cannot be asked to think, and every one where OpenRouter names none. OpenRouter's lowest two, `minimal` and
 * `none`, are not actor's.
 */
function effortsOf(parameters: string[], reasoning: ModelReasoning | undefined): Effort[] | null {
  if (!parameters.includes('reasoning')) return []
  const supported = reasoning?.supportedEfforts
  return supported ? EFFORTS.filter(level => supported.includes(level)) : null
}

/** How long what OpenRouter said is kept, and how long an older answer holds on when OpenRouter could not be asked again. */
const KEPT = 600_000
const HELD = 60_000

/**
 * What OpenRouter said, by the question. An answer is kept for ten minutes: the pages ask for the same models
 * again and again, and so do the calls of a task. Those who ask the same thing at the same time share one
 * question. When OpenRouter cannot be asked again, what it said before holds a minute longer; that it does not
 * have a thing is an answer of its own, and is not kept.
 */
const answers = new Map<string, { at: number; answer: Promise<unknown> }>()

function kept<T>(question: string, ask: () => Promise<T>): Promise<T> {
  const known = answers.get(question)
  if (known && Date.now() - known.at < KEPT) return known.answer as Promise<T>
  const answer = ask().catch((cause: unknown) => {
    if (known && !(cause instanceof NotFoundResponseError)) {
      answers.set(question, { at: Date.now() - KEPT + HELD, answer: known.answer })
      return known.answer as Promise<T>
    }
    answers.delete(question)
    throw cause
  })
  answers.set(question, { at: Date.now(), answer })
  return answer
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

const model = (id: string) => about(id, name => kept(`model ${id}`, () => openRouter().models.get(name, LISTING)))
const endpoints = (id: string) => about(id, name => kept(`endpoints ${id}`, () => openRouter().endpoints.list(name, LISTING)))

/** Look a model up by OpenRouter's name for it, with the provider chosen for it where the name has one. */
export async function listed(name: string): Promise<Listed> {
  const { id, provider } = parts(name)
  if (provider === undefined) {
    const { data } = await model(id)
    return {
      id: data.id,
      name: data.name,
      tools: data.supportedParameters.includes('tools'),
      reasoning: data.supportedParameters.includes('reasoning'),
      efforts: effortsOf(data.supportedParameters, data.reasoning),
      images: data.architecture.inputModalities.includes('image'),
      context: data.contextLength,
      output: data.topProvider.maxCompletionTokens ?? null,
      price: prices(data.pricing),
    }
  }
  // The limits, the prices and what can be asked for differ from one provider of a model to the next. The efforts are
  // the model's own, said of it alone.
  const [{ data }, { data: whole }] = await Promise.all([endpoints(id), model(id)])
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
    efforts: effortsOf(endpoint.supportedParameters, whole.reasoning),
    images: data.architecture.inputModalities.includes('image'),
    context: endpoint.contextLength,
    output: endpoint.maxCompletionTokens,
    price: prices(endpoint.pricing),
  }
}

/** What OpenRouter lists of a model a stage is run on, once there is a key to ask it with: without one, the stage cannot be. */
export async function listedForStage(name: string): Promise<Listed> {
  if (!openrouterKey()) {
    const model = prefixed(name)
    throw new Problem({
      ja: `${model} は OpenRouter のモデルです。工場の設定で OpenRouter の API キーを保存してください。`,
      en: `${model} is one of OpenRouter's models. Save a key for OpenRouter in the factory settings.`,
    })
  }
  return listed(name)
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
