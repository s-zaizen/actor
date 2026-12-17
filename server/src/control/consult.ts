import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { eventsAfter } from './db.ts'
import { loadFactory } from './definition.ts'
import type { TaskFlow } from './flows.ts'
import { claudeToken, openrouterKey } from '../core/credentials.ts'
import { run } from '../core/exec.ts'
import { inLanguage, Problem } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { AGAIN, openRouter, parts } from '../core/openrouter.ts'
import { DATA } from '../core/paths.ts'
import type { Filled } from '../core/report.ts'
import { sourceOf } from '../core/source.ts'

/**
 * The server's own Claude Code: one call, without tools, over what the tasks left behind. Self Improvement asks it
 * for proposals, the scorers for labels; both give it the tasks' records as this file writes them.
 */

/** A text cut to `most` characters, with a mark where it was cut. */
export const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}…` : text)
const plain = (text: Localized | undefined) => (text === undefined ? '' : inLanguage(text, 'en'))

type Note = { type?: string; level?: string; text?: Localized; sections?: Filled[] }

/** What a stage's report said, without the lists of files: the passages, the points, and the checks that did not pass. */
function reported(sections: Filled[]): string[] {
  const lines: string[] = []
  for (const section of sections) {
    const title = plain(section.title)
    if (section.type === 'text' && plain(section.value).trim()) lines.push(`${title}: ${cut(plain(section.value), 400)}`)
    if (section.type === 'list') for (const entry of section.value.slice(0, 6)) lines.push(`${title}: ${cut(plain(entry), 300)}`)
    if (section.type === 'checks') {
      for (const check of section.value.filter(check => check.result !== 'passed').slice(0, 6))
        lines.push(`${title} (${check.result}): ${cut(check.command, 120)} — ${cut(plain(check.detail), 240)}`)
    }
  }
  return lines
}

/** What one task left behind, as far as it says something about the factory. */
export function taskRecord(flow: TaskFlow): string {
  const feedback: string[] = []
  const errors: string[] = []
  const reports = new Map<string, string[]>()
  for (const event of eventsAfter(flow.id, 0)) {
    const data = event.data as Note
    if (data.type !== 'actor') continue
    if (data.level === 'feedback') feedback.push(cut(plain(data.text), 800))
    if (data.level === 'error') errors.push(cut(plain(data.text), 400))
    // A stage that ran again has its last report.
    if (data.level === 'report' && event.stage && data.sections) reports.set(event.stage, reported(data.sections))
  }
  const minutes = (seconds: number) => `${Math.round(seconds / 60)} min`
  return [
    `### ${flow.id} — ${cut(flow.title, 160)}`,
    `repository ${flow.repo}; outcome ${flow.outcome}; cost $${flow.cost.toFixed(2)} ($${flow.rework.toFixed(2)} of it after the first review); at work ${minutes(flow.worked)}; waited for the operator ${minutes(flow.waited)}; sent back ${flow.sendBacks} times`,
    ...feedback.map(text => `The operator said: ${text}`),
    ...errors.slice(-3).map(text => `Error: ${text}`),
    ...[...reports.entries()].flatMap(([stage, lines]) => lines.map(line => `[${stage}] ${line}`)),
  ].join('\n')
}

/**
 * The operator's own model, asked once over its API: the only tool it has is the form, and it has to call it.
 * No agent is needed for a call without tools, so none is started.
 */
async function ask<T>(local: { url: string; model: string }, text: string, schema: object, onStart?: (end: () => void) => void): Promise<{ output: T }> {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), 15 * 60_000)
  onStart?.(() => stop.abort())
  const failed = (why: string) =>
    new Problem({
      ja: `モデル（${local.model}）が答えを返しませんでした: ${cut(why, 600)}`,
      en: `The model (${local.model}) returned no answer: ${cut(why, 600)}`,
    })
  try {
    const response = await fetch(`${local.url}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', 'x-api-key': 'local' },
      body: JSON.stringify({
        model: local.model,
        max_tokens: 16_000,
        messages: [{ role: 'user', content: text }],
        tools: [{ name: 'answer', description: 'Hand in the answer in this form.', input_schema: schema }],
        tool_choice: { type: 'tool', name: 'answer' },
      }),
      signal: stop.signal,
    })
    const body = await response.text()
    if (!response.ok) throw failed(`HTTP ${response.status} ${body}`)
    const { content = [] } = JSON.parse(body) as { content?: { type?: string; input?: T }[] }
    const output = content.find(block => block.type === 'tool_use')?.input
    if (!output) throw failed(body)
    return { output }
  } catch (cause) {
    throw cause instanceof Problem ? cause : failed((cause as Error).message)
  } finally {
    clearTimeout(timer)
  }
}

/** One of OpenRouter's models, asked once through OpenRouter's SDK: as with the operator's own, the only tool it has is the form. */
async function askRouted<T>(name: string, text: string, schema: object, onStart?: (end: () => void) => void): Promise<{ output: T; cost?: number }> {
  const { id, provider } = parts(name)
  const failed = (why: string) =>
    new Problem({
      ja: `OpenRouter のモデル（${name}）が答えを返しませんでした: ${cut(why, 600)}`,
      en: `OpenRouter's model (${name}) returned no answer: ${cut(why, 600)}`,
    })
  if (!openrouterKey())
    throw new Problem({
      ja: 'OpenRouter の API キーがありません。工場の設定で保存してください。',
      en: 'There is no key for OpenRouter. Save one in the factory settings.',
    })
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), 15 * 60_000)
  onStart?.(() => stop.abort())
  try {
    const answer = await openRouter().chat.send(
      {
        chatRequest: {
          model: id,
          // The provider chosen for the model, and no other in its place.
          ...(provider ? { provider: { only: [provider], allowFallbacks: false } } : {}),
          maxTokens: 16_000,
          messages: [{ role: 'user', content: text }],
          tools: [
            { type: 'function', function: { name: 'answer', description: 'Hand in the answer in this form.', parameters: schema as Record<string, unknown> } },
          ],
          toolChoice: { type: 'function', function: { name: 'answer' } },
        },
      },
      { signal: stop.signal, ...AGAIN },
    )
    const handed = answer.choices[0]?.message.toolCalls?.[0]?.function.arguments
    if (!handed) throw failed(JSON.stringify(answer.choices[0]?.message ?? null))
    return { output: JSON.parse(handed) as T, cost: answer.usage?.cost ?? undefined }
  } catch (cause) {
    throw cause instanceof Problem ? cause : failed((cause as Error).message)
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Claude Code, once, without tools: the records go in, the form `schema` describes comes out. The operator's own
 * model and OpenRouter's are asked directly.
 */
export async function consult<T>(text: string, schema: object, onStart?: (end: () => void) => void): Promise<{ output: T; cost?: number }> {
  const { agent } = loadFactory()
  const source = sourceOf(agent.model)
  if (source.kind === 'own') return ask<T>(source, text, schema, onStart)
  if (source.kind === 'openrouter') return askRouted<T>(source.name, text, schema, onStart)
  const token = claudeToken()
  if (!token)
    throw new Problem({ ja: 'Claude が未接続です。工場の設定で接続してください。', en: 'Claude is not connected. Connect it in the factory settings.' })
  // A folder of its own as home and as the place it starts in: it has nothing to read there, and keeps its own files there.
  const home = join(DATA, 'improve')
  mkdirSync(home, { recursive: true })
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => /^(PATH|LANG|LC_ALL|TZ|NODE_EXTRA_CA_CERTS|(HTTPS?|NO|ALL)_PROXY)$/i.test(name)),
  )
  let timer: ReturnType<typeof setTimeout> | undefined
  const result = await run(
    'claude',
    [
      '-p',
      '--output-format',
      'json',
      '--json-schema',
      JSON.stringify(schema),
      '--tools',
      '',
      ...(agent.model ? ['--model', agent.model] : []),
      ...(agent.effort ? ['--effort', agent.effort] : []),
    ],
    {
      cwd: home,
      env: { ...env, HOME: home, CLAUDE_CODE_OAUTH_TOKEN: token },
      input: text,
      onSpawn: child => {
        timer = setTimeout(() => child.kill('SIGKILL'), 15 * 60_000)
        onStart?.(() => child.kill('SIGKILL'))
      },
    },
  ).catch(cause => {
    throw (cause as NodeJS.ErrnoException).code === 'ENOENT'
      ? new Problem({ ja: 'このサーバーに Claude Code（claude コマンド）がありません。', en: 'This server has no Claude Code (the claude command).' })
      : cause
  })
  clearTimeout(timer)
  let answer: { is_error?: boolean; result?: string; structured_output?: T; total_cost_usd?: number } | undefined
  try {
    answer = JSON.parse(result.stdout)
  } catch {
    // Said below, with what it printed instead.
  }
  if (!answer?.structured_output || answer.is_error) {
    const tail = cut((answer?.result ?? (result.stderr.trim() || result.stdout.trim())).trim(), 600)
    throw new Problem({
      ja: `Claude Code が答えを返しませんでした（終了コード ${result.code}）: ${tail}`,
      en: `Claude Code returned no answer (exit ${result.code}): ${tail}`,
    })
  }
  return { output: answer.structured_output, cost: answer.total_cost_usd }
}
