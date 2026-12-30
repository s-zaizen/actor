import { join } from 'node:path'
import { ATTACHMENTS, attachmentsOf } from '../core/attachments.ts'
import { ghEnv } from '../core/credentials.ts'
import { must, run } from '../core/exec.ts'
import { labelOf } from '../core/factory.ts'
import { branchName } from '../core/template.ts'
import { agentBefore } from '../core/factory.ts'
import type { Factory, Repository } from '../core/factory.ts'
import { TOOLS_DIR } from '../core/equipment.ts'
import { Problem, inLanguage, said, stacked, toColumn } from '../core/i18n.ts'
import { DATA } from '../core/paths.ts'
import type { Localized } from '../core/i18n.ts'
import type { Job } from '../core/protocol.ts'
import type { ModelSource } from '../core/source.ts'
import { BASE_MOVED } from '../core/task.ts'
import type { Task } from '../core/task.ts'
import { companions, scratch } from './companions.ts'
import { checkStage, forgetSentBack } from './check.ts'
import { cacheVolumes, teardown } from './containers.ts'
import { isSaved, up } from './devcontainer.ts'
import { equip } from './equip.ts'
import { alone, clone, currentDiff, git } from './git.ts'
import { arrived, conclude, emit, getTask, note, operatorEnv, pending, progress, recipeNow, refreshRecipe, set, stopped, workDir } from './job.ts'
import { measure, memoryFailure, memoryKills } from './memory.ts'
import { endApplication } from './preview.ts'
import { END } from '../core/flow.ts'
import { fetchAttachments, nextAfter, rememberNext, runStage } from './stage.ts'
import { gitAuth } from './git.ts'

/**
 * A task's run from the environment to the review, and publishing what was
 * reviewed.
 */

export async function pipeline(job: Extract<Job, { op: 'run' }>): Promise<void> {
  let task = job.task
  const taskId = task.id
  const { factory } = job
  const stopMeasuring = measure(task)
  let killsBefore = { kills: 0, own: 0 }
  try {
    const repo = factory.repositories[task.repo]
    if (!repo) throw new Error(`factory.yaml has no repository named ${task.repo}`)
    set(taskId, { status: 'preparing', stage: 'prepare', error: null })
    if (!task.base_sha) task = await clone(task, repo)
    await fetchAttachments(task)
    const cloned = task
    const { environment, recipe } = await made(cloned, repo, async () => {
      // The tools are kept in a cache of the repository, so that only its first task on a node downloads them.
      const environment = await up(
        cloned,
        repo.github,
        true,
        await cacheVolumes(repo.github, [...(recipeNow?.caches ?? []), ...(job.equipment?.tools.length ? [TOOLS_DIR] : [])]),
        recipeNow?.install,
      )
      // An application a preview left running here would hold the port the work wants for its own.
      await endApplication(cloned)
      return { environment, recipe: await companions(cloned, factory, repo) }
    })
    killsBefore = await memoryKills(task)
    scratch(task)
    const equipped = await equip(task, job.equipment)
    const unset = recipe.secrets.filter(secret => !(secret.name in (operatorEnv.get(taskId) ?? {})))
    conclude(taskId, 'prepare', { ja: '環境', en: 'Environment' }, [
      {
        title: { ja: 'リポジトリ', en: 'Repository' },
        type: 'text',
        value: {
          ja: `${repo.github} の ${repo.base ?? '既定のブランチ'}（${task.base_sha?.slice(0, 7)}）から、ブランチ ${task.branch}`,
          en: `From ${repo.base ?? 'the default branch'} of ${repo.github} (${task.base_sha?.slice(0, 7)}), the branch ${task.branch}`,
        },
      },
      // What the work runs in: the services below run beside it, and are not it.
      { title: { ja: '作業の環境', en: 'Environment' }, type: 'text', value: environment.label },
      {
        title: { ja: '一緒に動かしているもの', en: 'Running beside it' },
        type: 'list',
        value: recipe.services.map(service => {
          const address = `${service.name}${service.port ? `:${service.port}` : ''}`
          return { ja: `${address}（${service.repository ?? service.image}）`, en: `${address} (${service.repository ?? service.image})` }
        }),
      },
      { title: { ja: 'セットアップ', en: 'Setup' }, type: 'checks', value: recipe.setup.map(command => ({ command, result: 'passed' as const, detail: '' })) },
      equipped,
      { title: { ja: '添付ファイル', en: 'Attachments' }, type: 'list', value: attachmentsOf(task).map(attachment => `${ATTACHMENTS}/${attachment.path}`) },
      { title: { ja: '設定されていない値', en: 'Values that are not set' }, type: 'list', value: unset.map(secret => `${secret.name}: ${secret.description}`) },
      { title: { ja: '用意できていないもの', en: 'Not set up' }, type: 'list', value: recipe.missing },
      {
        title: { ja: '前から失敗している検査', en: 'Checks that failed before the change' },
        type: 'table',
        columns: [
          { ja: '検査', en: 'Check' },
          { ja: '失敗', en: 'What fails' },
          { ja: '原因', en: 'Cause' },
        ],
        value: recipe.known.map(entry => [entry.commit ? `${entry.command} @${entry.commit}` : entry.command, entry.failure, entry.cause]),
      },
    ])
    // The line is walked from where this run enters it; a stage may say that the one after it is skipped (`flow.ts`).
    let stage = job.after ? nextAfter(task, factory, job.after) : job.stages[0]
    let last = stage
    let ran: { next: string; held: boolean } = { next: END, held: false }
    // What a check sent the work back for counts from the operator's last word: a run that starts on that word, or anew, counts again.
    if (job.feedback || !job.after) forgetSentBack(task)
    // What actor's own checks found, for the agent whose stage runs next.
    let found = ''
    for (;;) {
      // Words that came with the run are for an agent: a check they would start at gives way to the agent's stage before it.
      if (stage?.check && job.feedback) stage = agentBefore(factory.stages, stage) ?? stage
      // A stage actor runs itself hears nothing: what the operator says meanwhile waits for the next agent's stage.
      const heard = stage?.check ? [] : (pending.get(taskId)?.splice(0) ?? []).map(text => `## Message from the operator during the run\n\n${text}`)
      // Files that came with those words are in the clone before the stage that hears them.
      const files = stage?.check ? undefined : arrived.get(taskId)
      if (files !== undefined) {
        arrived.delete(taskId)
        task = { ...task, attachments: files }
        await fetchAttachments(task)
      }
      // Said during the last stage that ran: nothing is left to hear it, so that stage runs once more, or the agent's stage before it where it was a check.
      if (!stage && heard.length) stage = last?.check ? agentBefore(factory.stages, last) : last
      if (!stage) break
      if (stage.check) {
        const checked = await checkStage(task, factory, stage, recipe)
        found = checked.words
        ran = checked
      } else {
        const words = [job.feedback, found, ...heard].filter(Boolean).join('\n\n')
        const result = await runStage(task, factory, stage, words, recipe)
        task = result.task
        job.feedback = ''
        found = ''
        ran = result
      }
      last = stage
      stage = ran.held || ran.next === END ? undefined : factory.stages.find(entry => entry.id === ran.next)
    }
    // Stopped after the last stage had ended: the task was told to stop, and does not go to its review.
    if (stopped.has(taskId)) throw new Error('Stopped.')
    if (last && ran.held) {
      rememberNext(task, last, ran.next)
      // In review with its stage kept: the operator lets it go on, or sends the stage back.
      set(taskId, { status: 'review', stage: last.id, diff: (await currentDiff(task)) ?? '' })
      note(taskId, last.id, { ja: `${inLanguage(last.title, 'ja')} の確認待ちです`, en: `${inLanguage(last.title, 'en')} is waiting for review` })
      return
    }
    const diff = (await currentDiff(task)) ?? ''
    set(taskId, { status: 'review', stage: null, diff })
    note(
      taskId,
      null,
      diff ? { ja: '確認待ちです', en: 'Waiting for review' } : { ja: 'ファイルの変更なしで終わりました', en: 'Ended without a change to any file' },
    )
  } catch (error) {
    const failure = said(error)
    const refused = (error as { refused?: ModelSource['kind'] }).refused
    if (refused && !stopped.has(taskId)) {
      // The account is what failed, not the task: it goes back to the line, and the server holds the line for
      // that place until a call there is answered again.
      emit(taskId, getTask(taskId)?.stage ?? null, { type: 'actor', level: 'info', text: failure, refused })
      set(taskId, { status: 'queued', error: null })
      return
    }
    // Claude Code ended by the kernel leaves only an exit code; say what ended it. Preparation has said so itself.
    const memory = stopped.has(taskId) || (error as { memory?: boolean }).memory ? undefined : await memoryFailure(task, killsBefore)
    const message: Localized = stopped.delete(taskId) ? { ja: '止めました。', en: 'Stopped.' } : memory ? stacked(memory, failure) : failure
    note(taskId, getTask(taskId)?.stage ?? null, message, 'error')
    set(taskId, { status: 'failed', error: toColumn(message) })
  } finally {
    stopMeasuring()
    progress('')
  }
}

/** Commit what was reviewed, push the branch and open a draft pull request. */
/**
 * Give the branch the name the last stage chose for it, where there is a rule for branch names.
 * A name the repository already has gets the task's ID at its end; when anything about it fails, the branch
 * keeps the name it has.
 */
async function renamed(task: Task): Promise<Task> {
  const wanted = branchName(task.pr_branch)
  if (!wanted || !task.branch || wanted === task.branch) return task
  const taken = await run('git', ['-c', 'safe.directory=*', ...gitAuth(), 'ls-remote', '--exit-code', '--heads', 'origin', wanted], { cwd: workDir(task) })
  // 0: there is such a branch; 2: there is none; anything else: it could not be asked.
  const name = taken.code === 0 ? branchName(`${wanted}-${task.id}`) : taken.code === 2 ? wanted : undefined
  if (!name) return task
  const moved = await run('git', ['-c', 'safe.directory=*', 'branch', '-m', task.branch, name], { cwd: workDir(task) })
  return moved.code === 0 ? set(task.id, { branch: name }) : task
}

/**
 * Make a task's environment, one task of a repository at a time where there is something to make first: the
 * repository has no recipe yet, or no environment is saved on this node with what the recipe installs. Making
 * that takes minutes (the image, the installs, a recipe that has to be written or corrected), and tasks that
 * start together, as a goal's do, would each do all of it at once, and each correct the same recipe. The others
 * wait and then start from what the first saved, with the recipe as it left it. Where nothing is left to make,
 * nobody waits: every task starts beside the others.
 */
async function made<T>(task: Task, repo: Repository, start: () => Promise<T>): Promise<T> {
  // Nothing is left to make where the repository has its recipe and the environment is saved with what that installs.
  const ready = async () => recipeNow !== undefined && (await isSaved(task, repo.github, recipeNow.install))
  if (await ready()) return start()
  const first = await alone(
    join(DATA, 'environments', repo.github.replace(/[^\w.-]+/g, '-')),
    async () => {
      refreshRecipe()
      // Made while this task waited: it starts from that, beside the others.
      if (await ready()) return undefined
      return { result: await start() }
    },
    () =>
      note(task.id, 'prepare', {
        ja: 'このリポジトリの環境を、ほかのタスクが作っています。できあがるのを待って、そこから始めます',
        en: "Another task is making this repository's environment. Waiting, to start from what it saves",
      }),
    () => stopped.has(task.id),
  )
  return first ? first.result : start()
}

/**
 * Bring in what the base branch got since the task started, before the task's own work is pushed. A goal's tasks
 * are carried out side by side and land one after another: each is merged on top of the ones before it. Where the
 * two do not merge, the merge is taken back and the task says so; the base as it is now stays in the clone as
 * `origin/<base>`, for the task to merge when it is sent back.
 */
async function takeIn(task: Task, base: string | undefined): Promise<void> {
  // The base branch by its name, or whatever the repository's default is.
  const named = base ?? (await git(task, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')).trim().replace(/^origin\//, '')
  if (!named) return
  await git(task, [...gitAuth(), 'fetch', '-q', 'origin', `+refs/heads/${named}:refs/remotes/origin/${named}`])
  const head = () => git(task, ['rev-parse', 'HEAD'])
  const before = await head()
  try {
    await git(task, ['merge', '-q', '--no-edit', `origin/${named}`])
  } catch (error) {
    const said = error instanceof Error ? error.message : ''
    // The files the two sides changed differently. Without any, and without git saying that something is in the
    // way, the merge failed for another reason than the changes, and the task could not mend it.
    const unmerged = (await git(task, ['diff', '--name-only', '--diff-filter=U']).catch(() => '')).trim()
    await git(task, ['merge', '--abort']).catch(() => undefined)
    if (!unmerged && !/conflict|overwritten/i.test(said)) throw error
    const told = [
      ...unmerged
        .split('\n')
        .filter(Boolean)
        .map(file => `CONFLICT: ${file}`),
      ...said.split('\n').filter(line => /overwritten/i.test(line)),
    ]
      .slice(0, 30)
      .join('\n')
    throw new Problem({
      ja: `${BASE_MOVED.ja}\n\`origin/${named}\` をこのブランチにマージし（\`git merge origin/${named}\`）、両方の変更が生きるように競合を解いてコミットし、検査をやり直してください。${told ? `\n\n${told}` : ''}`,
      en: `${BASE_MOVED.en}\nMerge \`origin/${named}\` into this branch (\`git merge origin/${named}\`), resolve the conflicts so that both changes hold, commit, and run the checks again.${told ? `\n\n${told}` : ''}`,
    })
  }
  if ((await head()) !== before) note(task.id, 'publish', { ja: `${named} に入った他の変更を取り込みました`, en: `Merged what ${named} got in the meantime` })
}

export async function publish(task: Task, factory: Factory): Promise<void> {
  const taskId = task.id
  set(taskId, { status: 'publishing', stage: 'publish' })
  try {
    const repo = factory.repositories[task.repo]
    // With a template, nothing but the template filled in is published; a task that ended before the template was set has none.
    if (repo.pr_template && !task.pr_body) {
      throw new Problem({
        ja: 'このリポジトリは PR のテンプレートが決まっていますが、このタスクにはテンプレートに沿った本文がありません。差し戻して、最後のワークフローをやり直させてください。',
        en: 'This repository has a pull request template, but this task has no body that follows it. Send it back and have the last workflow done again.',
      })
    }
    const title = task.pr_title ?? task.title
    // The agent may have left the clone on a branch of its own making, or on no branch: what is committed and
    // pushed is what is checked out, under the task's branch.
    await git(task, ['checkout', '-q', '-B', task.branch!])
    await git(task, ['add', '-A'])
    const staged = await run('git', ['-c', 'safe.directory=*', 'diff', '--cached', '--quiet'], { cwd: workDir(task) })
    if (staged.code !== 0) {
      await git(task, ['commit', '-q', '--no-verify', '-m', `${title}\n\nCo-Authored-By: Claude <noreply@anthropic.com>`])
    }
    if (task.goal) await takeIn(task, repo.base)
    task = await renamed(task)
    note(taskId, 'publish', { ja: `${task.branch} を push しています`, en: `Pushing ${task.branch}` })
    // The repository's pre-push hook would run here, outside the task's environment, without its tools; its checks ran in the stages.
    await git(task, [...gitAuth(), 'push', '-q', '--no-verify', '-u', 'origin', task.branch!])
    const label = labelOf(repo)
    const body = [task.pr_body ?? task.summary ?? '', ...(label ? [label] : [])].join('\n\n')
    const url = await must(
      'gh',
      ['pr', 'create', '--draft', '--repo', repo.github, ...(repo.base ? ['--base', repo.base] : []), '--head', task.branch!, '--title', title, '--body', body],
      { cwd: workDir(task), env: ghEnv() },
    )
    const pr = url.trim().split('\n').pop() ?? ''
    const commit = (await git(task, ['rev-parse', '--short', 'HEAD'])).trim()
    set(taskId, { status: 'done', stage: null, pr_url: pr || null, pr_state: pr ? 'open' : null })
    conclude(taskId, 'publish', 'PR', [
      // As a link with an end of its own: a bare address takes the words after it into the link.
      { title: 'Pull request', type: 'text', value: { ja: `[${pr}](${pr})（draft）`, en: `[${pr}](${pr}) (draft)` } },
      {
        title: { ja: '向き先', en: 'Target' },
        type: 'text',
        value: { ja: `${repo.github} の ${repo.base ?? '既定のブランチ'}`, en: `${repo.base ?? 'the default branch'} of ${repo.github}` },
      },
      { title: { ja: 'ブランチ', en: 'Branch' }, type: 'text', value: task.branch ?? '' },
      { title: { ja: 'コミット', en: 'Commit' }, type: 'text', value: `${commit} ${title}` },
    ])
    await teardown(task)
  } catch (error) {
    // A base branch that moved under a goal's task is no failure of the task: it is sent back to take the base in.
    note(taskId, 'publish', said(error), inLanguage(said(error), 'en').startsWith(BASE_MOVED.en) ? 'info' : 'error')
    // Back to review: the work is intact and publishing can be tried again.
    set(taskId, { status: 'review', stage: null, error: toColumn(said(error)) })
  }
}
