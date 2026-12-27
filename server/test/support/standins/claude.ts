import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ownState } from './state.ts'

/**
 * Stands in for Claude Code (`claude -p`). It takes what actor tells it the way the real one is told, does what
 * the test's script says for that call (write files, say things, call tools, answer the report form, fail), and
 * prints the stream the real one prints. With nothing scripted it ends the call well: it changes no file, and
 * fills in the parts of the form the stage was told to fill with something of the right type in every field.
 */

/** What the stand-in does in the calls a step is for. A test writes a list of these; the first that fits a call is taken. */
export interface Step {
  /**
   * The calls it is for: a stage by its ID, `recipe` for the writing of a repository's recipe, `preview` for working
   * out how its application is started (it writes `standin-app` on port 3000 unless `write` says otherwise), `consult` for the
   * server's own call without tools. With `prompt`, only calls whose prompt has that text. Every call when neither is given.
   */
  stage?: string
  prompt?: string
  /** How many calls it serves before it is used up; every call that fits when left out. */
  times?: number
  /** Files to write in the clone, by path from its root; `null` removes one. A `base64:` at the start of a text marks bytes. */
  write?: Record<string, string | null>
  /** What it says on the way, a message each. */
  say?: string[]
  /** Tool calls it makes, each with what came back. `subagent` is a call made by a subagent that the tool call before it started. */
  tools?: { name: string; input?: Record<string, unknown>; result?: string; error?: boolean; subagent?: boolean }[]
  /** Parts of the report form, laid over what the stand-in fills in by itself; `null` to hand in no form at all. For `consult`, the answer itself. */
  answer?: Record<string, unknown> | null
  /**
   * Forms it hands in before the last one, a turn each, laid over its own filling as `answer` is: what a call does
   * that ended a turn while a subagent it had put in the background was at work, and was woken when that ended.
   */
  early?: Record<string, unknown>[]
  /** For `recipe`: the recipe it writes, in place of an empty one. `null` writes none. */
  recipe?: Record<string, unknown> | null
  /** Its last words. */
  result?: string
  /** What the call cost, in dollars. */
  cost?: number
  /** End with an error of these words in place of an answer. */
  error?: string
  /** End without a word, with this exit code. */
  exit?: number
  /** Do not end before the test lets go of this name (`release`). */
  hold?: string
}

const state = ownState()
const args = process.argv.slice(2)

const flag = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined)

// The prompt follows `-p`, or comes on the input when `-p` is followed by another flag.
const given = flag('-p')
const prompt = given === undefined || given.startsWith('--') ? readFileSync(0, 'utf8') : given
const format = flag('--output-format')
const model = flag('--model') ?? 'standin-default'
const schema = flag('--json-schema') ? (JSON.parse(flag('--json-schema')!) as Form) : undefined
const resumed = flag('--resume')

interface Form {
  type?: string
  enum?: unknown[]
  properties?: Record<string, Form>
  items?: Form
}

/** The parts of the report form this call was told to fill in, the stage's own first. */
const parts = [...(prompt.match(/Fill in ((?:the part `[^`]+`(?: and )?)+), and no other\./)?.[1] ?? '').matchAll(/the part `([^`]+)`/g)].map(match => match[1])

/** The parts of the form that are not a stage's own report. */
const SHARED = ['pull_request', 'skip', 'gate']

/** What the call is: the server's own (`consult`), the writing of a recipe, or a stage, named by the part of the form that is its own. */
const kind =
  format === 'json'
    ? 'consult'
    : prompt.includes('.actor/environment.json') && !schema
      ? 'recipe'
      : prompt.includes('.actor/preview.json') && !schema
        ? 'preview'
        : (parts.find(part => !SHARED.includes(part)) ?? '')

const step =
  state.update('claude', [] as Step[], steps => {
    const found = steps.find(
      candidate => (candidate.stage === undefined || candidate.stage === kind) && (candidate.prompt === undefined || prompt.includes(candidate.prompt)),
    )
    if (found?.times !== undefined && --found.times <= 0) steps.splice(steps.indexOf(found), 1)
    return found && structuredClone(found)
  }) ?? {}

/** The session this call belongs to: the one it continues, or a new one. What the session has cost so far is reported with every call, as the real one does. */
const session = resumed ?? randomUUID()
const cost = step.cost ?? 0.01
const spent = state.update('sessions', {} as Record<string, { calls: number; cost: number }>, sessions => {
  const kept = (sessions[session] ??= { calls: 0, cost: 0 })
  kept.calls++
  kept.cost = Math.round((kept.cost + cost) * 1e6) / 1e6
  return { ...kept }
})

state.called('claude', args, {
  kind,
  parts,
  prompt,
  model,
  effort: flag('--effort') ?? null,
  system: flag('--append-system-prompt') ?? null,
  resumed: resumed ?? null,
  session,
  // What reached the call from the settings: read by the tests that check where the operator's values go.
  env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !['PATH', 'HOME'].includes(name))),
  home: process.env.HOME,
})

/** Something of the right type for every field of a form. */
function fill(form: Form | undefined): unknown {
  if (!form) return undefined
  if (form.enum) return form.enum[0]
  if (form.type === 'object') return Object.fromEntries(Object.entries(form.properties ?? {}).map(([key, value]) => [key, fill(value)]))
  if (form.type === 'array') return []
  if (form.type === 'boolean') return false
  if (form.type === 'number' || form.type === 'integer') return 0
  return 'Said by the stand-in.'
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The form as the stand-in hands it in: its own filling of the parts asked for, with the step's values over it. */
function answered(given = step.answer): Record<string, unknown> | undefined {
  if (!schema || given === null) return undefined
  if (kind === 'consult') return { ...(fill(schema) as Record<string, unknown>), ...given }
  const answer = Object.fromEntries(parts.map(part => [part, fill(schema.properties?.[part])]))
  for (const [part, value] of Object.entries(given ?? {})) {
    answer[part] = isRecord(value) && isRecord(answer[part]) ? { ...(answer[part] as Record<string, unknown>), ...value } : value
  }
  return answer
}

const EMPTY_RECIPE = { services: [], env: {}, setup: [], checks: [], secrets: [], caches: [], missing: [], known: [], notes: '' }

function writeFiles(): void {
  const files = { ...step.write }
  if (kind === 'recipe' && step.recipe !== null) files['.actor/environment.json'] ??= JSON.stringify({ ...EMPTY_RECIPE, ...step.recipe }, null, 2)
  if (kind === 'preview' && !('.actor/preview.json' in files)) files['.actor/preview.json'] = JSON.stringify({ command: 'standin-app', port: 3000 })
  for (const [path, text] of Object.entries(files)) {
    if (text === null) rmSync(path, { recursive: true, force: true })
    else {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, text.startsWith('base64:') ? Buffer.from(text.slice(7), 'base64') : text)
    }
  }
}

const usage = { input_tokens: 10, cache_read_input_tokens: 2000 * (spent.calls - 1), cache_creation_input_tokens: 2000, output_tokens: 100 }

const print = (line: Record<string, unknown>) => process.stdout.write(`${JSON.stringify(line)}\n`)

let answers = 0
/** One answer of the model, as the stream has it. */
const assistant = (content: Record<string, unknown>[], parent: string | null = null) =>
  print({
    type: 'assistant',
    message: { id: `msg_${session.slice(0, 8)}_${spent.calls}_${++answers}`, model, role: 'assistant', content, usage },
    parent_tool_use_id: parent,
    session_id: session,
    timestamp: new Date().toISOString(),
  })

const result = (more: Record<string, unknown>) => ({
  type: 'result',
  subtype: more.is_error ? 'error_during_execution' : 'success',
  is_error: false,
  duration_ms: 1200,
  num_turns: answers,
  session_id: session,
  // A continued session reports what all its calls have cost so far.
  total_cost_usd: spent.cost,
  usage,
  modelUsage: {
    [model]: {
      inputTokens: usage.input_tokens * spent.calls,
      outputTokens: usage.output_tokens * spent.calls,
      cacheReadInputTokens: 1000 * spent.calls * (spent.calls - 1),
      cacheCreationInputTokens: usage.cache_creation_input_tokens * spent.calls,
      costUSD: spent.cost,
    },
  },
  ...more,
})

/** Wait for the test to let go of what a step holds. A factory that is stopped takes what it held with it. */
async function released(name: string): Promise<void> {
  while (!existsSync(join(state.dir, 'released', name))) {
    if (existsSync(join(state.dir, 'shutdown'))) process.exit(143)
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

async function main(): Promise<void> {
  if (kind === 'consult') {
    // The server's own call prints one answer at its end and nothing on the way.
    if (step.hold) await released(step.hold)
    if (step.exit !== undefined) process.exit(step.exit)
    console.log(
      JSON.stringify(step.error ? result({ is_error: true, result: step.error }) : result({ result: step.result ?? '', structured_output: answered() })),
    )
    return
  }
  const begin = () =>
    print({
      type: 'system',
      subtype: 'init',
      cwd: process.cwd(),
      session_id: session,
      model,
      tools: ['Bash', 'Read', 'Edit', 'Write'],
      claude_code_version: 'standin',
    })
  begin()
  for (const text of step.say ?? []) assistant([{ type: 'text', text }])
  let last: string | null = null
  for (const [index, tool] of (step.tools ?? []).entries()) {
    const id = `toolu_${spent.calls}_${index}`
    const parent = tool.subagent ? last : null
    assistant([{ type: 'tool_use', id, name: tool.name, input: tool.input ?? {} }], parent)
    print({
      type: 'user',
      message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: tool.result ?? '', is_error: Boolean(tool.error) }] },
      parent_tool_use_id: parent,
      session_id: session,
      timestamp: new Date().toISOString(),
    })
    if (!tool.subagent) last = id
  }
  writeFiles()
  if (step.hold) await released(step.hold)
  if (step.exit !== undefined) process.exit(step.exit)
  if (step.error) {
    print(result({ is_error: true, result: step.error }))
    process.exit(1)
  }
  const structured = answered()
  if (!structured) {
    assistant([{ type: 'text', text: step.result ?? 'Done.' }])
    print(result({ result: step.result ?? 'Done.' }))
    return
  }
  // A call that is woken begins a turn as it began its first, and the results of all its turns come at its end, each with that turn's form.
  const forms = [...(step.early ?? []).map(early => answered(early)!), structured]
  forms.forEach((form, turn) => {
    if (turn > 0) begin()
    assistant([{ type: 'tool_use', id: `toolu_${spent.calls}_form${turn || ''}`, name: 'StructuredOutput', input: form }])
  })
  for (const form of forms) print(result({ result: step.result ?? 'Done.', structured_output: form }))
}

await main()
