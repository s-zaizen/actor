/**
 * Stands in for OpenRouter's API (https://openrouter.ai/api/v1), as far as actor asks it: whose key a key is, what
 * a model is, which providers serve it, and one chat with a tool the model has to call. A test says what
 * OpenRouter has; the answers have the shapes the real ones have, since OpenRouter's SDK reads them and refuses
 * what it does not know.
 */

/** A model OpenRouter has. What is left out is a model that calls tools, thinks, reads text and names every price. */
export interface RouterModel {
  name: string
  tools?: boolean
  reasoning?: boolean
  /** The efforts it takes when it thinks, highest first, in OpenRouter's words; every effort when left out. */
  efforts?: string[]
  images?: boolean
  /** Tokens it reads, and tokens it answers with at most; `null` where OpenRouter does not say. */
  context?: number | null
  output?: number | null
  /** USD for one token, as OpenRouter writes its prices. */
  pricing?: Record<string, string>
  /** The providers that serve it, by OpenRouter's slugs for their endpoints, in the order OpenRouter lists them. */
  providers?: Record<string, RouterEndpoint>
}

/** A provider's endpoint for a model. What is left out is as the model has it. */
export interface RouterEndpoint {
  name: string
  tools?: boolean
  context?: number
  output?: number | null
  pricing?: Record<string, string>
  quantization?: string
}

/** What OpenRouter has in a test. */
export interface Router {
  /** The one key it takes. */
  key: string
  /** Its models, by its names for them. */
  models: Record<string, RouterModel>
  /** What a model hands in when it is asked with the one tool it has to call, and what OpenRouter says that cost. */
  answer?: { form: unknown; cost?: number }
}

/** One chat OpenRouter was asked for. */
export interface Asked {
  model: string
  text: string
  tool: string
  parameters: unknown
  /** What the request said of the providers to ask, when it said anything. */
  provider?: unknown
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const refused = (status: number, message: string) => json(status, { error: { message, code: status } })

const PRICING = { prompt: '0.000001', completion: '0.000005', input_cache_read: '0.0000001', input_cache_write: '0.00000125' }

const parameters = (has: { tools?: boolean; reasoning?: boolean }) => [
  'max_tokens',
  'temperature',
  'stop',
  ...(has.tools === false ? [] : ['tools', 'tool_choice']),
  ...(has.reasoning === false ? [] : ['reasoning', 'include_reasoning']),
]

const architecture = (has: RouterModel) => ({
  modality: has.images ? 'text+image->text' : 'text->text',
  input_modalities: has.images ? ['text', 'image'] : ['text'],
  output_modalities: ['text'],
  tokenizer: 'Other',
  instruct_type: null,
})

function model(id: string, has: RouterModel) {
  return {
    id,
    canonical_slug: id,
    hugging_face_id: null,
    name: has.name,
    created: 1_780_000_000,
    description: '',
    context_length: has.context === undefined ? 200_000 : has.context,
    architecture: architecture(has),
    pricing: has.pricing ?? PRICING,
    top_provider: { context_length: has.context ?? null, max_completion_tokens: has.output === undefined ? 32_000 : has.output, is_moderated: false },
    per_request_limits: null,
    supported_parameters: parameters(has),
    // A model that does not think has no word on efforts.
    ...(has.reasoning === false ? {} : { reasoning: { mandatory: false, supported_efforts: has.efforts ?? null } }),
    default_parameters: null,
    supported_voices: null,
    knowledge_cutoff: null,
    expiration_date: null,
    links: { details: `/api/v1/models/${id}/endpoints` },
    endpoints: ['/api/v1/chat/completions'],
  }
}

/** A model's endpoints, one for each provider that serves it. */
function endpoints(id: string, has: RouterModel) {
  return {
    id,
    name: has.name,
    created: 1_780_000_000,
    description: '',
    architecture: architecture(has),
    endpoints: Object.entries(has.providers ?? {}).map(([tag, at]) => ({
      name: `${at.name} | ${id}`,
      model_id: id,
      model_name: has.name,
      context_length: at.context ?? has.context ?? 200_000,
      pricing: at.pricing ?? has.pricing ?? PRICING,
      provider_name: at.name,
      tag,
      service_tier: null,
      quantization: at.quantization ?? 'unknown',
      max_completion_tokens: at.output === undefined ? 32_000 : at.output,
      max_prompt_tokens: null,
      supported_parameters: parameters({ tools: at.tools ?? has.tools, reasoning: has.reasoning }),
      supports_tool_choice: { none: true, auto: true, required: true, function: true },
      status: 0,
      uptime_last_30m: 100,
      uptime_last_5m: 100,
      uptime_last_1d: 100,
      supports_implicit_caching: false,
      native_tools: {},
      supports_voice_cloning: false,
      supports_multiple_audio_references: false,
      supports_image_reference: false,
      supports_diarization: false,
      latency_last_30m: null,
      throughput_last_30m: null,
    })),
  }
}

const KEY = {
  label: 'sk-or-v1-sta...din',
  limit: null,
  limit_remaining: null,
  limit_reset: null,
  usage: 0,
  usage_daily: 0,
  usage_weekly: 0,
  usage_monthly: 0,
  byok_usage: 0,
  byok_usage_daily: 0,
  byok_usage_weekly: 0,
  byok_usage_monthly: 0,
  include_byok_in_limit: false,
  is_free_tier: false,
  is_management_key: false,
  is_provisioning_key: false,
  rate_limit: { requests: -1, interval: '10s', note: 'This field is deprecated and safe to ignore.' },
  free_model_daily_requests: { limit: 1000, remaining: 1000, used: 0 },
  allowed_data_regions: ['global'],
  budgets: [],
  effective_budget: null,
  creator_user_id: 'user_standin',
  organization_id: null,
  workspace_id: null,
  expires_at: null,
}

/** OpenRouter's answer to a request, or nothing for a request that is not to its API. `asked` is told of each chat. */
export async function answer(request: Request, router: Router, asked?: (chat: Asked) => void): Promise<Response | undefined> {
  const url = new URL(request.url)
  if (url.origin !== 'https://openrouter.ai' || !url.pathname.startsWith('/api/v1/')) return undefined
  const path = url.pathname.slice('/api/v1'.length)
  const known = request.headers.get('authorization') === `Bearer ${router.key}`
  if (request.method === 'GET' && path.startsWith('/model/')) {
    const id = decodeURIComponent(path.slice('/model/'.length))
    return router.models[id] ? json(200, { data: model(id, router.models[id]) }) : refused(404, `Model not found: ${id}`)
  }
  if (request.method === 'GET' && path.startsWith('/models/') && path.endsWith('/endpoints')) {
    const id = decodeURIComponent(path.slice('/models/'.length, -'/endpoints'.length))
    return router.models[id] ? json(200, { data: endpoints(id, router.models[id]) }) : refused(404, 'Not Found')
  }
  if (!known) return refused(401, 'User not found.')
  if (request.method === 'GET' && path === '/key') return json(200, { data: KEY })
  if (request.method === 'POST' && path === '/chat/completions') {
    const sent = (await request.json()) as {
      model: string
      messages: { content: string }[]
      tools?: { function: { name: string; parameters: unknown } }[]
      tool_choice?: { function?: { name?: string } }
      provider?: unknown
    }
    const tool = sent.tool_choice?.function?.name ?? ''
    asked?.({
      model: sent.model,
      text: sent.messages.map(message => message.content).join('\n'),
      tool,
      parameters: sent.tools?.[0]?.function.parameters,
      ...(sent.provider ? { provider: sent.provider } : {}),
    })
    if (!router.models[sent.model]) return refused(404, `No endpoints found for ${sent.model}.`)
    const calls = router.answer
      ? [{ id: 'call_standin', type: 'function', function: { name: tool, arguments: JSON.stringify(router.answer.form) } }]
      : undefined
    return json(200, {
      id: 'gen-standin',
      object: 'chat.completion',
      created: 1_780_000_000,
      model: sent.model,
      system_fingerprint: null,
      choices: [
        {
          index: 0,
          finish_reason: calls ? 'tool_calls' : 'stop',
          message: { role: 'assistant', content: calls ? null : 'No.', ...(calls ? { tool_calls: calls } : {}) },
        },
      ],
      usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280, cost: router.answer?.cost ?? 0, is_byok: false },
    })
  }
  return refused(404, 'Not Found')
}
