import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ATTACHMENTS, attachmentsOf } from '../core/attachments.ts'
import { branchRuleOf, templateOf, titleRuleOf } from '../core/factory.ts'
import type { Factory, Stage } from '../core/factory.ts'
import { END, GATE, SKIP, gateInstructions, mayEnd, nextOf, skipInstructions } from '../core/flow.ts'
import { Problem, inLanguage } from '../core/i18n.ts'
import { DATA } from '../core/paths.ts'
import { logInstructions } from '../core/log.ts'
import type { Recipe } from '../core/recipe.ts'
import { fill, formsOf, markdownOf } from '../core/report.ts'
import type { Task } from '../core/task.ts'
import { PULL_REQUEST, fillTemplate } from '../core/template.ts'
import { agentName, call } from './call.ts'
import { conclude, emit, getTask, note, set, workDir } from './job.ts'
import { sendShots } from './shots.ts'
import { takeSpend } from './spend.ts'

/**
 * One stage of a task: the prompt it is given, and what is made of its
 * answer.
 */

/** Bring the files handed over with the request into the clone, where the environment sees them. Git there ignores `.actor/`. */
export async function fetchAttachments(task: Task): Promise<void> {
  const attachments = attachmentsOf(task)
  const missing = attachments.filter(attachment => !existsSync(join(workDir(task), ATTACHMENTS, attachment.path)))
  if (!missing.length) return
  const server = process.env.ACTOR_SERVER
  if (!server) {
    throw new Problem({
      ja: '添付ファイルを取りに行く先（ACTOR_SERVER）が分かりません。ノードのエージェントを新しいイメージで入れ直してください。',
      en: "Where to fetch the attachments from (ACTOR_SERVER) is not known. Set the node's agent up again from a new image.",
    })
  }
  note(task.id, 'prepare', { ja: `添付ファイルを受け取っています（${missing.length} 件）`, en: `Fetching the attachments (${missing.length})` })
  for (const attachment of missing) {
    const response = await fetch(`${server}/agent/attachments/${task.id}?path=${encodeURIComponent(attachment.path)}`, {
      headers: { authorization: `Bearer ${process.env.ACTOR_NODE_KEY ?? ''}` },
      signal: AbortSignal.timeout(300_000),
    })
    if (!response.ok)
      throw new Problem({
        ja: `添付ファイル ${attachment.path} を受け取れませんでした（HTTP ${response.status}）。`,
        en: `The attachment ${attachment.path} could not be fetched (HTTP ${response.status}).`,
      })
    const file = join(workDir(task), ATTACHMENTS, attachment.path)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, new Uint8Array(await response.arrayBuffer()))
  }
}

/** The request as Claude Code reads it: its title and text, and where the files that came with it are. */
function requestOf(task: Task): string {
  const attachments = attachmentsOf(task)
  const files = attachments.length
    ? [
        `## Files from the operator`,
        `The operator attached these files to the request. They are in \`${ATTACHMENTS}/\` in the repository's folder. Git ignores that folder, so a file the change needs has to be copied to its place in the repository.`,
        ...attachments.map(attachment => `- ${ATTACHMENTS}/${attachment.path} (${attachment.size} bytes)`),
      ].join('\n')
    : ''
  return [task.title, task.prompt, files].filter(Boolean).join('\n\n').trim()
}

/** Whether the operator asked for the task to wait after this stage. A stage that only leads to review waits there anyway. */
const heldAt = (task: Task, factory: Factory, stage: Stage) => stage.id === task.hold && nextOf(factory.stages, stage, false) !== END

/** Where the task goes on once it is let go from the stage it waits after, kept beside its checkout for the run that does so. */
const nextFile = (task: Task) => join(DATA, 'work', task.id, '.next')

/** The agents that have had the task's conversation so far, by the names the operator is told; kept beside its checkout. */
const agentsFile = (task: Task) => join(DATA, 'work', task.id, '.agents')

function conversed(task: Task): string[] {
  try {
    return JSON.parse(readFileSync(agentsFile(task), 'utf8')) as string[]
  } catch {
    return []
  }
}

/** What each stage reported the last time it ran, kept beside the checkout for a stage that comes to the task with another agent. */
const reportFile = (task: Task, stage: string) => join(DATA, 'work', task.id, '.reports', `${stage}.md`)

export function keepReport(task: Task, stage: Stage, text: string): void {
  mkdirSync(dirname(reportFile(task, stage.id)), { recursive: true })
  writeFileSync(reportFile(task, stage.id), text)
}

/** The reports of the stages before this one, in the order of the line, for an agent that has not been in the conversation. */
function reportsBefore(task: Task, factory: Factory, stage: Stage): string {
  const before = factory.stages.slice(
    0,
    factory.stages.findIndex(entry => entry.id === stage.id),
  )
  const reports = before.flatMap(entry => {
    const file = reportFile(task, entry.id)
    return existsSync(file) ? [`### ${inLanguage(entry.title, 'en')}\n\n${readFileSync(file, 'utf8').trim()}`] : []
  })
  return reports.length
    ? `\n\n# What the stages before this one reported\n\nThe stages before this one ran with another agent, and their conversation is not yours. This is what each of them reported:\n\n${reports.join('\n\n')}`
    : ''
}

export function rememberNext(task: Task, stage: Stage, next: string): void {
  writeFileSync(nextFile(task), JSON.stringify({ stage: stage.id, next }))
}

/** The stage a task goes on with once the operator let it go on from `after`: the one after it, or the one behind that when `after` skipped it. */
export function nextAfter(task: Task, factory: Factory, after: string): Stage | undefined {
  const stage = factory.stages.find(entry => entry.id === after)
  if (!stage) return undefined
  let next = nextOf(factory.stages, stage, false)
  try {
    const kept = JSON.parse(readFileSync(nextFile(task), 'utf8')) as { stage: string; next: string }
    if (kept.stage === after && kept.next === nextOf(factory.stages, stage, true)) next = kept.next
  } catch {
    // Held before stages could be skipped: the next stage of the line.
  }
  return factory.stages.find(entry => entry.id === next)
}

/** A stage's run: the task after it, where it goes next (`END` for the review), and whether it waits for the operator first. */
export interface Ran {
  task: Task
  next: string
  held: boolean
}

export async function runStage(task: Task, factory: Factory, stage: Stage, feedback: string, recipe: Recipe): Promise<Ran> {
  set(task.id, { status: 'running', stage: stage.id })
  let prompt = stage.prompt.replaceAll('{{task}}', requestOf(task)).replaceAll('{{feedback}}', feedback)
  // The first stage starts the conversation, and is told the request at the end where its instructions do not place it:
  // a stage written to come later can be put first. A stage whose agent has not been in the task's conversation starts
  // one of its own, and is told the request and what the stages before it reported.
  const agent = agentName(task, factory, stage.id)
  const newcomer = factory.stages[0]?.id !== stage.id && !conversed(task).includes(agent)
  if ((factory.stages[0]?.id === stage.id || newcomer) && !stage.prompt.includes('{{task}}')) prompt += `\n\n# Request\n\n${requestOf(task)}`
  if (newcomer) prompt += reportsBefore(task, factory, stage)
  if (feedback && !stage.prompt.includes('{{feedback}}')) prompt += `\n\n${feedback}`
  // A stage the line can end with also writes the pull request, into the repository's template or, without one, actor's.
  // A goal's own run opens none: it changes nothing, and its report is all there is of it.
  const published = task.role ? undefined : templateOf(factory.repositories[task.repo])
  const template = mayEnd(factory.stages, stage) ? published : undefined
  const skipping = skipInstructions(factory.stages, stage)
  const gate = gateInstructions(stage)
  // One schema for all stages, so that every stage starts from what the one before left in the cache.
  const schema = formsOf(factory.stages, published, titleRuleOf(factory.repositories[task.repo]), branchRuleOf(factory.repositories[task.repo]))
  if (schema) {
    const own = [stage.report && stage.id, template && PULL_REQUEST, skipping && SKIP, gate && GATE].filter(Boolean)
    prompt += own.length
      ? `\n\nThe report form has one part per stage. Fill in ${own.map(part => `the part \`${part}\``).join(' and ')}, and no other.`
      : '\n\nThis stage has no part in the report form. Report in your last message and leave the form empty.'
    // A turn that ends to wait for a subagent or a command in the background is asked for the form at once, and the
    // stage reports again each time one of them ends. Claude Code starts a subagent in the background unless told not to.
    prompt +=
      '\n\nThe report ends this stage, and a turn cannot end to wait for something: one that ends without the report is asked for it at once. So start every subagent in the foreground, where its answer comes back as the result of the call that started it (several started in one message still run at the same time), wait in the foreground for every command you put in the background (a loop that sleeps until the command has ended will do), and report once, when each has ended.'
  }
  if (template) {
    prompt += `\n\nThe part \`${PULL_REQUEST}\` is the pull request the operator opens from this work. There is a template for it, and the pull request's body will be that template with your values in its blanks and nothing else: every heading, checklist item and other line stays as the template has it. Read the template first, so that each value fits its place.\n\n<template>\n${template}\n</template>`
  }
  if (skipping) prompt += `\n\n${skipping}`
  if (gate) prompt += `\n\n${gate}`
  if (stage.log?.length) prompt += `\n\n${logInstructions(stage.log)}`
  if (heldAt(task, factory, stage)) {
    prompt +=
      "\n\nThe operator reads this stage's report and answers before the next stage starts. Where the request left you a choice, say in the report what you chose and what else was possible, so that they can turn you now instead of after the work is done."
  }
  emit(task.id, stage.id, { type: 'actor', level: 'stage', text: stage.title })
  // What a tool paid while the stage ran is counted whether the stage came to its end or not.
  const result = await call(task, factory, stage.id, prompt, { session: true, recipe, schema }).finally(() => takeSpend(task, stage.id))
  if (!conversed(task).includes(agent)) writeFileSync(agentsFile(task), JSON.stringify([...conversed(task), agent]))
  const next = chosen(task, factory, stage, skipping ? result.structured_output?.[SKIP] : undefined)
  const opened = stage.gate ? (result.structured_output?.[GATE] as { open?: unknown; reason?: unknown } | undefined) : undefined
  // A gate the stage did not answer is taken as open: the operator looks, which is what the gate is for.
  const gated = Boolean(stage.gate) && opened?.open !== false
  if (gated && next !== END) {
    const reason = typeof opened?.reason === 'string' ? opened.reason : ''
    note(task.id, stage.id, {
      ja: `次へ進む前に確認が要ります${reason && `: ${reason}`}`,
      en: `The operator has to look before the task goes on${reason && `: ${reason}`}`,
    })
  }
  const held = next !== END && (gated || stage.id === task.hold)
  if (template) {
    const pull = result.structured_output?.[PULL_REQUEST]
    if (pull && typeof pull === 'object') {
      const { title, branch, body } = fillTemplate(template, pull as Record<string, unknown>)
      set(task.id, { pr_title: title || task.title, pr_body: body, pr_branch: branch ?? null })
    } else if (next === END) {
      set(task.id, { pr_title: null, pr_body: null, pr_branch: null })
      note(
        task.id,
        stage.id,
        {
          ja: 'このワークフローは PR のテンプレートを埋めませんでした。PR を作る前に、差し戻してやり直させてください。',
          en: 'This workflow did not fill in the pull request template. Send it back to be done again before the pull request is made.',
        },
        'error',
      )
    }
  }
  const answer = result.structured_output?.[stage.id]
  if (stage.report && answer && typeof answer === 'object') {
    const sections = await sendShots(task, stage.id, fill(stage.report, answer as Record<string, unknown>))
    conclude(task.id, stage.id, stage.title, sections)
    keepReport(task, stage, markdownOf(sections))
    return { task: set(task.id, { summary: markdownOf(sections) }), next, held }
  }
  if (stage.report) {
    note(
      task.id,
      stage.id,
      {
        ja: 'このワークフローは決められた形式の報告を返しませんでした。文章のまま載せます。',
        en: 'This workflow did not report in the form it was given. Its answer is shown as it was written.',
      },
      'error',
    )
  }
  if (result.result) keepReport(task, stage, result.result)
  return { task: set(task.id, { summary: result.result ?? getTask(task.id)!.summary }), next, held }
}

/** Where the task goes after a stage: past the next one when the stage said its condition holds, else to the next one. Said in the record when a stage is skipped. */
function chosen(task: Task, factory: Factory, stage: Stage, answer: unknown): string {
  const { skip, reason } = (answer && typeof answer === 'object' ? answer : {}) as { skip?: unknown; reason?: unknown }
  if (skip !== true) return nextOf(factory.stages, stage, false)
  const skipped = factory.stages.find(entry => entry.id === nextOf(factory.stages, stage, false))!
  const why = typeof reason === 'string' && reason ? reason : ''
  note(task.id, stage.id, {
    ja: `「${inLanguage(skipped.title, 'ja')}」は飛ばします${why && `: ${why}`}`,
    en: `"${inLanguage(skipped.title, 'en')}" is skipped${why && `: ${why}`}`,
  })
  return nextOf(factory.stages, stage, true)
}
