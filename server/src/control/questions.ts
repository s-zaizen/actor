import { eventsAfter, getDiff, getTask } from './db.ts'
import { loadFactory } from './definition.ts'
import { emit, set } from './events.ts'
import { ask as askModel } from './models.ts'
import { forRepository } from '../core/factory.ts'
import { inLanguage, said } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { markdownOf } from '../core/report.ts'
import type { Filled } from '../core/report.ts'
import { sourceOf } from '../core/source.ts'

/**
 * A question the operator asks a task that waits for review. The server answers it from the task's record (the
 * request, what each stage reported, what was said, the changes), on the model the task's last stage ran on, in one
 * call without tools: no node, no container, and the task waits as it did. What the record does not say, the answer
 * says it does not know.
 */

/** As much of each part of the record as goes into the question. */
const MOST = { report: 8000, said: 2000, diff: 60000 }

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}\n[… ${text.length - most} more characters]` : text)

type Note = { type?: string; level?: string; text?: Localized; sections?: Filled[]; queued?: boolean; error?: boolean }

const FORM = {
  type: 'object',
  properties: { answer: { type: 'string', description: 'The answer, in Markdown, in the language of the question.' } },
  required: ['answer'],
  additionalProperties: false,
}

/** The task's record as the model reads it, with the question at its end. */
function asked(taskId: string, question: string): string {
  const task = getTask(taskId)!
  const reports = new Map<string, string>()
  const words: string[] = []
  for (const event of eventsAfter(taskId, 0)) {
    const data = event.data as Note
    if (data.type !== 'actor') continue
    const text = data.text === undefined ? '' : inLanguage(data.text, 'en')
    // A stage that ran again has its last report.
    if (data.level === 'report' && data.sections) reports.set(event.stage ?? '', `## ${text}\n\n${cut(markdownOf(data.sections), MOST.report)}`)
    if (data.level === 'feedback') words.push(`- The operator ${data.queued ? 'said while the work went on' : 'sent the task back'}: ${cut(text, MOST.said)}`)
    if (data.level === 'question') words.push(`- The operator asked: ${cut(text, MOST.said)}`)
    if (data.level === 'answer' && !data.error) words.push(`- You answered: ${cut(text, MOST.said)}`)
  }
  const diff = getDiff(taskId) ?? ''
  return [
    "You are the agent that did this task, and the operator is reviewing what it did. Answer the operator's question at the end from the task's record below: the request, what each stage reported, what was said, and the changes. You cannot open files or run commands now. Where the record does not say, say so and say how it could be found out; where the answer is that something should change, say so, and the operator sends the task back for it. Answer briefly, in Markdown, in the language of the question.",
    `# The request\n\n${[task.title, task.prompt].filter(Boolean).join('\n\n')}`,
    `# What the stages reported\n\n${[...reports.values()].join('\n\n') || 'Nothing yet.'}`,
    ...(words.length ? [`# What was said\n\n${words.join('\n')}`] : []),
    `# The changes\n\n${diff ? `\`\`\`diff\n${cut(diff, MOST.diff)}\n\`\`\`` : 'No file was changed.'}`,
    `# The question\n\n${question}`,
  ].join('\n\n')
}

/** The model and effort of the stage the task waits after, else of the last stage that ran: the task's own choice first. */
function modelOf(taskId: string): { model?: string; effort?: string } {
  const task = getTask(taskId)!
  const factory = forRepository(loadFactory(), task.repo)
  const last = task.stage ?? eventsAfter(taskId, 0).findLast(event => (event.data as Note).level === 'stage' && event.stage)?.stage
  const stage = factory.stages.find(entry => entry.id === last)
  return { model: task.model ?? stage?.model ?? factory.agent.model, effort: task.effort ?? stage?.effort ?? factory.agent.effort }
}

/** Answer a question to a task that waits for review. The answer, or why there is none, goes where the question went. */
export async function ask(taskId: string, question: string): Promise<void> {
  const place = getTask(taskId)?.stage ?? null
  emit(taskId, place, { type: 'actor', level: 'question', text: question })
  try {
    const { model, effort } = modelOf(taskId)
    const { output, cost } = await askModel<{ answer?: string }>(sourceOf(model), asked(taskId, question), FORM, { effort })
    if (cost) set(taskId, { cost_usd: getTask(taskId)!.cost_usd + cost })
    const answer = output.answer?.trim()
    emit(
      taskId,
      place,
      answer
        ? { type: 'actor', level: 'answer', text: answer }
        : { type: 'actor', level: 'answer', error: true, text: { ja: '答えが返ってきませんでした。', en: 'No answer came back.' } },
    )
  } catch (error) {
    emit(taskId, place, { type: 'actor', level: 'answer', error: true, text: said(error) })
  }
}
