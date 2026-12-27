import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OPENROUTER_KEY } from '../core/credentials.ts'
import { listedForStage } from '../core/openrouter.ts'
import type { Listed } from '../core/openrouter.ts'
import { DATA } from '../core/paths.ts'
import type { ModelSource } from '../core/source.ts'
import type { Result } from '../core/stream.ts'
import type { Task } from '../core/task.ts'
import type { Agent } from './call.ts'
import { devcontainer } from './devcontainer.ts'
import { TOOLS_PATH } from './equip.ts'
import { emit, getTask, set } from './job.ts'

/**
 * Claude Code as the agent of a call (`call.ts`): `claude -p` in the task's environment. On one of Claude's
 * models it is signed in with the operator's Claude account; on the operator's own model or one of OpenRouter's,
 * where the operator chose it as their agent, it is pointed at that place instead (`pointed`). What it prints is
 * the task's record as it is: the shapes the record is read by are Claude Code's own (`core/stream.ts`).
 *
 * Claude Code is Anthropic's software, under Anthropic's terms. actor neither carries nor changes it: each
 * environment installs the CLI from Anthropic (`devcontainer.ts`), and actor runs it with flags and variables of
 * the CLI's own.
 */

/** OpenRouter's API as Claude Code asks it: the address its Messages API is under, without the `/v1` every call adds. */
const ROUTER_API = 'https://openrouter.ai/api'

/**
 * The names under which Claude Code looks for the models it asks, as its documentation of its variables gives
 * them: what its aliases stand for (the haiku one is also its background calls'), its web searches', and its
 * subagents'.
 */
const MODEL_NAMES = [
  'ANTHROPIC_DEFAULT_OPUS_MODEL',
  'ANTHROPIC_DEFAULT_SONNET_MODEL',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL',
  'CLAUDE_CODE_WEB_SEARCH_MODEL',
  'CLAUDE_CODE_SUBAGENT_MODEL',
]

/**
 * Where Claude Code is pointed for a call on a model asked elsewhere than Claude: that place's Messages API, the
 * model by the name it has there for every call Claude Code makes (its side calls and subagents too), and the key
 * it is asked with. The Claude account has no part in such a call: its token is taken out of Claude Code's
 * environment, and so out of the commands it runs. The key is named in the shell, from the variable the
 * environment has it under, and is never written on a command line. Nothing is sent to Anthropic beside the work.
 */
function pointed(source: ModelSource): { model: string; env: string[]; shell: string } | undefined {
  if (source.kind === 'claude') return undefined
  const model = source.kind === 'own' ? source.model : source.id
  // The operator's own model asks for no key; Claude Code still wants one to send.
  const [url, key] = source.kind === 'own' ? [source.url, 'local'] : [ROUTER_API, `"$${OPENROUTER_KEY}"`]
  return {
    model,
    // A subagent whose definition names a model of its own is held to this one as well.
    env: [
      `ANTHROPIC_BASE_URL=${url}`,
      ...MODEL_NAMES.map(name => `${name}=${model}`),
      'CLAUDE_CODE_SUBAGENT_MODEL_FORCE=1',
      'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1',
    ].flatMap(entry => ['--remote-env', entry]),
    shell: `unset CLAUDE_CODE_OAUTH_TOKEN; export ANTHROPIC_AUTH_TOKEN=${key} ANTHROPIC_API_KEY=; `,
  }
}

type Price = Listed['price']

/** What a million tokens of each kind cost where a call is pointed: what OpenRouter lists for the model, and nothing on the operator's own. */
async function priceOf(source: Exclude<ModelSource, { kind: 'claude' }>): Promise<Price> {
  return source.kind === 'own' ? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } : (await listedForStage(source.name)).price
}

/**
 * A result of a call pointed elsewhere, with its cost as that place charges it. Claude Code counts the tokens of
 * each model, for the session so far, and prices them by Anthropic's list, which knows nothing of the place. Every
 * call of such a run is on the one model of the place (`pointed`), whatever name Claude Code keeps its tokens
 * under, so every model's tokens are priced again by the place's own prices.
 */
export function repriced(result: Result, price: Price): Result {
  if (!result.modelUsage) return result
  const usage = Object.fromEntries(
    Object.entries(result.modelUsage).map(([name, used]) => [
      name,
      {
        ...used,
        costUSD:
          ((used.inputTokens ?? 0) * price.input +
            (used.outputTokens ?? 0) * price.output +
            (used.cacheReadInputTokens ?? 0) * price.cacheRead +
            (used.cacheCreationInputTokens ?? 0) * price.cacheWrite) /
          1e6,
      },
    ]),
  )
  const total = Object.values(usage).reduce((sum, used) => sum + used.costUSD, 0)
  return { ...result, modelUsage: usage, total_cost_usd: Math.round(total * 1e9) / 1e9 }
}

export const claudeCode: Agent = {
  name: 'Claude Code',

  async run(task, stage, prompt, call, told) {
    // The task's own Claude Code session is continued, and a new one remembered.
    const sessionId = call.session ? getTask(task.id)?.session_id : undefined
    const elsewhere = pointed(call.source)
    // Asked before the call, so that a model the place does not have stops the stage before it starts.
    const price = call.source.kind === 'claude' ? undefined : await priceOf(call.source)
    const model = elsewhere?.model ?? (call.source.kind === 'claude' ? call.source.model : undefined)
    let result: Result | undefined
    const exit = await devcontainer(
      task,
      'exec',
      [
        ...call.env,
        // Claude's subagents run on the model the definition names for them; a place's on the model of the call.
        ...(elsewhere ? elsewhere.env : call.subagents ? ['--remote-env', `CLAUDE_CODE_SUBAGENT_MODEL=${call.subagents}`] : []),
        'bash',
        '-lc',
        `${elsewhere?.shell ?? ''}export PATH="$HOME/.local/bin:${TOOLS_PATH}:$PATH"; exec claude "$@"`,
        'claude',
        // The prompt comes on the input: it may be longer than an argument can be.
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        // The environment is the sandbox: nobody is there to answer a permission prompt.
        '--dangerously-skip-permissions',
        ...(model ? ['--model', model] : []),
        ...(call.effort ? ['--effort', call.effort] : []),
        ...(call.briefing ? ['--append-system-prompt', call.briefing] : []),
        ...(call.schema ? ['--json-schema', JSON.stringify(call.schema)] : []),
        ...(sessionId ? ['--resume', sessionId] : []),
      ],
      line => {
        let message: {
          type?: string
          subtype?: string
          session_id?: string
          message?: { content?: { type?: string; id?: string; tool_use_id?: string; name?: string; input?: Record<string, unknown> }[] | string }
        }
        try {
          message = JSON.parse(line)
        } catch {
          if (line.trim()) emit(task.id, stage, { type: 'actor', level: 'info', text: line })
          return
        }
        if (call.session && message.type === 'system' && message.subtype === 'init' && message.session_id) {
          set(task.id, { session_id: message.session_id })
        }
        const blocks = Array.isArray(message.message?.content) ? message.message.content : []
        for (const block of message.type === 'assistant' ? blocks : []) {
          if (block.type !== 'tool_use') continue
          const what = String(block.input?.command ?? block.input?.description ?? block.input?.file_path ?? '')
            .replace(/\s+/g, ' ')
            .slice(0, 300)
          // One put in the background is answered at once; the others are underway until their result comes.
          // The tool takes its time limit in milliseconds, and has one of its own where the model names none.
          const limit = typeof block.input?.timeout === 'number' ? block.input.timeout / 1000 : undefined
          told.began(`${block.name}: ${what}`, block.name === 'Bash' && block.id ? { id: block.id, text: what, limit } : undefined)
        }
        for (const block of message.type === 'user' ? blocks : []) {
          if (block.type === 'tool_result' && block.tool_use_id) told.ended(block.tool_use_id)
        }
        // Progress ticks that carry nothing to show.
        if (message.type === 'rate_limit_event' || message.subtype === 'thinking_tokens') return
        if (message.type === 'result') {
          result = elsewhere && price ? repriced(message as Result, price) : (message as Result)
          return void emit(task.id, stage, result)
        }
        emit(task.id, stage, message)
      },
      undefined,
      prompt.trim(),
    )
    return { exit, result }
  },

  /**
   * A continued session reports the cost of all its calls so far, so what the session had reported before is
   * taken off; that figure is kept with the task's checkout.
   */
  spent(task: Task, result: Result): number {
    const total = result.total_cost_usd ?? 0
    if (!result.session_id) return total
    const file = join(DATA, 'work', task.id, '.cost')
    // By session: a call with a session of its own (the recipe's) comes between the stages' calls, and must not
    // take the place of what their session had reported, or the next stage would count all of it again.
    let kept: Record<string, number> = {}
    try {
      const read = JSON.parse(readFileSync(file, 'utf8')) as { sessions?: Record<string, number>; session?: string; total?: number }
      // Written before the figures were kept by session: the one session it knew.
      kept = read.sessions ?? (read.session ? { [read.session]: read.total ?? 0 } : {})
    } catch {
      // The task's first call.
    }
    const before = kept[result.session_id] !== undefined && kept[result.session_id] <= total ? kept[result.session_id] : 0
    writeFileSync(file, JSON.stringify({ sessions: { ...kept, [result.session_id]: total } }))
    return total - before
  },
}
