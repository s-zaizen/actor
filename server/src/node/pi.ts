import { OPENROUTER_KEY } from '../core/credentials.ts'
import { Problem } from '../core/i18n.ts'
import { listedForStage, prefixed } from '../core/openrouter.ts'
import type { Listed } from '../core/openrouter.ts'
import type { ModelSource } from '../core/source.ts'
import type { Answer, Began, Result, Returned } from '../core/stream.ts'
import type { Task } from '../core/task.ts'
import type { Agent, Call, Ran, Told } from './call.ts'
import { devcontainer } from './devcontainer.ts'
import { TOOLS_PATH } from './equip.ts'
import { emit, note } from './job.ts'

/**
 * pi (https://pi.dev, MIT) as the agent of a call (`call.ts`): the coding agent that runs a stage on a model that
 * is not Claude's, the operator's own or one of OpenRouter's, where Claude Code runs it on Claude. pi is not part
 * of actor: the environment gets it from npm when it has none. What pi prints is turned into the events Claude
 * Code prints (`core/stream.ts`), so the record, the figures and the page read both the same way.
 */

/** The release of pi an environment without one gets, and the Node.js it runs on where the environment's own is older than pi needs. */
const PI = '1.10.0'
const NODE = {
  version: '22.24.0',
  x64: '041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463',
  arm64: 'c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85',
}

/**
 * How much of a conversation pi keeps before it sums it up, and how long an answer may be, in tokens: for the
 * operator's own model, and for one of OpenRouter's where OpenRouter does not say.
 */
const CONTEXT = 262_144
const MAX_TOKENS = 32_768

/**
 * How long a command may run that the model gave no time limit, in seconds. pi's own tool gives such a command none,
 * and one that waits for something that never comes then holds its stage for ever.
 */
export const COMMAND_SECONDS = 600

/**
 * What actor adds to pi in an environment: an extension, in the folder pi loads its own from, that gives a command
 * without a time limit that one. It uses nothing but what pi hands an extension, so it needs no module of pi's.
 */
export const LIMITS = `export default function (pi) {
  pi.on('tool_call', event => {
    if (event.toolName === 'bash' && event.input && event.input.timeout === undefined) event.input.timeout = ${COMMAND_SECONDS}
  })
}
`

/**
 * How pi waits out a provider that cannot answer right now (too many requests, overloaded, a server's error): it
 * asks again after 2 s, then after twice as long each time and never more than a minute, nine times in all:
 * about five minutes. Left to itself it gives up after three tries, 14 s, and the stage fails with it: too soon
 * where nobody is there to start it again. A key that is refused or an account without credit is not asked again.
 */
const RETRIES = 9
export const SETTINGS = { retry: { enabled: true, maxRetries: RETRIES, baseDelayMs: 2000, maxAgentDelayMs: 60_000 } }

/** Told to every call of pi beside what is told about the environment: Claude Code's own tool says as much of its commands. */
const COMMANDS = `A command you give no time limit is ended after ${COMMAND_SECONDS / 60} minutes. Give one that needs longer a time limit of its own.`

/** Where OpenRouter's chat API is. */
const ROUTER_CHAT = 'https://openrouter.ai/api/v1'

/**
 * A model as a call of pi is told of it: pi's name for it (`provider/id`), the name it is shown by, and the
 * `models.json` that describes it. `known` is the `models.json` for an environment whose pi has the model in its
 * own catalog: only what pi lacks, so that nothing pi knows of the model is written over.
 */
export interface Model {
  ref: string
  name: string
  models: object
  known?: object
}

/** The operator's own model: a provider of its own for pi, at the address the model's API is at. */
export function own(local: { url: string; model: string }): Model {
  return {
    ref: `actor/${local.model}`,
    name: local.model,
    models: {
      providers: {
        actor: {
          baseUrl: local.url,
          api: 'anthropic-messages',
          apiKey: 'local',
          models: [
            {
              id: local.model,
              reasoning: true,
              contextWindow: CONTEXT,
              maxTokens: MAX_TOKENS,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              // The effort goes as the Messages API names it (`output_config.effort`), every level of actor's by its own
              // name. Left to itself pi sends a model it does not know a budget of tokens, which says none of them.
              compat: { forceAdaptiveThinking: true },
              thinkingLevelMap: { xhigh: 'xhigh', max: 'max' },
            },
          ],
        },
      },
    },
  }
}

/**
 * One of OpenRouter's models: pi's own provider for OpenRouter, asked with actor's key. A model pi has in its
 * catalog is run as the catalog says, which knows more than a listing: which of OpenRouter's APIs the model is
 * best asked through, and how its cache and its thinking are asked for. One that pi does not have, such as a
 * model newer than the release of pi, is told to it from what OpenRouter lists, so that pi guesses nothing.
 *
 * A model with a provider chosen for it is always told to pi, from what OpenRouter lists of that provider's
 * endpoint, and asked through OpenRouter's chat API: the one of its APIs pi passes the choice of a provider on
 * to. OpenRouter then asks that provider and no other, and fails the call where the provider does.
 */
export function onOpenRouter(model: Listed): Model {
  const apiKey = `$${OPENROUTER_KEY}`
  const told = {
    id: model.id,
    name: model.name,
    reasoning: model.reasoning,
    input: model.images ? ['text', 'image'] : ['text'],
    contextWindow: model.context ?? CONTEXT,
    maxTokens: model.output ?? MAX_TOKENS,
    // What OpenRouter says a call cost comes before these; they count where it says nothing.
    cost: model.price,
    // OpenRouter takes every level of actor's by its own name, and gives a model the nearest one it has.
    ...(model.reasoning ? { thinkingLevelMap: { xhigh: 'xhigh', max: 'max' } } : {}),
  }
  const ref = `openrouter/${model.id}`
  if (model.provider) {
    const chosen = { api: 'openai-completions', baseUrl: ROUTER_CHAT, compat: { openRouterRouting: { only: [model.provider], allow_fallbacks: false } } }
    return {
      ref,
      name: prefixed(`${model.id}@${model.provider}`),
      models: { providers: { openrouter: { apiKey, models: [{ ...told, ...chosen }] } } },
    }
  }
  return {
    ref,
    name: prefixed(model.id),
    known: { providers: { openrouter: { apiKey } } },
    models: { providers: { openrouter: { apiKey, models: [told] } } },
  }
}

/** The model of a call as pi is told of it. One of OpenRouter's is asked with actor's key, and is looked up there first. */
async function described(source: ModelSource): Promise<Model> {
  switch (source.kind) {
    case 'own':
      return own(source)
    case 'openrouter':
      return onOpenRouter(await listedForStage(source.name))
    case 'claude':
      throw new Error("pi is not given Claude's models: Claude Code runs those.")
  }
}

/**
 * Find pi, or put it in a folder of its own in the environment's home, and run it with the arguments given and
 * the input it was given. The Node.js it may need is not put on the `PATH`: the project's own stays the one its
 * commands find.
 */
const BOOT = `set -e
# The prompt waits on a descriptor of its own, so that nothing on the way to pi reads it.
exec 3<&0 </dev/null
export PATH="$HOME/.local/bin:${TOOLS_PATH}:$PATH"
P="$HOME/.actor-pi"
mkdir -p "$P/agent/extensions"
printf '%s' "$ACTOR_PI_MODELS" > "$P/agent/models.json"
printf '%s' '${JSON.stringify(SETTINGS)}' > "$P/agent/settings.json"
cat > "$P/agent/extensions/actor-limits.js" <<'ACTOR'
${LIMITS}ACTOR
[ -d "$HOME/.claude/skills" ] && set -- --skill "$HOME/.claude/skills" "$@"
export PI_OFFLINE=1
if command -v pi >/dev/null 2>&1; then exec pi --agent-dir "$P/agent" "$@" <&3 3<&-; fi
CLI="$P/lib/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"
enough() { "$1" -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 19) ? 0 : 1)' 2>/dev/null; }
NODE="$(command -v node || true)"
if [ -z "$NODE" ] || ! enough "$NODE"; then NODE="$P/node/bin/node"; fi
if [ ! -x "$NODE" ]; then
  case "$(uname -m)" in
    x86_64) arch=x64 sum=${NODE.x64} ;;
    aarch64 | arm64) arch=arm64 sum=${NODE.arm64} ;;
    *) echo "pi needs Node.js 22.19 or newer, and there is none to fetch for $(uname -m)." >&2; exit 1 ;;
  esac
  mkdir -p "$P/node"
  curl -fsSL -o "$P/node.tar.gz" "https://nodejs.org/dist/v${NODE.version}/node-v${NODE.version}-linux-$arch.tar.gz"
  echo "$sum  $P/node.tar.gz" | sha256sum -c - >&2
  tar -xzf "$P/node.tar.gz" --strip-components=1 -C "$P/node"
  rm "$P/node.tar.gz"
fi
if [ ! -f "$CLI" ]; then
  PATH="$(dirname "$NODE"):$PATH" npm install -g --ignore-scripts --no-audit --no-fund --prefix "$P" @earendil-works/pi-coding-agent@${PI} >&2
fi
exec "$NODE" "$CLI" --agent-dir "$P/agent" "$@" <&3 3<&-`

/** Whether the pi of a task's environment has a model in its own catalog, for the models that were asked about. */
const catalogued = new Map<string, boolean>()

/** Ask the environment's pi whether it has the model in its catalog: it lists the models a search finds, a line each. */
async function inCatalog(task: Task, model: Model, env: string[]): Promise<boolean> {
  const key = `${task.id} ${model.ref}`
  const found = catalogued.get(key)
  if (found !== undefined) return found
  const [provider, id] = [model.ref.slice(0, model.ref.indexOf('/')), model.ref.slice(model.ref.indexOf('/') + 1)]
  let listed = false
  await devcontainer(
    task,
    'exec',
    [...env, '--remote-env', `ACTOR_PI_MODELS=${JSON.stringify(model.known)}`, 'bash', '-lc', BOOT, 'pi', '--list-models', id],
    line => {
      const [first, second] = line.trim().split(/\s+/)
      if (first === provider && second === id) listed = true
    },
  )
  catalogued.set(key, listed)
  return listed
}

interface Usage {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
  /** In USD: what the provider said the answer cost, else what the model's prices come to. */
  cost?: { total?: number }
}

/** A part of a message of pi's. */
type Part =
  { type: 'text'; text: string } | { type: 'thinking'; thinking: string } | { type: 'toolCall'; id: string; name: string; arguments: Record<string, unknown> }

/** A line of pi's JSON event stream, as far as it is read here. */
interface Event {
  type?: string
  id?: string
  message?: { role?: string; content?: Part[]; responseId?: string; usage?: Usage; stopReason?: string; errorMessage?: string }
  toolCallId?: string
  toolName?: string
  args?: Record<string, unknown>
  result?: { content?: { type?: string; text?: string }[] }
  isError?: boolean
  errorMessage?: string
  finalError?: string
  /** Of `auto_retry_start`: which try comes next, of how many, and after how long. */
  attempt?: number
  maxAttempts?: number
  delayMs?: number
}

/** pi's tools under the names, and with the fields, that Claude Code's have: the page shows a call by them. */
function asClaude(name: string, args: Record<string, unknown>): { name: string; input: Record<string, unknown> } {
  const { path, ...rest } = args
  const file = path === undefined ? {} : { file_path: path }
  switch (name) {
    case 'bash':
      return { name: 'Bash', input: args }
    case 'read':
      return { name: 'Read', input: { ...file, ...rest } }
    case 'write':
      return { name: 'Write', input: { ...file, ...rest } }
    case 'edit': {
      const edits = Array.isArray(args.edits) ? (args.edits as { oldText?: unknown; newText?: unknown }[]) : []
      const joined = (key: 'oldText' | 'newText') => edits.map(edit => String(edit[key] ?? '')).join('\n⋯\n')
      return { name: 'Edit', input: { ...file, old_string: joined('oldText'), new_string: joined('newText') } }
    }
    case 'grep':
      return { name: 'Grep', input: args }
    case 'find':
      return { name: 'Glob', input: args }
    case 'ls':
      return { name: 'LS', input: args }
    default:
      return { name, input: args }
  }
}

/** The report form out of a model's last message: the one JSON object in it, whatever stands around it. */
export function formIn(text: string): Record<string, unknown> | undefined {
  const from = text.indexOf('{')
  const to = text.lastIndexOf('}')
  if (from < 0 || to < from) return undefined
  try {
    const value: unknown = JSON.parse(text.slice(from, to + 1))
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/** How a call is asked for the report form, which pi has no way of its own to ask for. */
export const formRequest = (schema: object) =>
  `\n\nThe report form is the JSON Schema below. Your last message of this stage is the form and nothing else: one JSON object that fits the schema, with no code fence and no word before or after it.\n\n<form>\n${JSON.stringify(schema)}\n</form>`

/** How often a call that ended without the form is asked for it again. */
export const ASKED_AGAIN = 2

/**
 * One run of pi in the task's environment. The result's cost is this call's own, and it names no session: what
 * each answer cost is told as it comes, so that a call that is ended on the way has cost that much too.
 */
async function run(task: Task, stage: string, prompt: string, call: Call, told: Told): Promise<Ran> {
  // A task that was on Claude Code before keeps that session's name; pi's conversation is its own.
  const session = `actor-${task.id}`
  const model = await described(call.source)
  const models = model.known && (await inCatalog(task, model, call.env)) ? model.known : model.models
  const began = Date.now()
  const total = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  let turns = 0
  let spent = 0
  let exit: { code: number | null; stderr: string } = { code: null, stderr: '' }
  let ask = call.schema ? prompt.trim() + formRequest(call.schema) : prompt.trim()
  for (let attempt = 0; ; attempt++) {
    /** The texts of the model's messages in this run, the last one last, and how the last one ended. */
    const said: string[] = []
    let ended: { settled: boolean; stopped: boolean; error?: string } = { settled: false, stopped: false }
    let form: Record<string, unknown> | undefined
    let shown = false
    exit = await devcontainer(
      task,
      'exec',
      [
        ...call.env,
        '--remote-env',
        `ACTOR_PI_MODELS=${JSON.stringify(models)}`,
        'bash',
        '-lc',
        BOOT,
        'pi',
        '--mode',
        'json',
        // The repository's own extensions for pi are not run: nobody is there to be asked whether to trust them.
        '--no-approve',
        '--model',
        model.ref,
        ...(call.effort ? ['--thinking', call.effort] : []),
        '--tools',
        'read,bash,edit,write,grep,find,ls',
        ...(call.session ? ['--session-id', session] : ['--no-session']),
        '--append-system-prompt',
        [call.briefing, COMMANDS].filter(Boolean).join('\n\n'),
        // No prompt among the arguments: pi takes the one on its input, which may be longer than an argument can be.
      ],
      line => {
        let event: Event
        try {
          event = JSON.parse(line)
        } catch {
          // What is no event is shown as pi wrote it. A line of megabytes is an event that was cut off on the way
          // (see where the run is judged, below): its beginning says what it was, and the rest is nothing to read.
          const shown = line.length > 2000 ? `${line.slice(0, 300)} … (${line.length} characters, cut off)` : line
          if (line.trim()) emit(task.id, stage, { type: 'actor', level: 'info', text: shown })
          return
        }
        if (event.type === 'session' && attempt === 0) {
          emit(task.id, stage, { type: 'system', subtype: 'init', session_id: event.id, model: model.name } satisfies Began)
        }
        if (event.type === 'tool_execution_start') {
          const what = String(event.args?.command ?? event.args?.path ?? event.args?.pattern ?? '')
            .replace(/\s+/g, ' ')
            .slice(0, 300)
          // The tool takes its time limit in seconds; where the model names none, the one of the extension holds.
          const limit = typeof event.args?.timeout === 'number' ? event.args.timeout : COMMAND_SECONDS
          told.began(`${event.toolName}: ${what}`, event.toolName === 'bash' && event.toolCallId ? { id: event.toolCallId, text: what, limit } : undefined)
        }
        if (event.type === 'tool_execution_end') {
          if (event.toolCallId) told.ended(event.toolCallId)
          const text = (event.result?.content ?? []).map(part => part.text ?? '').join('')
          emit(task.id, stage, {
            type: 'user',
            parent_tool_use_id: null,
            message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: event.toolCallId, content: text, is_error: Boolean(event.isError) }] },
          } satisfies Returned)
        }
        if (event.type === 'auto_retry_start') {
          const seconds = Math.round((event.delayMs ?? 0) / 1000)
          const why = (event.errorMessage ?? '').replace(/\s+/g, ' ').slice(0, 300)
          note(task.id, stage, {
            ja: `モデルが応答できませんでした（${why}）。${seconds} 秒待って、もう一度聞きます（${event.attempt}/${event.maxAttempts} 回目）。`,
            en: `The model could not answer (${why}). Asking again in ${seconds} s (try ${event.attempt} of ${event.maxAttempts}).`,
          })
        }
        if (event.type === 'auto_retry_end' && event.finalError) ended.error = event.finalError
        if (event.type === 'agent_settled') ended.settled = true
        if (event.type !== 'message_end' || event.message?.role !== 'assistant') return
        const message = event.message
        const blocks = message.content ?? []
        const text = blocks.flatMap(block => (block.type === 'text' ? [block.text] : [])).join('')
        const last = message.stopReason === 'stop'
        said.push(text)
        ended = {
          settled: ended.settled,
          stopped: last,
          error: message.stopReason === 'error' || message.stopReason === 'aborted' ? (message.errorMessage ?? 'pi reported an error.') : undefined,
        }
        form = last && call.schema ? formIn(text) : undefined
        turns++
        const usage = {
          input_tokens: message.usage?.input ?? 0,
          output_tokens: message.usage?.output ?? 0,
          cache_read_input_tokens: message.usage?.cacheRead ?? 0,
          cache_creation_input_tokens: message.usage?.cacheWrite ?? 0,
        }
        for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += usage[key]
        const cost = message.usage?.cost?.total ?? 0
        spent += cost
        if (cost) told.spent(cost)
        emit(task.id, stage, {
          type: 'assistant',
          parent_tool_use_id: null,
          // pi ends a call that failed (one the provider refused, among them) with a message of the model's that says so.
          ...(ended.error ? { failed: true as const } : {}),
          message: {
            id: message.responseId ?? `${session}-${began}-${turns}`,
            model: model.name,
            role: 'assistant',
            usage,
            content: blocks.flatMap((block): Answer['message']['content'] => {
              if (block.type === 'thinking') return block.thinking ? [{ type: 'thinking', thinking: block.thinking }] : []
              if (block.type === 'toolCall') return [{ type: 'tool_use', id: block.id, ...asClaude(block.name, block.arguments ?? {}) }]
              // The form is shown as the report it becomes, as Claude Code's is, not as the text it came in.
              if (form)
                return shown ? [] : ((shown = true), [{ type: 'tool_use', id: `${message.responseId ?? session}-form`, name: 'StructuredOutput', input: form }])
              return block.text ? [{ type: 'text', text: block.text }] : []
            }),
          },
        } satisfies Answer)
      },
      undefined,
      ask,
    )
    // pi's last event but one carries the whole conversation, every picture the model read included, in one line,
    // and pi leaves before a line of megabytes is through the pipe: the end of that line, and the event after it
    // that says the run has settled, are then lost. The model's last message came before both. Where that message
    // ended the turn and pi left without an error, the run has come to its end and has its result.
    const lost = !ended.settled && exit.code === 0 && ended.stopped && !ended.error
    if (!ended.settled && !lost) return { exit }
    const done = (more: Partial<Result>): Result => ({
      type: 'result',
      is_error: false,
      total_cost_usd: spent,
      duration_ms: Date.now() - began,
      num_turns: turns,
      usage: total,
      ...more,
    })
    if (ended.error) {
      const result = done({ is_error: true, result: ended.error })
      emit(task.id, stage, result)
      return { exit, result }
    }
    if (!call.schema || form) {
      // With a form, the last words are the ones before it.
      const result = done({ result: (form ? said.slice(0, -1) : said).filter(Boolean).pop() ?? '', ...(form ? { structured_output: form } : {}) })
      emit(task.id, stage, result)
      return { exit, result }
    }
    if (attempt >= ASKED_AGAIN) {
      throw new Problem({
        ja: `モデル（${model.name}）が、このワークフローの報告を決まった形（JSON）で出しませんでした。${ASKED_AGAIN} 回やり直しを求めても同じでした。`,
        en: `The model (${model.name}) did not hand in this workflow's report in its form (JSON), also when asked again ${ASKED_AGAIN} times.`,
      })
    }
    emit(task.id, stage, { type: 'actor', level: 'info', text: 'The last message was not the report form; asking for it again.' })
    ask =
      'Your last message was not the report form. Answer with the form and nothing else: one JSON object that fits the JSON Schema you were given for this stage, with no code fence and no word before or after it.'
  }
}

export const pi: Agent = { name: 'pi', run }
