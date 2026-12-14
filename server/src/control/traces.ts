import { createHash } from 'node:crypto'
import { record } from './journal.ts'
import type { StageRun } from './runs.ts'
import { inLanguage } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import type { Task, TaskEvent } from '../core/task.ts'

/**
 * A task's stages as traces, for a viewer that takes OpenTelemetry (Phoenix, Langfuse): what Claude Code
 * thought, called and spent in a stage, turn by turn. The record actor keeps has all of it already; this
 * gives it the shape those viewers read (OpenInference attributes on OTLP spans) and sends it.
 *
 * One run of a stage is one trace; the task is the session the traces belong to. Under the stage's span,
 * each answer of the model is a span, each tool call is a span, and what a subagent did hangs under the
 * tool call that started it.
 *
 * Off unless `ACTOR_OTLP_ENDPOINT` names where traces go (an OTLP/HTTP URL ending in /v1/traces).
 */
const ENDPOINT = process.env.ACTOR_OTLP_ENDPOINT?.trim()

export const tracing = Boolean(ENDPOINT)

/** No attribute carries more text than this; a viewer is for reading a run, the record has the whole. */
const LIMIT = 32_000

type Value = string | number | boolean
type Attributes = [string, Value][]

interface Span {
  id: string
  parent?: string
  name: string
  start: number
  end: number
  attributes: Attributes
  error?: string
}

// ---- protobuf, as much of it as an OTLP trace needs

const varint = (value: number | bigint): Buffer => {
  let rest = BigInt(value)
  const bytes: number[] = []
  do {
    const byte = Number(rest & 0x7fn)
    rest >>= 7n
    bytes.push(rest ? byte | 0x80 : byte)
  } while (rest)
  return Buffer.from(bytes)
}

const field = (number: number, wire: number) => varint((number << 3) | wire)
const bytes = (number: number, value: Buffer) => Buffer.concat([field(number, 2), varint(value.length), value])
const text = (number: number, value: string) => bytes(number, Buffer.from(value, 'utf8'))
const fixed64 = (number: number, value: bigint) => {
  const buffer = Buffer.alloc(8)
  buffer.writeBigUInt64LE(value)
  return Buffer.concat([field(number, 1), buffer])
}

function anyValue(value: Value): Buffer {
  if (typeof value === 'string') return text(1, value)
  if (typeof value === 'boolean') return Buffer.concat([field(2, 0), varint(value ? 1 : 0)])
  if (Number.isInteger(value)) return Buffer.concat([field(3, 0), varint(BigInt.asUintN(64, BigInt(value)))])
  const buffer = Buffer.alloc(8)
  buffer.writeDoubleLE(value)
  return Buffer.concat([field(4, 1), buffer])
}

const keyValue = ([key, value]: [string, Value]) => Buffer.concat([text(1, key), bytes(2, anyValue(value))])

const nanos = (ms: number) => BigInt(Math.round(ms)) * 1_000_000n

function encode(traceId: string, spans: Span[]): Buffer {
  const span = (entry: Span) =>
    Buffer.concat([
      bytes(1, Buffer.from(traceId, 'hex')),
      bytes(2, Buffer.from(entry.id, 'hex')),
      ...(entry.parent ? [bytes(4, Buffer.from(entry.parent, 'hex'))] : []),
      text(5, entry.name),
      // SPAN_KIND_INTERNAL
      Buffer.concat([field(6, 0), varint(1)]),
      fixed64(7, nanos(entry.start)),
      fixed64(8, nanos(Math.max(entry.end, entry.start))),
      ...entry.attributes.map(attribute => bytes(9, keyValue(attribute))),
      // STATUS_CODE_ERROR with its message, or STATUS_CODE_OK
      bytes(
        15,
        entry.error === undefined ? Buffer.concat([field(3, 0), varint(1)]) : Buffer.concat([text(2, entry.error.slice(0, 2000)), field(3, 0), varint(2)]),
      ),
    ])
  const resource = Buffer.concat(
    [['service.name', 'actor'] as [string, Value], ['openinference.project.name', 'actor'] as [string, Value]].map(attribute => bytes(1, keyValue(attribute))),
  )
  const scopeSpans = Buffer.concat([bytes(1, text(1, 'actor')), ...spans.map(entry => bytes(2, span(entry)))])
  return bytes(1, Buffer.concat([bytes(1, resource), bytes(2, scopeSpans)]))
}

// ---- from actor's record to spans

const hex = (seed: string, length: number) => createHash('sha256').update(seed).digest('hex').slice(0, length)

const cut = (value: string) => (value.length > LIMIT ? `${value.slice(0, LIMIT)}\n… (${value.length - LIMIT} more characters in actor's record)` : value)

const said = (value: unknown): string => (typeof value === 'string' ? value : value === undefined || value === null ? '' : JSON.stringify(value))

type Block = {
  type?: string
  text?: string
  thinking?: string
  id?: string
  name?: string
  input?: unknown
  tool_use_id?: string
  content?: unknown
  is_error?: boolean
}

type Data = {
  type?: string
  level?: string
  text?: Localized
  timestamp?: string
  parent_tool_use_id?: string | null
  message?: { id?: string; model?: string; content?: Block[] | string; usage?: Record<string, unknown> }
  is_error?: boolean
  result?: string
  total_cost_usd?: number
  num_turns?: number
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
}

const textOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : Array.isArray(content)
      ? content.map(part => (typeof part === 'string' ? part : ((part as Block).text ?? JSON.stringify(part)))).join('\n')
      : said(content)

function spansOf(task: Task, run: StageRun): { traceId: string; spans: Span[] } {
  const traceId = hex(`${task.id}:${run.seq}`, 32)
  const id = (key: string) => hex(`${traceId}:${key}`, 16)
  const rootId = id('root')
  const time = (event: TaskEvent) => Date.parse((event.data as Data).timestamp ?? event.at)
  const began = run.events.length ? Math.min(time(run.events[0]), Date.parse(run.events[0].at)) : Date.now()
  /** Where the last thing ended, per scope: the stage itself, or a subagent by the tool call that started it. */
  const last = new Map<string, number>()
  /** What came back since the model last spoke in a scope: what its next answer is an answer to. */
  const heard = new Map<string, string[]>()
  const answers = new Map<
    string,
    {
      scope: string
      start: number
      end: number
      model?: string
      usage?: Record<string, unknown>
      thinking: string[]
      text: string[]
      calls: Block[]
      input: string
    }
  >()
  const tools = new Map<string, { scope: string; name: string; input: unknown; start: number; end?: number; output?: string; failed?: boolean }>()
  let outcome: Data | undefined
  let report = ''
  let failure: string | undefined
  let end = began

  for (const event of run.events) {
    const data = event.data as Data
    const at = time(event)
    end = Math.max(end, at)
    const scope = data.parent_tool_use_id ?? ''
    if (data.type === 'actor') {
      if (data.level === 'error' && data.text) failure = inLanguage(data.text, 'en')
      if (data.level === 'report') report = JSON.stringify((event.data as { sections?: unknown }).sections ?? [], null, 1)
      continue
    }
    if (data.type === 'result') {
      outcome = data
      continue
    }
    const content = Array.isArray(data.message?.content) ? data.message.content : []
    if (data.type === 'assistant' && data.message?.id) {
      const key = `${scope}/${data.message.id}`
      let answer = answers.get(key)
      if (!answer) {
        answer = {
          scope,
          start: last.get(scope) ?? began,
          end: at,
          model: data.message.model,
          thinking: [],
          text: [],
          calls: [],
          input: (heard.get(scope) ?? []).join('\n\n'),
        }
        heard.delete(scope)
        answers.set(key, answer)
      }
      answer.end = at
      answer.usage = data.message.usage ?? answer.usage
      for (const block of content) {
        if (block.type === 'thinking' && block.thinking) answer.thinking.push(block.thinking)
        if (block.type === 'text' && block.text) answer.text.push(block.text)
        if (block.type === 'tool_use' && block.id) {
          answer.calls.push(block)
          tools.set(block.id, { scope, name: block.name ?? 'tool', input: block.input, start: at })
        }
      }
      last.set(scope, at)
    }
    if (data.type === 'user') {
      for (const block of content) {
        if (block.type !== 'tool_result' || !block.tool_use_id) continue
        const tool = tools.get(block.tool_use_id)
        const output = textOf(block.content)
        if (tool) Object.assign(tool, { end: at, output, failed: block.is_error === true })
        heard.set(scope, [...(heard.get(scope) ?? []), `[${tool?.name ?? 'tool'}] ${output}`])
      }
      last.set(scope, at)
    }
  }

  const parentOf = (scope: string) => (scope && tools.has(scope) ? id(`tool:${scope}`) : rootId)
  const title = inLanguage(run.title, 'en')
  const usage = outcome?.usage
  const prompt = (usage?.input_tokens ?? 0) + (usage?.cache_read_input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0)
  const spans: Span[] = [
    {
      id: rootId,
      name: title,
      start: began,
      end,
      error: failure ?? (outcome?.is_error ? (outcome.result ?? 'Claude Code reported an error.') : undefined),
      attributes: [
        ['openinference.span.kind', 'AGENT'],
        ['session.id', task.id],
        ['input.value', cut(`${task.title}\n\n${task.prompt}`)],
        ['output.value', cut(report || outcome?.result || '')],
        [
          'metadata',
          JSON.stringify({ task: task.id, title: task.title, repository: task.repo, stage: run.stage, node: task.node, turns: outcome?.num_turns ?? null }),
        ],
        ['tag.tags', JSON.stringify([task.repo, run.stage])],
        // The stage's own totals, as Claude Code reports them when it ends. The spans below carry no counts of their own:
        // the stream gives an answer's output tokens before the answer is complete.
        ...(usage
          ? ([
              ['llm.token_count.prompt', prompt],
              ['llm.token_count.completion', usage.output_tokens ?? 0],
              ['llm.token_count.total', prompt + (usage.output_tokens ?? 0)],
              ['llm.token_count.prompt_details.cache_read', usage.cache_read_input_tokens ?? 0],
              ['llm.token_count.prompt_details.cache_write', usage.cache_creation_input_tokens ?? 0],
            ] as Attributes)
          : []),
        ...(run.cost !== undefined ? ([['llm.cost.total', Math.round(run.cost * 10000) / 10000]] as Attributes) : []),
      ],
    },
  ]
  for (const [key, answer] of answers) {
    const output = [answer.thinking.length ? `[thinking]\n${answer.thinking.join('\n\n')}` : '', answer.text.join('\n\n')].filter(Boolean).join('\n\n')
    spans.push({
      id: id(`answer:${key}`),
      parent: parentOf(answer.scope),
      name: answer.calls.length ? `answer → ${answer.calls.map(call => call.name).join(', ')}` : 'answer',
      start: answer.start,
      end: answer.end,
      attributes: [
        ['openinference.span.kind', 'LLM'],
        ['session.id', task.id],
        ['llm.provider', 'anthropic'],
        ...(answer.model ? ([['llm.model_name', answer.model]] as Attributes) : []),
        ...(answer.input ? ([['input.value', cut(answer.input)]] as Attributes) : []),
        ['output.value', cut(output || answer.calls.map(call => `${call.name} ${said(call.input)}`).join('\n'))],
        ['llm.output_messages.0.message.role', 'assistant'],
        ...(output ? ([['llm.output_messages.0.message.content', cut(output)]] as Attributes) : []),
        ...answer.calls.flatMap(
          (call, index) =>
            [
              [`llm.output_messages.0.message.tool_calls.${index}.tool_call.function.name`, call.name ?? 'tool'],
              [`llm.output_messages.0.message.tool_calls.${index}.tool_call.function.arguments`, cut(said(call.input))],
            ] as Attributes,
        ),
        ['metadata', JSON.stringify({ usage_as_streamed: answer.usage ?? null })],
      ],
    })
  }
  for (const [callId, tool] of tools) {
    spans.push({
      id: id(`tool:${callId}`),
      parent: parentOf(tool.scope),
      name: tool.name,
      start: tool.start,
      end: tool.end ?? end,
      error: tool.failed ? (tool.output ?? '').slice(0, 2000) : tool.end === undefined ? 'The run ended before this call returned.' : undefined,
      attributes: [
        ['openinference.span.kind', 'TOOL'],
        ['session.id', task.id],
        ['tool.name', tool.name],
        ['input.value', cut(said(tool.input))],
        ['input.mime_type', 'application/json'],
        ['output.value', cut(tool.output ?? '')],
      ],
    })
  }
  return { traceId, spans }
}

let complained = 0

/** Send one run of a stage as a trace. Sending again replaces nothing and adds nothing: the IDs follow from the task and the run. */
export async function sendRun(task: Task, run: StageRun): Promise<boolean> {
  if (!ENDPOINT) return false
  try {
    const { traceId, spans } = spansOf(task, run)
    const response = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-protobuf' },
      body: new Uint8Array(encode(traceId, spans)),
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error(`HTTP ${response.status} ${(await response.text()).slice(0, 200)}`)
    return true
  } catch (error) {
    // Traces are a copy of the record; a viewer that is away costs the task nothing. Said once in ten minutes.
    if (Date.now() - complained > 600_000) {
      complained = Date.now()
      record(
        'warn',
        'server',
        'traces',
        { ja: `トレースを送れませんでした: ${(error as Error).message}`, en: `Traces could not be sent: ${(error as Error).message}` },
        { task: task.id },
      )
    }
    return false
  }
}
