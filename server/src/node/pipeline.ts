import { ATTACHMENTS, attachmentsOf } from '../core/attachments.ts'
import { ghEnv } from '../core/credentials.ts'
import { must, run } from '../core/exec.ts'
import { labelOf } from '../core/factory.ts'
import { branchName } from '../core/template.ts'
import type { Factory } from '../core/factory.ts'
import { TOOLS_DIR } from '../core/equipment.ts'
import { Problem, inLanguage, said, stacked, toColumn } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import type { Job } from '../core/protocol.ts'
import type { ModelSource } from '../core/source.ts'
import type { Task } from '../core/task.ts'
import { companions, scratch } from './companions.ts'
import { cacheVolumes, teardown } from './containers.ts'
import { up } from './devcontainer.ts'
import { equip } from './equip.ts'
import { clone, currentDiff, git } from './git.ts'
import { arrived, conclude, emit, getTask, note, operatorEnv, pending, progress, recipeNow, set, stopped, workDir } from './job.ts'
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
    // The tools are kept in a cache of the repository, so that only its first task on a node downloads them.
    const environment = await up(
      task,
      repo.github,
      true,
      await cacheVolumes(repo.github, [...(recipeNow?.caches ?? []), ...(job.equipment?.tools.length ? [TOOLS_DIR] : [])]),
      recipeNow?.install,
    )
    // An application a preview left running here would hold the port the work wants for its own.
    await endApplication(task)
    const recipe = await companions(task, factory, repo)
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
    for (;;) {
      const heard = (pending.get(taskId)?.splice(0) ?? []).map(text => `## Message from the operator during the run\n\n${text}`)
      // Files that came with those words are in the clone before the stage that hears them.
      const files = arrived.get(taskId)
      if (files !== undefined) {
        arrived.delete(taskId)
        task = { ...task, attachments: files }
        await fetchAttachments(task)
      }
      // Said during the last stage that ran: nothing is left to hear it, so that stage runs once more.
      if (!stage && heard.length) stage = last
      if (!stage) break
      const words = [job.feedback, ...heard].filter(Boolean).join('\n\n')
      const result = await runStage(task, factory, stage, words, recipe)
      task = result.task
      job.feedback = ''
      last = stage
      ran = result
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
    note(taskId, 'publish', said(error), 'error')
    // Back to review: the work is intact and publishing can be tried again.
    set(taskId, { status: 'review', stage: null, error: toColumn(said(error)) })
  }
}
