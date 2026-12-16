import { Problem } from '../core/i18n.ts'
import type { Task } from '../core/task.ts'
import { devcontainer } from './devcontainer.ts'
import { TOOLS_PATH } from './equip.ts'
import { emit } from './job.ts'

/**
 * A call of pi (https://pi.dev, MIT) in the task's environment: the coding agent that runs a stage on the
 * operator's own model, where Claude Code runs it on Claude. pi is not part of actor: the environment gets it
 * from npm when it has none. What pi prints is turned into the events Claude Code prints, so the record, the
 * figures and the page read both the same way.
 */

/** The release of pi an environment without one gets, and the Node.js it runs on where the environment's own is older than pi needs. */
const PI = '1.10.0'
const NODE = {
  version: '22.24.0',
  x64: '041b90ba23e6cdf953295aa9eb437e4eba1e161eb492d52b63c1860ae428a463',
  arm64: 'c43161714546e5d65752727747aa2cec49248b03429bc26d406a8c1b097cee85',
}

/** How much of a conversation pi keeps before it sums it up, and how long an answer may be, in tokens. */
const CONTEXT = 262_144
const MAX_TOKENS = 32_768

/**
 * Find pi, or put it in a folder of its own in the environment's home, and run it with the arguments given. The
 * Node.js it may need is not put on the `PATH`: the project's own stays the one its commands find.
 */
const BOOT = `set -e
export PATH="$HOME/.local/bin:${TOOLS_PATH}:$PATH"
P="$HOME/.actor-pi"
mkdir -p "$P/agent"
printf '%s' "$ACTOR_PI_MODELS" > "$P/agent/models.json"
[ -d "$HOME/.claude/skills" ] && set -- --skill "$HOME/.claude/skills" "$@"
export PI_OFFLINE=1
if command -v pi >/dev/null 2>&1; then exec pi --agent-dir "$P/agent" "$@"; fi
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
exec "$NODE" "$CLI" --agent-dir "$P/agent" "$@"`

/** What a call ends with, in the shape Claude Code's last line has. */
export interface Result {
  type: 'result'
  is_error?: boolean
  result?: string
  structured_output?: Record<string, unknown>
  total_cost_usd?: number
  session_id?: string
}

interface Usage {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
}

type Block =
  { type: 'text'; text: string } | { type: 'thinking'; thinking: string } | { type: 'toolCall'; id: string; name: string; arguments: Record<string, unknown> }

/** A line of pi's JSON event stream, as far as it is read here. */
interface Event {
  type?: string
  id?: string
  message?: { role?: string; content?: Block[]; model?: string; responseId?: string; usage?: Usage; stopReason?: string; errorMessage?: string }
  toolCallId?: string
  toolName?: string
  args?: Record<string, unknown>
  result?: { content?: { type?: string; text?: string }[] }
  isError?: boolean
  errorMessage?: string
  finalError?: string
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
const formRequest = (schema: object) =>
  `\n\nThe report form is the JSON Schema below. Your last message of this stage is the form and nothing else: one JSON object that fits the schema, with no code fence and no word before or after it.\n\n<form>\n${JSON.stringify(schema)}\n</form>`

/** How often a call that ended without the form is asked for it again. */
const ASKED_AGAIN = 2

export interface Call {
  /** Where the model's API is, and the name the model has there. */
  url: string
  model: string
  effort?: string
  /** What is told about the environment, beside pi's own instructions. */
  briefing?: string
  /** Whether the call goes on in the task's own conversation; without it the call stands alone. */
  session: boolean
  schema?: object
  /** Environment for the call, as `devcontainer exec` flags. */
  env: string[]
  /** Told of each tool call, for what is said when the run ends without a word. */
  onCall?: (text: string) => void
}

/**
 * One run of pi in the task's environment; its stream becomes the task's events under `stage`. Returns how pi
 * exited and, when it came to an end of its own, the result.
 */
export async function pi(task: Task, stage: string, prompt: string, call: Call): Promise<{ exit: { code: number | null; stderr: string }; result?: Result }> {
  const session = `actor-${task.id}`
  const models = {
    providers: {
      actor: {
        baseUrl: call.url,
        api: 'anthropic-messages',
        apiKey: 'local',
        models: [
          {
            id: call.model,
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
  }
  const began = Date.now()
  const total = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  let turns = 0
  let exit: { code: number | null; stderr: string } = { code: null, stderr: '' }
  let ask = call.schema ? prompt.trim() + formRequest(call.schema) : prompt.trim()
  for (let attempt = 0; ; attempt++) {
    /** The texts of the model's messages in this run, the last one last, and how the last one ended. */
    const said: string[] = []
    let ended: { settled: boolean; error?: string } = { settled: false }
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
        `actor/${call.model}`,
        ...(call.effort ? ['--thinking', call.effort] : []),
        '--tools',
        'read,bash,edit,write,grep,find,ls',
        // A task that was on Claude Code before keeps that session's name; pi's conversation is its own.
        ...(call.session ? ['--session-id', session] : ['--no-session']),
        ...(call.briefing ? ['--append-system-prompt', call.briefing] : []),
        '--',
        ask,
      ],
      line => {
        let event: Event
        try {
          event = JSON.parse(line)
        } catch {
          if (line.trim()) emit(task.id, stage, { type: 'actor', level: 'info', text: line })
          return
        }
        if (event.type === 'session' && attempt === 0) emit(task.id, stage, { type: 'system', subtype: 'init', session_id: event.id, model: call.model })
        if (event.type === 'tool_execution_start') {
          const what = event.args?.command ?? event.args?.path ?? event.args?.pattern ?? ''
          call.onCall?.(`${event.toolName}: ${String(what).replace(/\s+/g, ' ').slice(0, 300)}`)
        }
        if (event.type === 'tool_execution_end') {
          const text = (event.result?.content ?? []).map(part => part.text ?? '').join('')
          emit(task.id, stage, {
            type: 'user',
            parent_tool_use_id: null,
            message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: event.toolCallId, content: text, is_error: Boolean(event.isError) }] },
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
        emit(task.id, stage, {
          type: 'assistant',
          parent_tool_use_id: null,
          message: {
            id: message.responseId ?? `${session}-${began}-${turns}`,
            model: message.model ?? call.model,
            role: 'assistant',
            usage,
            content: blocks.flatMap((block): Record<string, unknown>[] => {
              if (block.type === 'thinking') return block.thinking ? [{ type: 'thinking', thinking: block.thinking }] : []
              if (block.type === 'toolCall') return [{ type: 'tool_use', id: block.id, ...asClaude(block.name, block.arguments ?? {}) }]
              // The form is shown as the report it becomes, as Claude Code's is, not as the text it came in.
              if (form)
                return shown ? [] : ((shown = true), [{ type: 'tool_use', id: `${message.responseId ?? session}-form`, name: 'StructuredOutput', input: form }])
              return block.text ? [{ type: 'text', text: block.text }] : []
            }),
          },
        })
      },
    )
    if (!ended.settled) return { exit }
    const done = (more: Partial<Result>): Result => ({
      type: 'result',
      is_error: false,
      total_cost_usd: 0,
      session_id: call.session ? session : undefined,
      ...{ duration_ms: Date.now() - began, num_turns: turns, usage: total },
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
        ja: `モデル（${call.model}）が、この段階の報告を決まった形（JSON）で出しませんでした。${ASKED_AGAIN} 回やり直しを求めても同じでした。`,
        en: `The model (${call.model}) did not hand in this stage's report in its form (JSON), also when asked again ${ASKED_AGAIN} times.`,
      })
    }
    emit(task.id, stage, { type: 'actor', level: 'info', text: 'The last message was not the report form; asking for it again.' })
    ask =
      'Your last message was not the report form. Answer with the form and nothing else: one JSON object that fits the JSON Schema you were given for this stage, with no code fence and no word before or after it.'
  }
}
