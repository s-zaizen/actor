import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OPENROUTER_KEY } from '../core/credentials.ts'
import { Problem } from '../core/i18n.ts'
import { listedForStage, prefixed } from '../core/openrouter.ts'
import type { Listed } from '../core/openrouter.ts'
import { DATA } from '../core/paths.ts'
import type { ModelSource } from '../core/source.ts'
import type { Answer, Began, Result, Returned } from '../core/stream.ts'
import type { Task } from '../core/task.ts'
import type { Agent, Call, Ran, Told } from './call.ts'
import { devcontainer } from './devcontainer.ts'
import { TOOLS_PATH } from './equip.ts'
import { emit } from './job.ts'
import { ASKED_AGAIN, formIn, formRequest } from './pi.ts'

/**
 * Codex (OpenAI's coding agent, https://github.com/openai/codex, Apache-2.0) as the agent of a call (`call.ts`),
 * where the operator chose it for OpenRouter: `codex exec` in the task's environment. Codex asks a model only
 * through the Responses API, which OpenRouter has and the operator's own model, asked through Anthropic's
 * Messages, does not; so it runs OpenRouter's models alone. Codex is not part of actor: the environment fetches
 * its release when it has none. What it prints is turned into the events Claude Code prints (`core/stream.ts`).
 */

/**
 * The release an environment without Codex gets, and the checksums GitHub publishes for its archives: a week old
 * or more when it was chosen, as actor's own dependencies are (docs/development.md).
 */
const CODEX = {
  version: '0.177.1',
  x86_64: '0304e5c3ff83b47a2aa6ba64799b9c5fcbb94ade19c6129afa10b64900e154d5',
  aarch64: 'e62e2d1610d6d98aed7885e88f7042f9d77f94dcd4dbf44f6fde35b9ebd58186',
}

/** Where OpenRouter's Responses API is. */
const ROUTER_API = 'https://openrouter.ai/api/v1'

/** Told to every call of Codex beside what is told about the environment. */
const COMMANDS =
  "A command that runs longer than your tool's time limit is ended or left running in the background. Give one that needs longer a time limit of its own, and wait for what you start in the background to end before you report."

/** A TOML string: JSON's escapes are TOML's for a basic string. */
const toml = (text: string) => JSON.stringify(text)

/**
 * The configuration of a call, as `config.toml` in a home of its own (`CODEX_HOME`): OpenRouter as the one provider,
 * asked with actor's key from the variable the environment has it under, so that the key is never written on a
 * command line. Nothing is asked of OpenAI: no login is there to use, and Codex's own reports to OpenAI, its check
 * for updates and its web search (a tool OpenRouter does not run) are off. The environment is the sandbox, and
 * nobody is there to approve a command.
 */
export function configOf(model: string, effort: string | undefined, instructions: string): string {
  return [
    `model = ${toml(model)}`,
    'model_provider = "openrouter"',
    ...(effort ? [`model_reasoning_effort = ${toml(effort)}`] : []),
    'approval_policy = "never"',
    'sandbox_mode = "danger-full-access"',
    'web_search = "disabled"',
    'check_for_update_on_startup = false',
    `developer_instructions = ${toml(instructions)}`,
    '',
    '[analytics]',
    'enabled = false',
    '',
    '[feedback]',
    'enabled = false',
    '',
    '[model_providers.openrouter]',
    'name = "OpenRouter"',
    `base_url = ${toml(ROUTER_API)}`,
    `env_key = ${toml(OPENROUTER_KEY)}`,
    'wire_api = "responses"',
    'supports_websockets = false',
    '',
  ].join('\n')
}

/**
 * Find Codex, or put its release in the environment's folder for tools (the repository's cache where there is
 * one, so a later task finds it there), checked against its checksum, and run it with the arguments given. Its
 * home is the task's own, kept between stages so that a stage goes on in the conversation of the one before. The
 * skills Claude Code has are where Codex looks for skills too. No OpenAI key reaches it, nor the Claude account's token.
 */
const BOOT = `set -e
# The prompt waits on a descriptor of its own, so that nothing on the way to Codex reads it.
exec 3<&0 </dev/null
export PATH="$HOME/.local/bin:${TOOLS_PATH}:$PATH"
export CODEX_HOME="$HOME/.actor-codex"
mkdir -p "$CODEX_HOME"
printf '%s' "$ACTOR_CODEX_CONFIG" > "$CODEX_HOME/config.toml"
if [ -d "$HOME/.claude/skills" ] && [ ! -e "$HOME/.agents/skills" ]; then mkdir -p "$HOME/.agents" && ln -s "$HOME/.claude/skills" "$HOME/.agents/skills"; fi
unset OPENAI_API_KEY CODEX_API_KEY CLAUDE_CODE_OAUTH_TOKEN
if command -v codex >/dev/null 2>&1; then exec codex "$@" <&3 3<&-; fi
if [ -w /opt/actor-tools ]; then T=/opt/actor-tools; else T="$HOME/.actor-tools"; fi
d="$T/codex/${CODEX.version}"
if [ ! -x "$d/codex" ]; then
  case "$(uname -m)" in
    x86_64 | amd64) r=x86_64 sum=${CODEX.x86_64} ;;
    aarch64 | arm64) r=aarch64 sum=${CODEX.aarch64} ;;
    *) echo "Codex has no release for $(uname -m)." >&2; exit 1 ;;
  esac
  mkdir -p "$d"
  w="$(mktemp -d "$d/.part.XXXXXX")"
  curl -fsSL -o "$w/codex.tar.gz" "https://github.com/openai/codex/releases/download/rust-v${CODEX.version}/codex-$r-unknown-linux-musl.tar.gz"
  echo "$sum  $w/codex.tar.gz" | sha256sum -c - >&2
  tar -xzf "$w/codex.tar.gz" -C "$w"
  chmod +x "$w/codex-$r-unknown-linux-musl"
  mv -f "$w/codex-$r-unknown-linux-musl" "$d/codex"
  rm -rf "$w"
fi
exec "$d/codex" "$@" <&3 3<&-`

/** The tokens of a conversation as Codex counts them: the input it read, what of that was cached, and what it wrote. */
interface Usage {
  input_tokens?: number
  cached_input_tokens?: number
  cache_write_input_tokens?: number
  output_tokens?: number
}

/** The tokens of an answer that is not a turn's last: a turn's are told with its last answer. */
const NONE = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }

/** A line of `codex exec --json`, as far as it is read here. */
interface Event {
  type?: string
  thread_id?: string
  usage?: Usage
  message?: string
  error?: { message?: string }
  item?: {
    id?: string
    type?: string
    text?: string
    /** An `error` item's words: a warning, not the end of the turn. */
    message?: string
    command?: string
    aggregated_output?: string
    exit_code?: number | null
    status?: string
    changes?: { path?: string; kind?: string }[]
    server?: string
    tool?: string
    arguments?: unknown
    query?: string
    items?: { text?: string; completed?: boolean }[]
  }
}

/**
 * What a conversation's tokens cost at the model's prices on OpenRouter, in USD: the input that was not read from
 * the cache at the price of input, the cached and the written at theirs, and the output (its reasoning in it).
 * Codex's input counts the cached in it.
 */
export function costOf(usage: Usage, price: Listed['price']): number {
  const cached = usage.cached_input_tokens ?? 0
  const written = usage.cache_write_input_tokens ?? 0
  const fresh = Math.max(0, (usage.input_tokens ?? 0) - cached - written)
  return (fresh * price.input + cached * price.cacheRead + written * price.cacheWrite + (usage.output_tokens ?? 0) * price.output) / 1e6
}

/**
 * The conversation a task goes on in with Codex, and its tokens so far, beside the task's clone on this node.
 * Codex says what a conversation has used in all, not what a turn did: a turn's own is what was added since.
 */
interface Kept {
  thread: string
  usage: Usage
}
const keptFile = (task: Task) => join(DATA, 'work', task.id, '.codex')
function kept(task: Task): Kept | undefined {
  try {
    return JSON.parse(readFileSync(keptFile(task), 'utf8')) as Kept
  } catch {
    return undefined
  }
}
const keep = (task: Task, value: Kept) => writeFileSync(keptFile(task), JSON.stringify(value))

/** Codex's items under the names, and with the fields, that Claude Code's tools have: the page shows a call by them. */
function asClaude(item: NonNullable<Event['item']>): { name: string; input: Record<string, unknown> }[] {
  switch (item.type) {
    case 'command_execution':
      return [{ name: 'Bash', input: { command: item.command ?? '' } }]
    case 'file_change':
      return (item.changes ?? []).map(change => ({ name: change.kind === 'add' ? 'Write' : 'Edit', input: { file_path: change.path ?? '' } }))
    case 'mcp_tool_call':
      return [{ name: `mcp__${item.server ?? ''}__${item.tool ?? ''}`, input: { arguments: item.arguments } }]
    case 'web_search':
      return [{ name: 'WebSearch', input: { query: item.query ?? '' } }]
    case 'todo_list':
      return [
        { name: 'TodoWrite', input: { todos: (item.items ?? []).map(entry => ({ content: entry.text, status: entry.completed ? 'completed' : 'pending' })) } },
      ]
    default:
      return []
  }
}

/** The model of a call: one of OpenRouter's, by OpenRouter's name for it, with its prices. */
async function described(source: ModelSource): Promise<Listed> {
  if (source.kind !== 'openrouter' || source.provider) throw new Error('Codex is given only those of OpenRouter’s models that OpenRouter routes itself.')
  return listedForStage(source.name)
}

/**
 * One run of Codex in the task's environment: a new conversation, or the task's own one where the call goes on in
 * it. What each turn cost is told as it ends, so that a call ended on the way has cost that much too.
 */
async function run(task: Task, stage: string, prompt: string, call: Call, told: Told): Promise<Ran> {
  const model = await described(call.source)
  const name = prefixed(model.id)
  const config = configOf(model.id, call.effort, [call.briefing, COMMANDS].filter(Boolean).join('\n\n'))
  const began = Date.now()
  const before = call.session ? kept(task) : undefined
  let thread = before?.thread
  let usage: Usage = before?.usage ?? {}
  const total = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
  let turns = 0
  let spent = 0
  let exit: { code: number | null; stderr: string } = { code: null, stderr: '' }
  let ask = call.schema ? prompt.trim() + formRequest(call.schema) : prompt.trim()
  for (let attempt = 0; ; attempt++) {
    /** The model's messages in this run, the last one held back until the turn ends: it may be the form. */
    const said: string[] = []
    let held: { id: string; text: string } | undefined
    let ended: { done: boolean; error?: string } = { done: false }
    let form: Record<string, unknown> | undefined
    const answer = (id: string, content: Answer['message']['content'], used: Answer['message']['usage'] = NONE) =>
      emit(task.id, stage, {
        type: 'assistant',
        parent_tool_use_id: null,
        message: { id, model: name, role: 'assistant', usage: used, content },
      } satisfies Answer)
    const release = () => {
      if (!held) return
      if (held.text) answer(held.id, [{ type: 'text', text: held.text }])
      held = undefined
    }
    exit = await devcontainer(
      task,
      'exec',
      [
        ...call.env,
        '--remote-env',
        `ACTOR_CODEX_CONFIG=${config}`,
        'bash',
        '-lc',
        BOOT,
        'codex',
        'exec',
        ...(thread ? ['resume', thread] : []),
        '--json',
        '--skip-git-repo-check',
        // The prompt is read from the input: it may be longer than an argument can be.
        '-',
      ],
      line => {
        let event: Event
        try {
          event = JSON.parse(line)
        } catch {
          if (line.trim()) emit(task.id, stage, { type: 'actor', level: 'info', text: line })
          return
        }
        const item = event.item
        if (event.type === 'thread.started' && event.thread_id) {
          if (event.thread_id !== thread) usage = {}
          thread = event.thread_id
          if (attempt === 0) emit(task.id, stage, { type: 'system', subtype: 'init', session_id: thread, model: name } satisfies Began)
        }
        if (event.type === 'item.started' && item?.type === 'command_execution' && item.id) {
          const what = (item.command ?? '').replace(/\s+/g, ' ').slice(0, 300)
          told.began(`Bash: ${what}`, { id: item.id, text: what })
        }
        if (event.type === 'item.completed' && item) {
          if (item.type === 'agent_message') {
            release()
            said.push(item.text ?? '')
            held = { id: item.id ?? `${thread}-${turns}-${said.length}`, text: item.text ?? '' }
          } else if (item.type === 'reasoning') {
            if (item.text) answer(item.id ?? `${thread}-r`, [{ type: 'thinking', thinking: item.text }])
          } else if (item.type === 'error') {
            // A warning of Codex's own, such as that it knows nothing of the model's limits: said, and the work goes on.
            if (item.message) emit(task.id, stage, { type: 'actor', level: 'info', text: item.message })
          } else {
            const calls = asClaude(item)
            if (calls.length === 0) return
            release()
            const id = item.id ?? `${thread}-${item.type}`
            answer(
              id,
              calls.map((entry, at) => ({ type: 'tool_use', id: at ? `${id}-${at}` : id, ...entry })),
            )
            if (item.type === 'command_execution') told.ended(id)
            emit(task.id, stage, {
              type: 'user',
              parent_tool_use_id: null,
              message: {
                role: 'user',
                content: [
                  {
                    type: 'tool_result',
                    tool_use_id: id,
                    content: item.aggregated_output ?? item.status ?? '',
                    is_error: item.status === 'failed' || (typeof item.exit_code === 'number' && item.exit_code !== 0),
                  },
                ],
              },
            } satisfies Returned)
          }
        }
        if (event.type === 'turn.completed') {
          turns++
          const now = event.usage ?? {}
          // A conversation resumed counts from what it had; one that counts lower than before began anew.
          const base = (now.input_tokens ?? 0) >= (usage.input_tokens ?? 0) ? usage : {}
          const turn: Usage = {
            input_tokens: (now.input_tokens ?? 0) - (base.input_tokens ?? 0),
            cached_input_tokens: (now.cached_input_tokens ?? 0) - (base.cached_input_tokens ?? 0),
            cache_write_input_tokens: (now.cache_write_input_tokens ?? 0) - (base.cache_write_input_tokens ?? 0),
            output_tokens: (now.output_tokens ?? 0) - (base.output_tokens ?? 0),
          }
          usage = now
          if (thread && call.session) keep(task, { thread, usage })
          const cost = costOf(turn, model.price)
          spent += cost
          if (cost) told.spent(cost)
          const tokens = {
            input_tokens: Math.max(0, (turn.input_tokens ?? 0) - (turn.cached_input_tokens ?? 0) - (turn.cache_write_input_tokens ?? 0)),
            output_tokens: turn.output_tokens ?? 0,
            cache_read_input_tokens: turn.cached_input_tokens ?? 0,
            cache_creation_input_tokens: turn.cache_write_input_tokens ?? 0,
          }
          for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += tokens[key]
          // The last message of the turn is the form where one was asked for: shown as the report it becomes, as Claude Code's is.
          form = call.schema && held ? formIn(held.text) : undefined
          if (form && held) {
            answer(held.id, [{ type: 'tool_use', id: `${held.id}-form`, name: 'StructuredOutput', input: form }], tokens)
            held = undefined
          } else if (held) {
            answer(held.id, held.text ? [{ type: 'text', text: held.text }] : [], tokens)
            held = undefined
          } else answer(`${thread}-${turns}`, [], tokens)
          ended = { done: true }
        }
        if (event.type === 'turn.failed') ended = { done: true, error: event.error?.message ?? 'Codex reported a failed turn.' }
        if (event.type === 'error') ended = { done: true, error: event.message ?? 'Codex reported an error.' }
      },
      undefined,
      ask,
    )
    release()
    if (!ended.done) return { exit }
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
        ja: `モデル（${name}）が、このワークフローの報告を決まった形（JSON）で出しませんでした。${ASKED_AGAIN} 回やり直しを求めても同じでした。`,
        en: `The model (${name}) did not hand in this workflow's report in its form (JSON), also when asked again ${ASKED_AGAIN} times.`,
      })
    }
    emit(task.id, stage, { type: 'actor', level: 'info', text: 'The last message was not the report form; asking for it again.' })
    ask =
      'Your last message was not the report form. Answer with the form and nothing else: one JSON object that fits the JSON Schema you were given for this stage, with no code fence and no word before or after it.'
  }
}

export const codex: Agent = { name: 'Codex', run }
