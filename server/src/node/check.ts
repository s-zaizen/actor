import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { judge } from '../core/ci.ts'
import { agentBefore, checkOf } from '../core/factory.ts'
import type { Factory, Repository, Stage } from '../core/factory.ts'
import { END, nextOf } from '../core/flow.ts'
import { inLanguage } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { DATA } from '../core/paths.ts'
import type { Ci, Recipe } from '../core/recipe.ts'
import { markdownOf } from '../core/report.ts'
import type { Filled } from '../core/report.ts'
import type { Task } from '../core/task.ts'
import { remoteEnv } from './call.ts'
import { runCi, runsCi } from './ci.ts'
import { devcontainer } from './devcontainer.ts'
import { against, git } from './git.ts'
import { children, conclude, emit, note, progress, set, stopped } from './job.ts'
import { keepReport } from './stage.ts'
import type { Ran } from './stage.ts'

/**
 * A stage actor runs itself: the repository's own checks, on the task's work as it stands, with no agent. What
 * fails is run once more on the commit the task started from, so that a failure is laid at the change's door only
 * when the change brought it. This file runs the checks and says how they went, and where the task goes from there.
 */

/** Words in both languages of the pages. */
type Both = { ja: string; en: string }

const both = (ja: string, en: string): Both => ({ ja, en })

/**
 * A check as the stage reports it: a command of the recipe, or a job of the repository's CI. `failed` is one that
 * fails because of the change; `known`, one that fails without it too, or that the change cannot be told to be
 * why. Of either: how it failed, whose doing that is taken for, and the end of what it printed.
 */
interface Found {
  name: string
  result: 'passed' | 'failed' | 'known'
  seconds: number
  how?: Both
  whose?: Both
  output?: string
}

/** What a run of the stage came to. */
interface Checked {
  /** The stage's report. */
  sections: Filled[]
  /** How many checks fail because of the change: with any, the work is not through. */
  fresh: number
  /** What an agent is told of the run: the one sent back to mend it, or the one whose stage comes next. */
  words: string
}

/** How much of a failed command's output is kept: the end, where a command says what went wrong. */
const TAIL = 60

const plain = (text: string) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')

const fenced = (text: string) => `\`\`\`\n${text.replaceAll('```', "'''")}\n\`\`\``

/** A time for a person: 51 s, 1 min 51 s. */
const took = (seconds: number): Both => {
  const [minutes, rest] = [Math.floor(seconds / 60), Math.round(seconds % 60)]
  return minutes ? both(`${minutes} 分 ${rest} 秒`, `${minutes} min ${rest} s`) : both(`${rest} 秒`, `${rest} s`)
}

/** What the agent sent back to mend the work is told. */
function mending(fresh: Found[], known: Found[]): string {
  return [
    '# The checks failed',
    "actor ran the repository's checks on your work as it stands. These fail because of the change, and not on the commit the task started from.",
    ...fresh.map(found => `## \`${found.name}\`\n\n${found.how!.en}${found.output ? ` The end of its output:\n\n${fenced(found.output)}` : ''}`),
    'Find the cause in the change and mend it there. Mend the code, not the check: a test changed or switched off only to make it pass tells the operator nothing. actor runs the checks again when you are done, so run the ones that failed yourself before you report.',
    ...(known.length ? [`These fail without the change too and are not yours to repair: ${known.map(found => `\`${found.name}\``).join(', ')}.`] : []),
  ].join('\n\n')
}

/** What the agent whose stage comes after the checks is told of them. */
function passedOn(all: Found[]): string {
  if (!all.length) return ''
  const said = { passed: 'passed', failed: 'failed', known: 'fails without the change too' }
  return [
    '# The checks actor ran',
    "actor ran the repository's checks on the work as it stands, before this stage. They need not be run again for their own sake:",
    all.map(found => `- \`${found.name}\`: ${said[found.result]}`).join('\n'),
  ].join('\n\n')
}

/**
 * What a run of the checks comes to: the stage's report and the words for the agent. `left` is how many more
 * times a failure may send the work back, which the report says; `more` are sections after the checks.
 */
function outcome(all: Found[], began: number, left: number, more: Filled[] = []): Checked {
  const fresh = all.filter(found => found.result === 'failed')
  const known = all.filter(found => found.result === 'known')
  const time = took(Math.round((Date.now() - began) / 1000))
  const result = fresh.length
    ? left > 0
      ? both(
          `変更が原因で落ちた検査が ${fresh.length} 件あります。直すために、前のワークフローに戻します（あと ${left} 回まで）。`,
          `Checks that fail because of the change: ${fresh.length}. The task goes back to the workflow before this one to mend it (${left} more time${left === 1 ? '' : 's'} at most).`,
        )
      : both(
          `変更が原因で落ちた検査が ${fresh.length} 件あります。これ以上は戻さず、落ちたまま確認待ちにします。`,
          `Checks that fail because of the change: ${fresh.length}. The task is not sent back again: it goes to its review as it is.`,
        )
    : known.length
      ? both(
          `変更が原因で落ちた検査はありません（${time.ja}）。${known.length} 件は、変更の前から失敗しています。`,
          `No check fails because of the change (${time.en}). ${known.length} failed before the change.`,
        )
      : all.length
        ? both(`${all.length} 件の検査がすべて通りました（${time.ja}）。`, `All ${all.length} checks passed (${time.en}).`)
        : both('このリポジトリには、走らせる検査がありません。次へ進みます。', 'The repository has no check to run. The task goes on.')
  /** A check that did not pass, as its row says it. */
  const detail = ({ how, whose, output }: Found): Localized =>
    how
      ? both(`${how.ja}${whose?.ja ?? ''}${output ? `\n\n${fenced(output)}` : ''}`, `${how.en} ${whose?.en ?? ''}${output ? `\n\n${fenced(output)}` : ''}`)
      : ''
  return {
    sections: [
      { title: both('結果', 'Result'), type: 'text', value: result },
      {
        title: both('検査', 'Checks'),
        type: 'checks',
        value: all.map(found => ({ command: found.name, result: found.result, detail: detail(found), seconds: found.seconds })),
      },
      ...more,
    ],
    fresh: fresh.length,
    words: fresh.length ? mending(fresh, known) : passedOn(all),
  }
}

/** A command of the recipe as it went. */
interface Went {
  name: string
  passed: boolean
  seconds: number
  /** Of one that did not pass: how it ended, whether it was stopped because the stage's time was up, and the end of what it printed. */
  code: number
  late: boolean
  output: string
}

/** Run commands of the recipe in the task's environment, one after another, each to its end: one failure does not hide the next. */
async function commands(task: Task, stage: Stage, recipe: Recipe, list: string[], until: number): Promise<Went[]> {
  const went: Went[] = []
  for (const command of list) {
    if (stopped.has(task.id)) throw new Error('Stopped.')
    note(task.id, stage.id, { ja: `検査: ${command}`, en: `Check: ${command}` })
    const began = Date.now()
    const tail: string[] = []
    const keep = (line: string) => {
      progress(line)
      if (line.trim()) tail.push(plain(line))
      if (tail.length > TAIL) tail.shift()
    }
    // The command's time is the stage's: when that is up, what runs is ended and counts as failed.
    let late = false
    const timer = setTimeout(
      () => {
        late = true
        children.get(task.id)?.kill('SIGTERM')
      },
      Math.max(0, until - began),
    )
    const { code } = await devcontainer(task, 'exec', [...remoteEnv(task, recipe.env), 'bash', '-lc', command], keep, keep).finally(() => clearTimeout(timer))
    progress('')
    if (stopped.has(task.id)) throw new Error('Stopped.')
    went.push({ name: command, passed: code === 0 && !late, seconds: Math.round((Date.now() - began) / 1000), code, late, output: tail.join('\n') })
  }
  return went
}

/** Kept beside the checkout while the clone stands at the commit the task started from: where the work is, to put it back. */
const awayFile = (task: Task) => join(DATA, 'work', task.id, '.check-base')

/** Put the task's work back where a run on the starting commit left the clone without it; nothing to do where none did. */
async function workBack(task: Task): Promise<void> {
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
    if (dirty)
      await git(task, [
        '-c',
        'user.name=actor',
        '-c',
        'user.email=actor@localhost',
        'stash',
        'push',
        '-q',
        '-u',
        '-m',
        'actor: the work, while the checks run without it',
      ])
    await git(task, ['checkout', '-q', '--detach', base])
    return await work()
  } finally {
    await workBack(task)
  }
}

/** The recipe's commands, and for what fails the same on the commit the task started from. */
async function byCommands(task: Task, stage: Stage, recipe: Recipe, left: number): Promise<Checked> {
  const began = Date.now()
  const until = began + checkOf(stage).minutes * 60_000
  const went = await commands(task, stage, recipe, recipe.checks, until)
  const failed = went.filter(entry => !entry.passed)
  const base = (await against(task)).slice(0, 7)
  // What fails is run where the change is not: it is the change's doing only if it passes there.
  let there: Went[] | undefined = []
  if (failed.length) {
    note(task.id, stage.id, {
      ja: `落ちた検査を、出発点のコミット（${base}）でも走らせて比べます`,
      en: `Running what failed on the commit the task started from (${base}) too, to compare`,
    })
    const names = failed.map(entry => entry.name)
    there = await withoutTheChange(task, () => commands(task, stage, recipe, names, until))
  }
  const known = (entry: Went) => !there || there.find(other => other.name === entry.name)?.passed === false
  return outcome(
    went.map(entry =>
      entry.passed
        ? { name: entry.name, result: 'passed', seconds: entry.seconds }
        : {
            name: entry.name,
            result: known(entry) ? 'known' : 'failed',
            seconds: entry.seconds,
            how: entry.late
              ? both('時間の上限を超えたので止めました。', "It was stopped: the stage's time was up.")
              : both(`終了コード ${entry.code} で失敗しました。`, `It failed with exit code ${entry.code}.`),
            whose: known(entry)
              ? both(
                  `出発点のコミット（\`${base}\`）でも失敗するので、この変更が原因ではありません。`,
                  `It fails on the commit the task started from (\`${base}\`) too, so the change is not its cause.`,
                )
              : both(`出発点のコミット（\`${base}\`）では通ります。`, `It passes on the commit the task started from (\`${base}\`).`),
            output: entry.output,
          },
    ),
    began,
    left,
  )
}

/** The repository's own CI under act, and where a job fails the same on the commit the task started from. */
async function byCi(task: Task, stage: Stage, repo: Repository, ci: Ci, left: number): Promise<Checked> {
  const began = Date.now()
  const ran = await runCi(task, stage, repo, ci, began + checkOf(stage).minutes * 60_000)
  const base = (await against(task)).slice(0, 7)
  const { rows, unsupported } = judge(ran.head, ran.base)
  /** Whose doing a job's failure is taken for, by how the job stood on the commit the task started from. */
  const whose: Record<'unchanged' | 'passed' | 'absent' | 'same' | 'earlier' | 'unheld', Both> = {
    // With nothing changed there was nothing to hold the failure against: it is there without any change.
    unchanged: both('タスクはまだ何も変えていないので、この変更が原因ではありません。', 'The task has changed nothing yet, so the change is not its cause.'),
    passed: both(`出発点のコミット（\`${base}\`）では通ります。`, `It passes on the commit the task started from (\`${base}\`).`),
    absent: both(`出発点のコミット（\`${base}\`）では、この失敗は起きません。`, `Nothing fails this way on the commit the task started from (\`${base}\`).`),
    same: both(
      `出発点のコミット（\`${base}\`）でも同じステップが失敗するので、この変更が原因ではありません。`,
      `The same step fails on the commit the task started from (\`${base}\`) too, so the change is not its cause.`,
    ),
    earlier: both(
      `出発点のコミット（\`${base}\`）では、このジョブはもっと手前で失敗します。このステップが変更の前に通っていたかは分かりません。`,
      `On the commit the task started from (\`${base}\`) the job fails earlier, so nobody can tell whether this step passed before the change.`,
    ),
    unheld: both(
      '時間の上限を超えたので、出発点のコミットとは比べていません。',
      "The stage's time was up, so it was not held against the commit the task started from.",
    ),
  }
  return outcome(
    rows.map(row =>
      row.result === 'passed'
        ? { name: row.name, result: 'passed', seconds: row.seconds }
        : {
            name: row.name,
            result: ran.unchanged ? 'known' : row.result,
            seconds: row.seconds,
            how: row.step
              ? both(`ステップ「${row.step}」が失敗しました。`, `Its step "${row.step}" failed.`)
              : both('始められなかったか、終わる前に止まりました。', 'It could not be started, or ended before it was through.'),
            whose: whose[ran.unchanged ? 'unchanged' : (row.there ?? 'unheld')],
            output: row.output,
          },
    ),
    began,
    left,
    [
      {
        title: both('ここでは確かめられない検査', 'Not checked here'),
        type: 'list',
        value: [
          ...unsupported.map(name =>
            both(
              `\`${name}\`: このノードでは走らせられないランナーのジョブです（macOS、Windows）。`,
              `\`${name}\`: a job for a runner this node cannot stand in for (macOS, Windows).`,
            ),
          ),
          ...(ran.late ? [both('時間の上限を超えたので、途中で止めました。', "The run was stopped: the stage's time was up.")] : []),
        ],
      },
    ],
  )
}

/**
 * Run the checks: the repository's CI where its recipe says how and the node can run it, else the recipe's
 * commands. `left` is how many more times a failure may send the work back, which the report says.
 */
async function runCheck(task: Task, stage: Stage, repo: Repository, recipe: Recipe, left: number): Promise<Checked> {
  // A run that ended before it could put the work back left the clone without it.
  await workBack(task)
  if (recipe.ci && runsCi()) return byCi(task, stage, repo, recipe.ci, left)
  if (recipe.ci) {
    note(task.id, stage.id, {
      ja: 'このノードではリポジトリの CI を走らせられません（コンテナの中で Docker を動かせるランタイムがありません）。手順書の検査のコマンドを走らせます。',
      en: "This node cannot run the repository's CI: it has no runtime under which a container may run a Docker of its own. The recipe's check commands are run in its place.",
    })
  }
  return recipe.checks.length ? byCommands(task, stage, recipe, left) : outcome([], Date.now(), left)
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
  const checked = await runCheck(task, stage, factory.repositories[task.repo], recipe, left)
  conclude(task.id, stage.id, stage.title, checked.sections)
  // An agent that comes to the task after this stage, with a conversation of its own, reads the report as it reads the others.
  keepReport(task, stage, markdownOf(checked.sections))
  if (checked.fresh && before && left > 0) {
    writeFileSync(sentBackFile(task), JSON.stringify({ ...counted, [stage.id]: (counted[stage.id] ?? 0) + 1 }))
    note(task.id, stage.id, {
      ja: `検査が落ちたので、「${inLanguage(before.title, 'ja')}」に戻します`,
      en: `A check failed: back to "${inLanguage(before.title, 'en')}"`,
    })
    return { task, next: before.id, held: false, words: checked.words }
  }
  if (checked.fresh) {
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
