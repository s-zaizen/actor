import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { ownState } from './state.ts'

/**
 * Stands in for Codex (`codex exec --json`), the agent that runs a stage on one of OpenRouter's models where the
 * operator chose it. It takes what actor tells it the way the real one is told, does what the test's script says
 * for that call, and prints the events the real one prints. With nothing scripted it changes no file and, asked for
 * the report form, answers with the parts the stage was told to fill, something of the right type in every field.
 * A conversation counts its tokens in all, as the real one does: each turn adds 2110 read (2000 of them cached) and
 * 100 written.
 */

/** What the stand-in does in the calls a step is for. The first step that fits a call is taken. */
export interface CodexStep {
  /** The calls it is for: a stage by its ID, or `recipe`. Every call when left out. */
  stage?: string
  /** Files to write in the clone, by path from its root; `null` removes one. */
  write?: Record<string, string | null>
  /** What it says on the way, a message each. */
  say?: string[]
  /** Commands it runs, each with what came back. */
  commands?: { command: string; output?: string; exit?: number }[]
  /** Parts of the report form, laid over what the stand-in fills in by itself. */
  answer?: Record<string, unknown>
  /** How many times it answers in plain words before it hands in the form. */
  prose?: number
  /** For `recipe`: the recipe it writes. */
  recipe?: Record<string, unknown>
  /** End the turn as failed, with these words. */
  error?: string
  /** End without a word, with this exit code. */
  exit?: number
}

interface Form {
  type?: string
  enum?: unknown[]
  properties?: Record<string, Form>
  items?: Form
}

const state = ownState()
const args = process.argv.slice(2)
const resumed = args[1] === 'resume' ? args[2] : undefined
// The prompt comes on the input where the last argument is `-`, as the real one reads it.
const prompt = args.at(-1) === '-' ? readFileSync(0, 'utf8') : ''
const config = process.env.ACTOR_CODEX_CONFIG ?? ''
const thread = resumed ?? `thread-${process.pid}`

const written = prompt.match(/<form>\n([\s\S]*?)\n<\/form>/)?.[1]
const named = [...(prompt.match(/Fill in ((?:the part `[^`]+`(?: and )?)+), and no other\./)?.[1] ?? '').matchAll(/the part `([^`]+)`/g)].map(match => match[1])
/** What the conversation was last asked to fill in: a call that only asks for the form again does not say it twice. */
const asked = state.update('codex-forms', {} as Record<string, { schema?: string; parts: string[]; proses: number }>, forms => {
  const kept = (forms[thread] ??= { parts: [], proses: 0 })
  if (written) Object.assign(kept, { schema: written, parts: named, proses: 0 })
  return structuredClone(kept)
})
const schema = asked.schema ? (JSON.parse(asked.schema) as Form) : undefined
const SHARED = ['pull_request', 'skip', 'gate']
const kind = prompt.includes('.actor/environment.json') && !schema ? 'recipe' : (asked.parts.find(part => !SHARED.includes(part)) ?? '')

const step =
  state.update('codex', [] as CodexStep[], steps => {
    const found = steps.find(candidate => candidate.stage === undefined || candidate.stage === kind)
    return found && structuredClone(found)
  }) ?? {}

state.called('codex', args, {
  kind,
  prompt,
  resumed: resumed ?? null,
  config,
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
let items = 0
const item = (type: string, fields: Record<string, unknown>) => ({ id: `item_${++items}`, type, ...fields })
const message = (text: string) => print({ type: 'item.completed', item: item('agent_message', { text }) })

print({ type: 'thread.started', thread_id: thread })
print({ type: 'turn.started' })
// What the real one says of a model it has no metadata for, as OpenRouter's are to it.
print({ type: 'item.completed', item: item('error', { message: 'Model metadata for `x` not found. Defaulting to fallback metadata.' }) })
if (step.exit !== undefined) process.exit(step.exit)
for (const text of step.say ?? []) message(text)
for (const command of step.commands ?? []) {
  const started = item('command_execution', { command: command.command, aggregated_output: '', exit_code: null, status: 'in_progress' })
  print({ type: 'item.started', item: started })
  const exit = command.exit ?? 0
  print({ type: 'item.completed', item: { ...started, aggregated_output: command.output ?? '', exit_code: exit, status: exit ? 'failed' : 'completed' } })
}
const files = { ...step.write }
if (kind === 'recipe') {
  const empty = { services: [], env: {}, setup: [], checks: [], secrets: [], caches: [], missing: [], known: [], notes: '' }
  files['.actor/environment.json'] ??= JSON.stringify({ ...empty, ...step.recipe }, null, 2)
}
const changes: { path: string; kind: string }[] = []
for (const [path, text] of Object.entries(files)) {
  if (text === null) {
    rmSync(path, { recursive: true, force: true })
    changes.push({ path, kind: 'delete' })
  } else {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
    changes.push({ path, kind: 'update' })
  }
}
if (changes.length) print({ type: 'item.completed', item: item('file_change', { changes, status: 'completed' }) })

if (step.error) {
  print({ type: 'turn.failed', error: { message: step.error } })
  process.exit(1)
}
if (schema && asked.proses < (step.prose ?? 0)) {
  state.update('codex-forms', {} as Record<string, { proses: number }>, forms => void forms[thread].proses++)
  message('The work is done.')
} else if (schema) {
  const form = Object.fromEntries(asked.parts.map(part => [part, fill(schema.properties?.[part])]))
  for (const [part, value] of Object.entries(step.answer ?? {})) form[part] = value
  message('What was done is in the report.')
  print({ type: 'item.completed', item: item('reasoning', { text: 'Now the form.' }) })
  // In a code fence, as models like to put it, however they are asked.
  message(`\`\`\`json\n${JSON.stringify(form)}\n\`\`\``)
} else message('Done.')

/** The conversation's tokens in all, as Codex tells them at a turn's end. */
const usage = state.update('codex-usage', {} as Record<string, { input_tokens: number; cached_input_tokens: number; output_tokens: number }>, kept => {
  const total = (kept[thread] ??= { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0 })
  total.input_tokens += 2110
  total.cached_input_tokens += 2000
  total.output_tokens += 100
  return structuredClone(total)
})
print({ type: 'turn.completed', usage: { ...usage, cache_write_input_tokens: 0, reasoning_output_tokens: 0 } })
