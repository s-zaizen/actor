import Anthropic from '@anthropic-ai/sdk'
import { ResponseValidationError, UnauthorizedResponseError } from '@openrouter/sdk/models/errors'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { claudeToken, localModel, openrouterKey, openrouterModels } from '../core/credentials.ts'
import { run } from '../core/exec.ts'
import { Problem } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { AGAIN, listed, openRouter, prefixed } from '../core/openrouter.ts'
import { EFFORTS } from '../core/factory.ts'
import type { Effort } from '../core/factory.ts'
import { DATA } from '../core/paths.ts'
import type { ModelSource } from '../core/source.ts'

/**
 * The models as the server deals with them, by where each is asked (`core/source.ts`): Claude's, the operator's
 * own, and OpenRouter's. What the server does with a model is the same three things wherever it is asked: say
 * which models there are to choose, say why the place does not answer, and ask a model one question without
 * tools. A `Connection` is those three for one place; how each is done is that place's own.
 */

/** A model to choose, under actor's name for it, and where it is asked. */
export interface Model {
  id: string
  name: string
  place: ModelSource['kind']
  /** The efforts it takes, for the page to offer no other; `null` where that is not known. */
  efforts: Effort[] | null
}

/** What a question is asked with. */
export interface Asking {
  /** For a model that is asked with one. */
  effort?: string
  /** Handed a way to end the question, once it is under way. */
  onStart?: (end: () => void) => void
}

/** A question's answer: the form filled in, and what the answer cost, in USD, where the place says so. */
export interface Answered<T> {
  output: T
  cost?: number
}

/** What the server does with the models asked at one place. */
export interface Connection<Source extends ModelSource> {
  /** The models there are to choose from it; none while it is not set up. */
  models(): Promise<Model[]>
  /** Why it does not answer, asked of it now; null when it answers or is not set up. Left out where only a call shows it. */
  status?(): Promise<Localized | null>
  /** One question without tools: `text` goes in, the form `schema` describes comes out. */
  ask<T>(source: Source, text: string, schema: object, asking?: Asking): Promise<Answered<T>>
}

type From<Kind extends ModelSource['kind']> = Extract<ModelSource, { kind: Kind }>

/** How long a question may take. */
const PATIENCE = 15 * 60_000

/** What went wrong, short enough to be told. */
const cut = (text: string) => (text.length > 600 ? `${text.slice(0, 600)}…` : text)

let cached: { token: string; at: number; models: Model[] } | undefined

/** The efforts a Claude model takes, as Anthropic lists them: each level by itself, and none where it takes no effort at all. */
export function claudeEfforts(effort: ({ supported: boolean } & Partial<Record<Effort, { supported: boolean } | null>>) | null | undefined): Effort[] | null {
  if (!effort) return null
  return effort.supported ? EFFORTS.filter(level => effort[level]?.supported) : []
}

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
  for await (const model of client.models.list({ limit: 100 }))
    models.push({ id: model.id, name: model.display_name, place: 'claude', efforts: claudeEfforts(model.capabilities?.effort) })
  cached = { token, at: Date.now(), models }
  return models
}

/** Claude Code, once, without tools, on this machine. */
async function askClaude<T>(source: From<'claude'>, text: string, schema: object, { effort, onStart }: Asking = {}): Promise<Answered<T>> {
  const token = claudeToken()
  if (!token)
    throw new Problem({ ja: 'Claude が未接続です。工場の設定で接続してください。', en: 'Claude is not connected. Connect it in the factory settings.' })
  // A folder of its own as home and as the place it starts in: it has nothing to read there, and keeps its own files there.
  const home = join(DATA, 'improve')
  mkdirSync(home, { recursive: true })
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => /^(PATH|LANG|LC_ALL|TZ|NODE_EXTRA_CA_CERTS|(HTTPS?|NO|ALL)_PROXY)$/i.test(name)),
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const result = await run(
    'claude',
    [
      '-p',
      '--output-format',
      'json',
      '--json-schema',
      JSON.stringify(schema),
      '--tools',
      '',
      ...(source.model ? ['--model', source.model] : []),
      ...(effort ? ['--effort', effort] : []),
    ],
    {
      cwd: home,
      env: { ...env, HOME: home, CLAUDE_CODE_OAUTH_TOKEN: token },
      input: text,
      onSpawn: child => {
        timer = setTimeout(() => child.kill('SIGKILL'), PATIENCE)
        onStart?.(() => child.kill('SIGKILL'))
      },
    },
  ).catch(cause => {
    throw (cause as NodeJS.ErrnoException).code === 'ENOENT'
      ? new Problem({ ja: 'このサーバーに Claude Code（claude コマンド）がありません。', en: 'This server has no Claude Code (the claude command).' })
      : cause
  })
  clearTimeout(timer)
  let answer: { is_error?: boolean; result?: string; structured_output?: T; total_cost_usd?: number } | undefined
  try {
    answer = JSON.parse(result.stdout)
  } catch {
    // Said below, with what it printed instead.
  }
  if (!answer?.structured_output || answer.is_error) {
    const tail = cut((answer?.result ?? (result.stderr.trim() || result.stdout.trim())).trim())
    throw new Problem({
      ja: `Claude Code が答えを返しませんでした（終了コード ${result.code}）: ${tail}`,
      en: `Claude Code returned no answer (exit ${result.code}): ${tail}`,
    })
  }
  return { output: answer.structured_output, cost: answer.total_cost_usd }
}

/**
 * Claude's models, with the operator's Claude account. Whether the account answers is not asked: a call of
 * Claude Code is what shows it, and the settings page says when the last one went well.
 */
export const claude = { models: claudeModels, ask: askClaude } satisfies Connection<From<'claude'>>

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

/**
 * The operator's own model, asked once over its API: the only tool it has is the form, and it has to call it.
 * No agent is needed for a call without tools, so none is started.
 */
async function askOwn<T>(local: From<'own'>, text: string, schema: object, { onStart }: Asking = {}): Promise<Answered<T>> {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), PATIENCE)
  onStart?.(() => stop.abort())
  const failed = (why: string) =>
    new Problem({
      ja: `モデル（${local.model}）が答えを返しませんでした: ${cut(why)}`,
      en: `The model (${local.model}) returned no answer: ${cut(why)}`,
    })
  try {
    const response = await fetch(`${local.url}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': 'local' },
      body: JSON.stringify({
        model: local.model,
        max_tokens: 16_000,
        messages: [{ role: 'user', content: text }],
        tools: [{ name: 'answer', description: 'Hand in the answer in this form.', input_schema: schema }],
        tool_choice: { type: 'tool', name: 'answer' },
      }),
      signal: stop.signal,
    })
    const body = await response.text()
    if (!response.ok) throw failed(`HTTP ${response.status} ${body}`)
    const { content = [] } = JSON.parse(body) as { content?: { type?: string; input?: T }[] }
    const output = content.find(block => block.type === 'tool_use')?.input
    if (!output) throw failed(body)
    return { output }
  } catch (cause) {
    throw cause instanceof Problem ? cause : failed((cause as Error).message)
  } finally {
    clearTimeout(timer)
  }
}

/** The model the operator serves themselves, when one is set: the one model its API is asked for. What efforts it takes, it does not say. */
export const own = {
  async models(): Promise<Model[]> {
    const local = localModel()
    return local ? [{ id: local.model, name: local.model, place: 'own', efforts: null }] : []
  },
  async status(): Promise<Localized | null> {
    const local = localModel()
    return local ? answers(local) : null
  },
  ask: askOwn,
} satisfies Connection<From<'own'>>

/** The models of OpenRouter's that were chosen on the settings page, by actor's names for them. One OpenRouter does not answer for keeps its name, and no word on its efforts. */
async function routedModels(): Promise<Model[]> {
  if (!openrouterKey()) return []
  return Promise.all(
    openrouterModels().map(async name => ({
      id: prefixed(name),
      place: 'openrouter' as const,
      ...(await listed(name).then(
        model => ({ name: model.name, efforts: model.efforts }),
        () => ({ name, efforts: null }),
      )),
    })),
  )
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

/** One of OpenRouter's models, asked once through OpenRouter's SDK: as with the operator's own, the only tool it has is the form. */
async function askRouted<T>({ name, id, provider }: From<'openrouter'>, text: string, schema: object, { onStart }: Asking = {}): Promise<Answered<T>> {
  const failed = (why: string) =>
    new Problem({
      ja: `OpenRouter のモデル（${name}）が答えを返しませんでした: ${cut(why)}`,
      en: `OpenRouter's model (${name}) returned no answer: ${cut(why)}`,
    })
  if (!openrouterKey())
    throw new Problem({
      ja: 'OpenRouter の API キーがありません。工場の設定で保存してください。',
      en: 'There is no key for OpenRouter. Save one in the factory settings.',
    })
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), PATIENCE)
  onStart?.(() => stop.abort())
  try {
    const answer = await openRouter().chat.send(
      {
        chatRequest: {
          model: id,
          // The provider chosen for the model, and no other in its place.
          ...(provider ? { provider: { only: [provider], allowFallbacks: false } } : {}),
          maxTokens: 16_000,
          messages: [{ role: 'user', content: text }],
          tools: [
            { type: 'function', function: { name: 'answer', description: 'Hand in the answer in this form.', parameters: schema as Record<string, unknown> } },
          ],
          toolChoice: { type: 'function', function: { name: 'answer' } },
        },
      },
      { signal: stop.signal, ...AGAIN },
    )
    const handed = answer.choices[0]?.message.toolCalls?.[0]?.function.arguments
    if (!handed) throw failed(JSON.stringify(answer.choices[0]?.message ?? null))
    return { output: JSON.parse(handed) as T, cost: answer.usage?.cost ?? undefined }
  } catch (cause) {
    throw cause instanceof Problem ? cause : failed((cause as Error).message)
  } finally {
    clearTimeout(timer)
  }
}

/** OpenRouter, when a key is saved for it: the models chosen from the many it has. */
export const openrouter = {
  models: routedModels,
  async status(): Promise<Localized | null> {
    return openrouterKey() ? takesKey() : null
  },
  ask: askRouted,
} satisfies Connection<From<'openrouter'>>

/** The operator's own model and the ones of OpenRouter's first, and only those when no Claude account is connected. */
export async function listModels(): Promise<Model[]> {
  const others = [...(await own.models()), ...(await openrouter.models())]
  if (others.length && !claudeToken()) return others
  return [...others, ...(await claude.models())]
}

/** One question without tools, asked where the model is asked. */
export function ask<T>(source: ModelSource, text: string, schema: object, asking: Asking = {}): Promise<Answered<T>> {
  switch (source.kind) {
    case 'claude':
      return claude.ask<T>(source, text, schema, asking)
    case 'own':
      return own.ask<T>(source, text, schema, asking)
    case 'openrouter':
      return openrouter.ask<T>(source, text, schema, asking)
  }
}
