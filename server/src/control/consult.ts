import { eventsAfter } from './db.ts'
import { loadFactory } from './definition.ts'
import type { TaskFlow } from './flows.ts'
import { ask } from './models.ts'
import { inLanguage } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import type { Filled } from '../core/report.ts'
import { sourceOf } from '../core/source.ts'

/**
 * The server's own question to a model: one call, without tools, over what the tasks left behind. Self Improvement
 * asks for proposals, the scorers for labels; both give the tasks' records as this file writes them.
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
 * One question to the model the definition names, or to `model`, without tools: the records go in, the form
 * `schema` describes comes out. How it is asked follows from where that model is asked (`models.ts`).
 */
export async function consult<T>(text: string, schema: object, onStart?: (end: () => void) => void, model?: string): Promise<{ output: T; cost?: number }> {
  const { agent } = loadFactory()
  // The definition's effort was chosen for the definition's model: another model is asked at its own.
  return ask<T>(sourceOf(model ?? agent.model), text, schema, { effort: model ? undefined : agent.effort, onStart })
}
