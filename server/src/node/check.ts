import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentBefore, checkOf } from '../core/factory.ts'
import type { Factory, Stage } from '../core/factory.ts'
import { END, nextOf } from '../core/flow.ts'
import { inLanguage } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { DATA } from '../core/paths.ts'
import type { Recipe } from '../core/recipe.ts'
import { markdownOf } from '../core/report.ts'
import type { CheckEntry, Filled } from '../core/report.ts'
import type { Task } from '../core/task.ts'
import { remoteEnv } from './call.ts'
import { devcontainer } from './devcontainer.ts'
import { against, git } from './git.ts'
import { children, conclude, emit, note, progress, set, stopped } from './job.ts'
import { keepReport } from './stage.ts'
import type { Ran } from './stage.ts'

/**
 * A stage actor runs itself: the repository's own checks, on the task's work as it stands, with no agent. What
 * fails is run once more on the commit the task started from, so that a failure is laid at the change's door only
 * when the change brought it. This file runs the checks and says how they went; what follows from that (back to
 * the agent's stage, on to the next one, or to the review) is the pipeline's.
 */

/** One check as it went: a command of the recipe. */
export interface Went {
  name: string
  result: 'passed' | 'failed'
  seconds: number
  /** Of one that failed: how it ended, and the end of what it printed. */
  code?: number
  output?: string
  /** Stopped because the stage's time was up. */
  late?: boolean
}

/** What a run of the stage came to. */
export interface Checked {
  /** The stage's report. */
  sections: Filled[]
  /** The checks that fail because of the change: with any, the work is not through. */
  fresh: Went[]
  /** What an agent is told of the run: the one sent back to mend it, or the one whose stage comes next. */
  words: string
}

/** How much of a failed check's output is kept: the end, where a command says what went wrong. */
const TAIL = 60

const plain = (text: string) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')

/** A time for a person: 51 s, 1 min 51 s. */
const took = (seconds: number): { ja: string; en: string } => {
  const [minutes, rest] = [Math.floor(seconds / 60), Math.round(seconds % 60)]
  return minutes ? { ja: `${minutes} 分 ${rest} 秒`, en: `${minutes} min ${rest} s` } : { ja: `${rest} 秒`, en: `${rest} s` }
}

/** Run the recipe's commands in the task's environment, one after another, each to its end: one failure does not hide the next. */
async function commands(task: Task, stage: Stage, recipe: Recipe, list: string[], until: number): Promise<Went[]> {
  const went: Went[] = []
  for (const command of list) {
    if (stopped.has(task.id)) throw new Error('Stopped.')
    note(task.id, stage.id, { ja: `検査: ${command}`, en: `Check: ${command}` })
    const began = Date.now()
    const tail: string[] = []
    const keep = (line: string) => {
      progress(line)
      tail.push(plain(line))
      if (tail.length > TAIL) tail.shift()
    }
    // The command's time is the stage's: when that is up, what runs is ended and counts as failed.
    let late = false
    const timer = setTimeout(
      () => {
        late = true
        children.get(task.id)?.kill('SIGTERM')
      },
      Math.max(0, until - Date.now()),
    )
    const result = await devcontainer(task, 'exec', [...remoteEnv(task, recipe.env), 'bash', '-lc', command], keep, keep).finally(() => clearTimeout(timer))
    progress('')
    if (stopped.has(task.id)) throw new Error('Stopped.')
    const seconds = Math.round((Date.now() - began) / 1000)
    went.push(
      result.code === 0 && !late
        ? { name: command, result: 'passed', seconds }
        : { name: command, result: 'failed', seconds, code: result.code, output: tail.filter(line => line.trim()).join('\n'), ...(late ? { late } : {}) },
    )
  }
  return went
}

/** Kept beside the checkout while the clone stands at the commit the task started from: where the work is, to put it back. */
const awayFile = (task: Task) => join(DATA, 'work', task.id, '.check-base')

/** The name the work is put aside under. */
const ASIDE = 'actor: the work, while the checks run without it'

/** Put the task's work back where a run on the starting commit left the clone without it; nothing to do where none did. */
export async function workBack(task: Task): Promise<void> {
  if (!existsSync(awayFile(task))) return
  const { at, aside } = JSON.parse(readFileSync(awayFile(task), 'utf8')) as { at: string; aside: boolean }
  // What the checks wrote into the clone on the way is not the task's work.
  await git(task, ['reset', '-q', '--hard'])
  await git(task, ['clean', '-qfd'])
  await git(task, ['checkout', '-q', at])
  if (aside) await git(task, ['stash', 'pop', '-q'])
  rmSync(awayFile(task))
}

/**
 * Do `work` with the clone at the commit the task started from, the task's own changes put aside, and put them
 * back whatever happens. Nothing else touches the clone meanwhile: no agent runs during this stage. `undefined`
 * where there is nothing to put aside: the clone is that commit, so what fails there fails without any change.
 */
async function withoutTheChange<T>(task: Task, work: () => Promise<T>): Promise<T | undefined> {
  const base = await against(task)
  const dirty = (await git(task, ['status', '--porcelain'])).trim() !== ''
  const head = (await git(task, ['rev-parse', 'HEAD'])).trim()
  if (!dirty && head === base) return undefined
  const branch = (await git(task, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
  writeFileSync(awayFile(task), JSON.stringify({ at: branch === 'HEAD' ? head : branch, aside: dirty }))
  try {
    // A stash is a commit, and a commit has an author even where the node has none set.
    if (dirty) await git(task, ['-c', 'user.name=actor', '-c', 'user.email=actor@localhost', 'stash', 'push', '-q', '-u', '-m', ASIDE])
    await git(task, ['checkout', '-q', '--detach', base])
    return await work()
  } finally {
    await workBack(task)
  }
}

const fenced = (text: string) => `\`\`\`\n${text.replaceAll('```', "'''")}\n\`\`\``

/** A check that failed, as its row says it. */
function failure(went: Went, known: boolean, base: string): Localized {
  const how: Localized = went.late
    ? { ja: '時間の上限を超えたので止めました。', en: "It was stopped: the stage's time was up." }
    : { ja: `終了コード ${went.code} で失敗しました。`, en: `It failed with exit code ${went.code}.` }
  const whose: Localized = known
    ? {
        ja: `出発点のコミット（\`${base}\`）でも失敗するので、この変更が原因ではありません。`,
        en: `It fails on the commit the task started from (\`${base}\`) too, so the change is not its cause.`,
      }
    : { ja: `出発点のコミット（\`${base}\`）では通ります。`, en: `It passes on the commit the task started from (\`${base}\`).` }
  const output = went.output ? `\n\n${fenced(went.output)}` : ''
  return { ja: `${how.ja}${whose.ja}${output}`, en: `${how.en} ${whose.en}${output}` }
}

/** What the agent sent back to mend the work is told. */
function mending(fresh: Went[], known: Went[]): string {
  return [
    '# The checks failed',
    "actor ran the repository's checks on your work as it stands. These fail because of the change: each of them passes on the commit the task started from.",
    ...fresh.map(
      went =>
        `## \`${went.name}\`\n\n${went.late ? "Stopped when the stage's time was up" : `Exit code ${went.code}`}, after ${took(went.seconds).en}.${went.output ? ` The end of its output:\n\n${fenced(went.output)}` : ''}`,
    ),
    'Find the cause in the change and mend it there. Mend the code, not the check: a test changed or switched off only to make it pass tells the operator nothing. actor runs the checks again when you are done, so run the ones that failed yourself before you report.',
    ...(known.length ? [`These fail without the change too and are not yours to repair: ${known.map(went => `\`${went.name}\``).join(', ')}.`] : []),
  ].join('\n\n')
}

/** What the agent whose stage comes after the checks is told of them. */
function passedOn(rows: CheckEntry[]): string {
  if (!rows.length) return ''
  const said = { passed: 'passed', failed: 'failed', known: 'fails without the change too', skipped: 'not run' }
  return [
    '# The checks actor ran',
    "actor ran the repository's checks on the work as it stands, before this stage. They need not be run again for their own sake:",
    rows.map(row => `- \`${row.command}\`: ${said[row.result]}`).join('\n'),
  ].join('\n\n')
}

/**
 * Run the checks: the recipe's commands, and for what fails the same on the commit the task started from. `left`
 * is how many more times a failure may send the work back, which the report says.
 */
async function runCheck(task: Task, stage: Stage, recipe: Recipe, left: number): Promise<Checked> {
  // A run that ended before it could put the work back left the clone without it.
  await workBack(task)
  const title = (ja: string, en: string): Localized => ({ ja, en })
  const report = (result: Localized, rows: CheckEntry[]): Filled[] => [
    { title: title('結果', 'Result'), type: 'text', value: result },
    { title: title('検査', 'Checks'), type: 'checks', value: rows },
  ]
  if (recipe.checks.length === 0) {
    return {
      sections: report(
        { ja: 'このリポジトリの手順書に、走らせる検査がありません。次へ進みます。', en: "The repository's recipe names no check to run. The task goes on." },
        [],
      ),
      fresh: [],
      words: '',
    }
  }
  const until = Date.now() + checkOf(stage).minutes * 60_000
  const began = Date.now()
  const went = await commands(task, stage, recipe, recipe.checks, until)
  const failed = went.filter(entry => entry.result === 'failed')
  const base = (await against(task)).slice(0, 7)
  // What fails is run where the change is not: it is the change's doing only if it passes there.
  let known: Went[] = []
  if (failed.length) {
    note(task.id, stage.id, {
      ja: `落ちた検査を、出発点のコミット（${base}）でも走らせて比べます`,
      en: `Running what failed on the commit the task started from (${base}) too, to compare`,
    })
    const there = await withoutTheChange(task, () =>
      commands(
        task,
        stage,
        recipe,
        failed.map(entry => entry.name),
        until,
      ),
    )
    known = failed.filter(entry => !there || there.find(other => other.name === entry.name)?.result === 'failed')
  }
  const fresh = failed.filter(entry => !known.includes(entry))
  const rows: CheckEntry[] = went.map(entry =>
    entry.result === 'passed'
      ? { command: entry.name, result: 'passed', detail: '', seconds: entry.seconds }
      : {
          command: entry.name,
          result: known.includes(entry) ? 'known' : 'failed',
          detail: failure(entry, known.includes(entry), base),
          seconds: entry.seconds,
        },
  )
  const time = took(Math.round((Date.now() - began) / 1000))
  const result: Localized = fresh.length
    ? left > 0
      ? {
          ja: `変更が原因で落ちた検査が ${fresh.length} 件あります。直すために、前のワークフローに戻します（あと ${left} 回まで）。`,
          en: `Checks that fail because of the change: ${fresh.length}. The task goes back to the workflow before this one to mend it (${left} more time${left === 1 ? '' : 's'} at most).`,
        }
      : {
          ja: `変更が原因で落ちた検査が ${fresh.length} 件あります。これ以上は戻さず、落ちたまま確認待ちにします。`,
          en: `Checks that fail because of the change: ${fresh.length}. The task is not sent back again: it goes to its review as it is.`,
        }
    : known.length
      ? {
          ja: `変更が原因で落ちた検査はありません（${time.ja}）。${known.length} 件は、変更の前から失敗しています。`,
          en: `No check fails because of the change (${time.en}). ${known.length} failed before the change.`,
        }
      : { ja: `${went.length} 件の検査がすべて通りました（${time.ja}）。`, en: `All ${went.length} checks passed (${time.en}).` }
  return { sections: report(result, rows), fresh, words: fresh.length ? mending(fresh, known) : passedOn(rows) }
}

/** How often each check stage has sent the task's work back since the operator last had a say, kept beside its checkout. */
const sentBackFile = (task: Task) => join(DATA, 'work', task.id, '.sent-back')

function sentBack(task: Task): Record<string, number> {
  try {
    return JSON.parse(readFileSync(sentBackFile(task), 'utf8')) as Record<string, number>
  } catch {
    return {}
  }
}

/** Start the count again: the work that comes now is on the operator's word, not a check's. */
export const forgetSentBack = (task: Task) => rmSync(sentBackFile(task), { force: true })

/** A check stage's run: where the task goes after it, and what the agent it goes to is told of the checks. */
export interface CheckRan extends Ran {
  words: string
}

/**
 * One run of a stage actor runs itself. Where a check fails because of the change, the task goes back to the
 * agent's stage before this one with what failed, as often as the stage allows; after that it goes to its review
 * as it is, for the operator to decide. Otherwise it goes on along the line.
 */
export async function checkStage(task: Task, factory: Factory, stage: Stage, recipe: Recipe): Promise<CheckRan> {
  set(task.id, { status: 'running', stage: stage.id })
  emit(task.id, stage.id, { type: 'actor', level: 'stage', text: stage.title })
  const counted = sentBack(task)
  const before = agentBefore(factory.stages, stage)
  const left = before ? Math.max(0, checkOf(stage).retries - (counted[stage.id] ?? 0)) : 0
  const checked = await runCheck(task, stage, recipe, left)
  conclude(task.id, stage.id, stage.title, checked.sections)
  // An agent that comes to the task after this stage, with a conversation of its own, reads the report as it reads the others.
  keepReport(task, stage, markdownOf(checked.sections))
  if (checked.fresh.length && before && left > 0) {
    writeFileSync(sentBackFile(task), JSON.stringify({ ...counted, [stage.id]: (counted[stage.id] ?? 0) + 1 }))
    note(task.id, stage.id, {
      ja: `検査が落ちたので、「${inLanguage(before.title, 'ja')}」に戻します`,
      en: `A check failed: back to "${inLanguage(before.title, 'en')}"`,
    })
    return { task, next: before.id, held: false, words: checked.words }
  }
  if (checked.fresh.length) {
    note(
      task.id,
      stage.id,
      {
        ja: '変更が原因で落ちる検査が残っています。これ以上は戻さないので、落ちたまま確認待ちにします。',
        en: 'A check still fails because of the change. The task is not sent back again and goes to its review as it is.',
      },
      'error',
    )
    return { task, next: END, held: false, words: '' }
  }
  const next = nextOf(factory.stages, stage, false)
  return { task, next, held: next !== END && stage.id === task.hold, words: checked.words }
}
