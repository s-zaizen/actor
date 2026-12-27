import { accountProblem } from '../core/account.ts'
import type { Factory } from '../core/factory.ts'
import { Problem } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import type { Recipe } from '../core/recipe.ts'
import { harnessOf } from '../core/credentials.ts'
import type { Harness } from '../core/credentials.ts'
import { harnessFits, sourceOf } from '../core/source.ts'
import type { ModelSource } from '../core/source.ts'
import type { Result } from '../core/stream.ts'
import type { Task } from '../core/task.ts'
import { briefing } from './briefing.ts'
import { claudeCode } from './claude.ts'
import { codex } from './codex.ts'
import { children, filled, getTask, set, stopped, underway } from './job.ts'
import { memoryFacts } from './memory.ts'
import { pi } from './pi.ts'

/**
 * A call of a coding agent in the task's environment: a stage, or the writing of a recipe. Which agent makes it
 * follows from where the model is asked: Claude Code runs Claude's (`claude.ts`), and the operator's own and
 * OpenRouter's are run by the agent the operator chose for each, pi (`pi.ts`) unless it was Claude Code (or Codex,
 * `codex.ts`, for OpenRouter). What an agent has to be for actor is `Agent`. Everything else about a call is the same
 * whichever agent makes it, and is done here: what it is told of the environment, how long it may take, what is
 * known of the commands it runs, what it cost, and what is said when it ends without a word.
 */

/** What an agent is given for one call. */
export interface Call {
  /** Where the model is asked, and by what name. */
  source: ModelSource
  effort?: string
  /** The model the agent's own subagents run on, for an agent that has subagents. */
  subagents?: string
  /** What is told about the environment, beside the agent's own instructions. */
  briefing?: string
  /** Whether the call goes on in the task's own conversation; without it the call stands alone. */
  session: boolean
  /** The report form the call is to end with. */
  schema?: object
  /** Environment for the call, as `devcontainer exec` flags. */
  env: string[]
}

/** What an agent tells of a call while it runs. */
export interface Told {
  /**
   * A tool call began; `text` is how the operator is told of it. A command comes with the ID of its call and, where
   * that is known, its time limit in seconds: it is underway until `ended` is told of that ID.
   */
  began(text: string, command?: { id: string; text: string; limit?: number }): void
  ended(id: string): void
  /** What an answer of the model cost, in USD, from an agent that knows it answer by answer. */
  spent(cost: number): void
}

/** How a call ended: how the agent's process exited and, when the agent came to an end of its own, its result. */
export interface Ran {
  exit: { code: number | null; stderr: string }
  result?: Result
}

/**
 * A coding agent as actor uses one. It runs in the task's environment on the model the call names, and its
 * stream becomes the task's events under `stage`, in the shapes of `core/stream.ts`.
 */
export interface Agent {
  /** What the operator is told it is. */
  name: string
  run(task: Task, stage: string, prompt: string, call: Call, told: Told): Promise<Ran>
  /** What a call that came to its end cost, in USD, for an agent that says so with its result and not answer by answer. */
  spent?(task: Task, result: Result): number
}

/**
 * The agent that runs a call on a model asked there. Claude's models are Claude Code's. The operator's own and
 * OpenRouter's are pi's, or Claude Code's pointed at that place where the operator chose it for the place, or for
 * OpenRouter Codex's (it asks only through the Responses API, which the operator's own model does not have); the
 * Claude account has no part in such a call either way. A model of OpenRouter's held to one provider stays pi's:
 * neither Claude Code nor Codex has a way to say which provider is to serve it.
 */
function agentFor(source: ModelSource, harness?: Harness): Agent {
  // The one the definition names where it can run the model, else the one the connections chose for the place.
  const named = harness && harnessFits(source, harness) ? harness : undefined
  switch (source.kind) {
    case 'claude':
      return claudeCode
    case 'own':
      return (named ?? harnessOf('own')) === 'claude-code' ? claudeCode : pi
    case 'openrouter': {
      const chosen = named ?? (source.provider ? 'pi' : harnessOf('openrouter'))
      return chosen === 'claude-code' ? claudeCode : chosen === 'codex' ? codex : pi
    }
  }
}

/**
 * What a call of a stage is made with: where its model is asked, with what effort, and by which agent. The
 * task's own choice comes before the stage's, and the stage's before the definition's.
 */
function chosen(task: Task, factory: Factory, stage: string): { source: ModelSource; effort?: string; agent: Agent } {
  const own = factory.stages.find(entry => entry.id === stage)
  const source = sourceOf(task.model ?? own?.model ?? factory.agent.model)
  return { source, effort: task.effort ?? own?.effort ?? factory.agent.effort, agent: agentFor(source, own?.harness ?? factory.agent.harness) }
}

/** The agent that makes a stage's calls, by the name the operator is told. */
export const agentName = (task: Task, factory: Factory, stage: string): string => chosen(task, factory, stage).agent.name

/**
 * One call in the task's environment; its stream becomes the task's events under `stage`. `session` continues the
 * task's own conversation with the agent and remembers a new one; without it the call stands alone. `minutes` is
 * how long the call may take: past it the call is ended, and the error it throws carries `limit`. A call the
 * place refused for its account (`core/account.ts`) throws an error that carries `refused`, the kind of place.
 */
export async function call(
  task: Task,
  factory: Factory,
  stage: string,
  prompt: string,
  options: { session: boolean; recipe?: Recipe; schema?: object; minutes?: number },
): Promise<Result> {
  // Stopped while no command of the task was running (a clone, a wait for another task's lock): the flag was set
  // and there was nothing to end. The agent is not started for a task that was told to stop.
  if (stopped.has(task.id)) throw new Error('Stopped.')
  const { source, effort, agent } = chosen(task, factory, stage)
  const began = Date.now()
  /** The last tool call the agent made, and when: what was going on if the run ends without a word. */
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
  const { exit, result } = await agent
    .run(
      task,
      stage,
      prompt,
      {
        source,
        effort,
        subagents: factory.agent.subagents,
        briefing: options.recipe && briefing(task, options.recipe),
        session: options.session,
        schema: options.schema,
        env: remoteEnv(task, options.recipe?.env),
      },
      {
        began(text, command) {
          lastCall = { at: Date.now(), text }
          if (command) underway.set(command.id, { text: command.text, since: Date.now(), limit: command.limit })
        },
        ended: id => void underway.delete(id),
        spent: cost => void set(task.id, { cost_usd: getTask(task.id)!.cost_usd + cost }),
      },
    )
    .finally(() => clearTimeout(timer))
  if (stopped.has(task.id)) throw new Error('Stopped.')
  if (overran) {
    const last = lastCall ? `\n${lastCall.text}` : ''
    throw Object.assign(
      new Problem({
        ja: `${agent.name} が ${options.minutes} 分たっても終わらなかったので、止めました。${last && `最後のツール呼び出し:${last}`}`,
        en: `${agent.name} was ended: it had not finished after ${options.minutes} minutes.${last && ` Its last tool call:${last}`}`,
      }),
      { limit: true },
    )
  }
  if (!result) throw new Problem(await postMortem(task, exit, began, lastCall, agent.name))
  // What an agent told of each answer is counted already; the other kind says with its result what the call cost.
  if (agent.spent) set(task.id, { cost_usd: getTask(task.id)!.cost_usd + agent.spent(task, result) })
  if (result.is_error) {
    const said = result.result || `${agent.name} reported an error.`
    // Refused for the account the call was made with: the run ends, and says where, so that the task waits.
    throw accountProblem(said) ? Object.assign(new Error(said), { refused: source.kind }) : new Error(said)
  }
  return result
}

const SIGNALS: Record<number, string> = { 1: 'SIGHUP', 2: 'SIGINT', 9: 'SIGKILL', 15: 'SIGTERM' }

/**
 * What can be known about a run that ended without a result: how it exited, what memory its containers held,
 * and what it was doing. An agent says nothing when it is killed, so this is all the operator gets.
 */
async function postMortem(
  task: Task,
  exit: { code: number | null; stderr: string },
  began: number,
  lastCall: { at: number; text: string } | undefined,
  agent: string,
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

/** A recipe's variables as `devcontainer exec` flags. */
export const remoteEnv = (task: Task, env: Record<string, string> = {}) =>
  Object.entries(env).flatMap(([name, value]) => ['--remote-env', `${name}=${filled(task, value)}`])
