import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Factory } from '../core/factory.ts'
import { Problem } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { openrouterKey } from '../core/credentials.ts'
import { listed } from '../core/openrouter.ts'
import { DATA } from '../core/paths.ts'
import { knownLine } from '../core/recipe.ts'
import type { Recipe } from '../core/recipe.ts'
import { sourceOf } from '../core/source.ts'
import type { Task } from '../core/task.ts'
import { devcontainer } from './devcontainer.ts'
import { TOOLS_PATH, toolsNow } from './equip.ts'
import { memoryFacts } from './memory.ts'
import { children, emit, filled, getTask, limits, operatorEnv, pool, set, stopped, underway } from './job.ts'
import { onOpenRouter, own as ownProvider, pi } from './pi.ts'

/**
 * A Claude Code call in the task's environment, and what it is told about
 * that environment. A call whose model is the operator's own, or one of
 * OpenRouter's, is pi's to make (`pi.ts`), and comes back in the same shape.
 */

interface ClaudeResult {
  type: 'result'
  is_error?: boolean
  result?: string
  /** The final answer as the form asked for with `--json-schema`. */
  structured_output?: Record<string, unknown>
  total_cost_usd?: number
  session_id?: string
}

/**
 * One `claude -p` call in the task's environment; its stream becomes the task's
 * events under `stage`. `session` continues the task's own Claude Code session
 * and remembers a new one; without it the call stands alone. `minutes` is how long the call may take:
 * past it the call is ended, and the error it throws carries `limit`.
 */
export async function claude(
  task: Task,
  factory: Factory,
  stage: string,
  prompt: string,
  options: { session: boolean; recipe?: Recipe; schema?: object; minutes?: number },
): Promise<ClaudeResult> {
  const sessionId = options.session ? getTask(task.id)?.session_id : undefined
  // The task's own choice comes before the stage's, and the stage's before the definition's.
  const own = factory.stages.find(entry => entry.id === stage)
  const model = task.model ?? own?.model ?? factory.agent.model
  const effort = task.effort ?? own?.effort ?? factory.agent.effort
  // The operator's own model and OpenRouter's are asked by pi, not by Claude Code: the Claude account has no part in such a call.
  const source = sourceOf(model)
  if (source.kind === 'openrouter' && !openrouterKey())
    throw new Problem({
      ja: `${model} は OpenRouter のモデルです。工場の設定で OpenRouter の API キーを保存してください。`,
      en: `${model} is one of OpenRouter's models. Save a key for OpenRouter in the factory settings.`,
    })
  const through = source.kind === 'own' ? ownProvider(source) : source.kind === 'openrouter' ? onOpenRouter(await listed(source.name)) : undefined
  const briefing = options.recipe && describe(task, options.recipe)
  let result: ClaudeResult | undefined
  const began = Date.now()
  /** The last tool call Claude Code made, and when: what was going on if the run ends without a word. */
  let lastCall: { at: number; text: string } | undefined
  // A command the run before never heard back from ended with that run.
  underway.clear()
  let overran = false
  // Ended the way the operator's "stop" ends it.
  const timer = options.minutes
    ? setTimeout(() => {
        overran = true
        children.get(task.id)?.kill('SIGTERM')
      }, options.minutes * 60_000)
    : undefined
  const asked = through
    ? await pi(task, stage, prompt, {
        model: through,
        effort,
        briefing,
        session: options.session,
        schema: options.schema,
        env: remoteEnv(task, options.recipe?.env),
        onCall: text => (lastCall = { at: Date.now(), text }),
        onSpent: cost => set(task.id, { cost_usd: getTask(task.id)!.cost_usd + cost }),
      }).finally(() => clearTimeout(timer))
    : undefined
  if (asked) result = asked.result
  const exit =
    asked?.exit ??
    (await devcontainer(
      task,
      'exec',
      [
        ...remoteEnv(task, options.recipe?.env),
        ...(factory.agent.subagents ? ['--remote-env', `CLAUDE_CODE_SUBAGENT_MODEL=${factory.agent.subagents}`] : []),
        'bash',
        '-lc',
        `export PATH="$HOME/.local/bin:${TOOLS_PATH}:$PATH"; exec claude "$@"`,
        'claude',
        '-p',
        prompt.trim(),
        '--output-format',
        'stream-json',
        '--verbose',
        // The environment is the sandbox: nobody is there to answer a permission prompt.
        '--dangerously-skip-permissions',
        ...(model ? ['--model', model] : []),
        ...(effort ? ['--effort', effort] : []),
        ...(briefing ? ['--append-system-prompt', briefing] : []),
        ...(options.schema ? ['--json-schema', JSON.stringify(options.schema)] : []),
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
        if (options.session && message.type === 'system' && message.subtype === 'init' && message.session_id) {
          set(task.id, { session_id: message.session_id })
        }
        const blocks = Array.isArray(message.message?.content) ? message.message.content : []
        for (const block of message.type === 'assistant' ? blocks : []) {
          if (block.type !== 'tool_use') continue
          const what = String(block.input?.command ?? block.input?.description ?? block.input?.file_path ?? '')
            .replace(/\s+/g, ' ')
            .slice(0, 300)
          lastCall = { at: Date.now(), text: `${block.name}: ${what}` }
          // One put in the background is answered at once; the others are underway until their result comes.
          if (block.name === 'Bash' && block.id) {
            const limit = typeof block.input?.timeout === 'number' ? block.input.timeout / 1000 : undefined
            underway.set(block.id, { text: what, since: Date.now(), limit })
          }
        }
        for (const block of message.type === 'user' ? blocks : []) {
          if (block.type === 'tool_result' && block.tool_use_id) underway.delete(block.tool_use_id)
        }
        // Progress ticks that carry nothing to show.
        if (message.type === 'rate_limit_event' || message.subtype === 'thinking_tokens') return
        if (message.type === 'result') result = message as ClaudeResult
        emit(task.id, stage, message)
      },
    ))
  clearTimeout(timer)
  if (stopped.has(task.id)) throw new Error('Stopped.')
  if (overran) {
    const last = lastCall ? `\n${lastCall.text}` : ''
    throw Object.assign(
      new Problem({
        ja: `${through ? 'pi' : 'Claude Code'} が ${options.minutes} 分たっても終わらなかったので、止めました。${last && `最後のツール呼び出し:${last}`}`,
        en: `${through ? 'pi' : 'Claude Code'} was ended: it had not finished after ${options.minutes} minutes.${last && ` Its last tool call:${last}`}`,
      }),
      { limit: true },
    )
  }
  if (!result) throw new Problem(await postMortem(task, exit, began, lastCall, through ? 'pi' : 'Claude Code'))
  // What pi's answers cost is counted as they come; Claude Code's result says what its session cost so far.
  if (!through) set(task.id, { cost_usd: getTask(task.id)!.cost_usd + spent(task, result) })
  if (result.is_error) throw new Error(result.result || `${through ? 'pi' : 'Claude Code'} reported an error.`)
  return result
}

const SIGNALS: Record<number, string> = { 1: 'SIGHUP', 2: 'SIGINT', 9: 'SIGKILL', 15: 'SIGTERM' }

/**
 * What can be known about a run that ended without a result: how it exited, what memory its containers held,
 * and what it was doing. Claude Code says nothing when it is killed, so this is all the operator gets.
 */
async function postMortem(
  task: Task,
  exit: { code: number | null; stderr: string },
  began: number,
  lastCall?: { at: number; text: string },
  agent = 'Claude Code',
): Promise<Localized> {
  const signal = exit.code !== null && exit.code > 128 ? (SIGNALS[exit.code - 128] ?? `signal ${exit.code - 128}`) : undefined
  const memory = await memoryFacts(task).catch(() => ({ peak: null, limit: null, kills: 0 }))
  const gib = (value: number | null) => (value === null ? '?' : value.toFixed(1))
  const minutes = Math.round((Date.now() - began) / 60_000)
  const ago = lastCall ? Math.round((Date.now() - lastCall.at) / 1000) : 0
  const lines = (language: 'ja' | 'en') =>
    [
      language === 'ja'
        ? `${agent} が結果を出さずに終わりました（exit ${exit.code}${signal ? `、${signal} で止められた` : ''}。開始から ${minutes} 分）。`
        : `${agent} ended without a result (exit ${exit.code}${signal ? `, ended by ${signal}` : ''}; ${minutes} min after it started).`,
      language === 'ja'
        ? `メモリ: コンテナのピーク ${gib(memory.peak)} GiB、上限 ${gib(memory.limit)} GiB。メモリ不足でカーネルが止めたプロセスは ${memory.kills} 個${memory.kills === 0 && signal === 'SIGKILL' ? '。メモリが原因ではなく、環境の中の何かがプロセスを止めた可能性が高い' : ''}。`
        : `Memory: the containers peaked at ${gib(memory.peak)} GiB of a ${gib(memory.limit)} GiB limit; the kernel ended ${memory.kills} process(es) for want of memory${memory.kills === 0 && signal === 'SIGKILL' ? ', so memory is not the cause and something inside the environment most likely ended the process' : ''}.`,
      ...(lastCall ? [language === 'ja' ? `最後のツール呼び出し（${ago} 秒前）: ${lastCall.text}` : `Last tool call (${ago} s before): ${lastCall.text}`] : []),
      ...(exit.stderr.trim() ? [exit.stderr.trim().slice(-2000)] : []),
    ].join('\n')
  return { ja: lines('ja'), en: lines('en') }
}

/**
 * What one call cost. A continued session reports the cost of all its calls so far, so what the
 * session had reported before is taken off; that figure is kept with the task's checkout.
 */
function spent(task: Task, result: ClaudeResult): number {
  const total = result.total_cost_usd ?? 0
  if (!result.session_id) return total
  const file = join(DATA, 'work', task.id, '.cost')
  let before = 0
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')) as { session: string; total: number }
    if (kept.session === result.session_id && kept.total <= total) before = kept.total
  } catch {
    // The session's first call.
  }
  writeFileSync(file, JSON.stringify({ session: result.session_id, total }))
  return total - before
}

/** A recipe's variables as `devcontainer exec` flags. */
export const remoteEnv = (task: Task, env: Record<string, string> = {}) =>
  Object.entries(env).flatMap(([name, value]) => ['--remote-env', `${name}=${filled(task, value)}`])

/** What the environment holds and how the project is checked, told to Claude Code in every stage. */
function describe(task: Task, recipe: Recipe): string | undefined {
  const lines: string[] = []
  if (recipe.services.length) {
    lines.push('These run on the same network. Connect to each with its name as the host name, not with localhost.')
    for (const service of recipe.services) {
      lines.push(`- ${service.name}${service.port ? `:${service.port}` : ''} (${service.repository ?? service.image})`)
    }
  }
  if (limits) {
    const memory = pool ? `at most ${pool.ceiling} GiB per container (estimated at ${limits.memory} GiB)` : `${limits.memory} GiB per container`
    // The CPUs are a weight (`containers.ts`). Told as a limit, a stage alone on its node holds itself to a part of it.
    lines.push(
      `This environment has ${memory} of memory, and a process that goes past it is ended. Its CPU is a share and no limit: about ${limits.cpus} cores while other tasks keep the node busy, and every core of the node while they do not. \`nproc\` and \`free\` show the whole node, so set yourself how many jobs builds and tests run at once, by the memory. Commands that do not depend on each other may run at the same time.`,
    )
  }
  // The agent waits for a command as long as the command's limit lets it, and the model is the one who sets that.
  lines.push(
    'Give a command a time limit that fits it, a few times what it should take: one that waits for something that never comes holds the stage until its limit. When a command is ended at its limit, find out what it waited for before you run it again.',
  )
  const env = Object.keys(recipe.env)
  if (env.length) lines.push(`The environment variables that say where things are, and the like, are set: ${env.join(' ')}`)
  if (recipe.setup.length) lines.push("The project's setup has been run:", ...recipe.setup.map(command => `- ${command}`))
  if (recipe.caches.length)
    lines.push(`These folders are caches shared with the other tasks of this repository. Do not delete them: ${recipe.caches.join(' ')}`)
  if (recipe.checks.length) {
    lines.push(
      'These are the tests and checks the project defines. When verifying, run the ones the change touches and report how they went:',
      ...recipe.checks.map(command => `- ${command}`),
    )
  }
  const given = operatorEnv.get(task.id) ?? {}
  const unset = recipe.secrets.filter(secret => !(secret.name in given))
  if (unset.length)
    lines.push('These values are not set, so what depends on them cannot be checked:', ...unset.map(secret => `- ${secret.name}: ${secret.description}`))
  if (recipe.missing.length) lines.push('These could not be set up:', ...recipe.missing.map(entry => `- ${entry}`))
  if (recipe.known.length) {
    lines.push(
      "Earlier tasks saw these checks fail on the unchanged code. The same failure is not the change's doing: do not chase its cause, and report it as a failure from before.",
      ...recipe.known.map(entry => `- ${knownLine(entry)}`),
    )
  }
  // A failure taken for an old one on a guess is found late: by a later stage, which runs the checks again, or by the operator.
  lines.push(
    `${recipe.known.length ? 'Any other failure' : 'No check is known to fail on the unchanged code. A failure'} counts as the change's doing until you have seen the same check fail the same way without the change: set the change aside (a stash will do), run the check, and bring the change back. A second checkout lacks what the setup installed, so a run there shows nothing. That the failing file is one the change did not touch shows nothing either: it may need what the change took away.`,
  )
  if (recipe.notes) lines.push(recipe.notes)
  for (const tool of toolsNow) lines.push(tool.briefing)
  lines.push(
    `What is said above comes from the recipe in \`${RECIPE_FILE}\` (git ignores it). When you find in your work that the recipe differs from what is there, correct that file: for example, when something listed as not set up works, a check does not run as written, or a setting is lacking. Add each check you found to fail on the unchanged code (the base commit) to \`known\`, one entry at a time, as \`{ "command": the command you ran, "failure": what fails and how many, "cause": the cause as far as it is known, else empty, "commit": the commit you checked }\` (each field a sentence at most; an older entry of one line may stay as it is). Write what you corrected and why, a line each, under \`changes\` at the top. Correct only what you have seen, never on a guess. A corrected recipe is used by later tasks once the operator has looked at it; the environment of this task does not change.`,
  )
  return ['About this environment (from actor)', ...lines].join('\n')
}

/** Where the recipe lies in the clone, for the stages to read and to correct. */
export const RECIPE_FILE = '.actor/environment.json'
