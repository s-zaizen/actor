import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { ownState } from './state.ts'

/**
 * Stands in for pi (`pi --mode json`), the agent that runs a stage on the operator's own model. It takes what
 * actor tells it the way the real one is told, does what the test's script says for that call, and prints the
 * events the real one prints. With nothing scripted it changes no file and, asked for the report form, answers
 * with the parts the stage was told to fill, something of the right type in every field.
 */

/** What the stand-in does in the calls a step is for. The first step that fits a call is taken. */
export interface PiStep {
  /** The calls it is for: a stage by its ID, or `recipe`. Every call when left out. */
  stage?: string
  /** Files to write in the clone, by path from its root; `null` removes one. */
  write?: Record<string, string | null>
  /** What it says on the way, a message each. */
  say?: string[]
  /** Tool calls it makes, each with what came back. */
  tools?: { name: string; args?: Record<string, unknown>; result?: string; error?: boolean }[]
  /** Parts of the report form, laid over what the stand-in fills in by itself. */
  answer?: Record<string, unknown>
  /** How many times it answers in plain words before it hands in the form. */
  prose?: number
  /** For `recipe`: the recipe it writes. */
  recipe?: Record<string, unknown>
  /** What each of the model's answers cost, in USD, as the provider said it. None when left out. */
  cost?: number
  /** End the model's answer with an error of these words. */
  error?: string
  /** Say first that the provider could not answer, in these words, and that it is asked again. */
  busy?: string
  /** End without a word, with this exit code. */
  exit?: number
  /**
   * Leave before its last events are out, as the real one does when the event with the whole conversation is
   * megabytes long: that event comes cut off, and the one after it, which says the run has settled, not at all.
   */
  cut?: boolean
}

interface Form {
  type?: string
  enum?: unknown[]
  properties?: Record<string, Form>
  items?: Form
}

const state = ownState()
const args = process.argv.slice(2)
const flag = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)
// The prompt comes on the input, as the real one takes it when no argument is one; asked for its catalog, it reads nothing.
const prompt = args.includes('--list-models') ? '' : readFileSync(0, 'utf8').trim()
const session = flag('--session-id')
const model = (flag('--model') ?? 'standin/standin').split('/').pop()!

// Asked what its catalog has of a name, it lists the models the test gave it that the name is part of, and ends.
if (args.includes('--list-models')) {
  const search = flag('--list-models') ?? ''
  state.called('pi', args, { kind: 'catalog', models: JSON.parse(process.env.ACTOR_PI_MODELS ?? 'null') })
  const found = state.read('pi-catalog', [] as string[]).filter(ref => ref.includes(search))
  if (found.length === 0) console.log(`No models matching "${search}"`)
  else {
    console.log('provider    model    context  max-out  thinking  images')
    for (const ref of found) console.log(`${ref.slice(0, ref.indexOf('/'))}  ${ref.slice(ref.indexOf('/') + 1)}  200K  32K  yes  no`)
  }
  process.exit(0)
}

const written = prompt.match(/<form>\n([\s\S]*?)\n<\/form>/)?.[1]
const named = [...(prompt.match(/Fill in ((?:the part `[^`]+`(?: and )?)+), and no other\./)?.[1] ?? '').matchAll(/the part `([^`]+)`/g)].map(match => match[1])
/** What the session was last asked to fill in: a call that only asks for the form again does not say it twice. */
const asked = state.update('pi-forms', {} as Record<string, { schema?: string; parts: string[]; proses: number }>, forms => {
  const kept = (forms[session ?? ''] ??= { parts: [], proses: 0 })
  if (written) Object.assign(kept, { schema: written, parts: named, proses: 0 })
  return structuredClone(kept)
})
const schema = asked.schema ? (JSON.parse(asked.schema) as Form) : undefined
const SHARED = ['pull_request', 'skip', 'gate']
const kind = prompt.includes('.actor/environment.json') && !schema ? 'recipe' : (asked.parts.find(part => !SHARED.includes(part)) ?? '')

const step =
  state.update('pi', [] as PiStep[], steps => {
    const found = steps.find(candidate => candidate.stage === undefined || candidate.stage === kind)
    return found && structuredClone(found)
  }) ?? {}

state.called('pi', args, {
  kind,
  prompt,
  model,
  thinking: flag('--thinking') ?? null,
  system: flag('--append-system-prompt') ?? null,
  session: session ?? null,
  models: JSON.parse(process.env.ACTOR_PI_MODELS ?? 'null'),
  env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !['PATH', 'HOME'].includes(name))),
})

function fill(form: Form | undefined): unknown {
  if (!form) return undefined
  if (form.enum) return form.enum[0]
  if (form.type === 'object') return Object.fromEntries(Object.entries(form.properties ?? {}).map(([key, value]) => [key, fill(value)]))
  if (form.type === 'array') return []
  if (form.type === 'boolean') return false
  if (form.type === 'number' || form.type === 'integer') return 0
  return 'Said by the stand-in.'
}

const print = (line: Record<string, unknown>) => process.stdout.write(`${JSON.stringify(line)}\n`)

let answers = 0
const usage = {
  input: 10,
  output: 100,
  cacheRead: 2000,
  cacheWrite: 0,
  totalTokens: 2110,
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: step.cost ?? 0, totalFromProvider: step.cost !== undefined },
}
const assistant = (content: Record<string, unknown>[], stopReason: string, more: Record<string, unknown> = {}) =>
  print({ type: 'message_end', message: { role: 'assistant', content, model, responseId: `msg_${process.pid}_${++answers}`, usage, stopReason, ...more } })

print({ type: 'session', version: 3, id: session ?? 'ephemeral', timestamp: new Date().toISOString(), cwd: process.cwd() })
print({ type: 'agent_start' })
if (step.exit !== undefined) process.exit(step.exit)
if (step.busy) {
  print({ type: 'auto_retry_start', attempt: 1, maxAttempts: 9, delayMs: 2000, errorMessage: step.busy })
  print({ type: 'auto_retry_end', success: true, attempt: 2 })
}
for (const text of step.say ?? []) assistant([{ type: 'text', text }], 'toolUse')
for (const [index, tool] of (step.tools ?? []).entries()) {
  const id = `call_${process.pid}_${index}`
  assistant([{ type: 'toolCall', id, name: tool.name, arguments: tool.args ?? {} }], 'toolUse')
  print({ type: 'tool_execution_start', toolCallId: id, toolName: tool.name, args: tool.args ?? {} })
  print({
    type: 'tool_execution_end',
    toolCallId: id,
    toolName: tool.name,
    result: { content: [{ type: 'text', text: tool.result ?? '' }] },
    isError: Boolean(tool.error),
  })
}
const files = { ...step.write }
if (kind === 'recipe') {
  const empty = { services: [], env: {}, setup: [], checks: [], secrets: [], caches: [], missing: [], known: [], notes: '' }
  files['.actor/environment.json'] ??= JSON.stringify({ ...empty, ...step.recipe }, null, 2)
}
for (const [path, text] of Object.entries(files)) {
  if (text === null) rmSync(path, { recursive: true, force: true })
  else {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }
}
if (step.error) assistant([], 'error', { errorMessage: step.error })
else if (schema && asked.proses < (step.prose ?? 0)) {
  state.update('pi-forms', {} as Record<string, { proses: number }>, forms => void forms[session ?? ''].proses++)
  assistant([{ type: 'text', text: 'The work is done.' }], 'stop')
} else if (schema) {
  const form = Object.fromEntries(asked.parts.map(part => [part, fill(schema.properties?.[part])]))
  for (const [part, value] of Object.entries(step.answer ?? {})) form[part] = value
  assistant([{ type: 'text', text: 'What was done is in the report.' }], 'toolUse')
  // In a code fence, as models like to put it, however they are asked.
  assistant(
    [
      { type: 'thinking', thinking: 'Now the form.' },
      { type: 'text', text: `\`\`\`json\n${JSON.stringify(form)}\n\`\`\`` },
    ],
    'stop',
  )
} else assistant([{ type: 'text', text: 'Done.' }], 'stop')
if (step.cut) {
  const whole = JSON.stringify({ type: 'agent_end', messages: [{ role: 'user', content: [{ type: 'image', data: 'A'.repeat(40_000) }] }], willRetry: false })
  process.stdout.write(whole.slice(0, 30_000))
} else {
  print({ type: 'agent_end', messages: [], willRetry: false })
  print({ type: 'agent_settled', aborted: false })
}
