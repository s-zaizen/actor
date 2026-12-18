import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory, MODEL, shippedFor } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * A request run again from the commit it started from, under another model or effort, and the comparison of
 * the runs. And the files that come with a request, which a repeat needs as well.
 */
describe('a request run again, to compare the runs', () => {
  let factory: Factory
  let original: Task
  let repeat: Task
  let other: string

  const asked = (id: string) => factory.stages(id)
  const post = (path: string, body?: unknown) => factory.api(path, { method: 'POST', body })

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } },
      // `ghost` is a repository GitHub does not have.
      definition: shippedFor({ app: 'acme/app', ghost: 'acme/ghost' }),
    })
    factory.claude([
      { stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hello, ${name}!`\n' }, cost: 0.2 },
      {
        stage: 'verify',
        answer: {
          verify: {
            checks: [
              { command: 'node --test', result: 'passed', detail: '3 tests' },
              { command: 'npm run lint', result: 'failed', detail: '1 problem' },
            ],
          },
        },
      },
    ])
    // Another task's work, on a branch of its own as actor pushes them.
    other = factory.remote('acme/app').commit({ 'greet.js': 'export const greet = name => `Hi, ${name}!`\n' }, 'Another attempt', 'actor/tearlier')
    original = await factory.until((await factory.request('app', 'Add an exclamation mark.', { hold: 'plan' })).id, 'review')
    await post(`/api/tasks/${original.id}/approve`)
    original = await factory.until(original.id, task => task.status === 'review' && task.stage === null)
    // The base branch moves on after the original started.
    factory.remote('acme/app').commit({ 'NEWS.md': 'News.\n' }, 'Add the news')
    const answer = await post(`/api/tasks/${original.id}/repeat`, { model: 'sonnet', effort: 'low' })
    assert.equal(answer.status, 201)
    repeat = await factory.until(answer.body.id, 'review')
  })

  after(() => factory.stop())

  it('is a task of its own that names the one it repeats, with the same request', () => {
    assert.notEqual(repeat.id, original.id)
    assert.equal(repeat.repeats, original.id)
    assert.deepEqual([repeat.title, repeat.prompt, repeat.repo], [original.title, original.prompt, original.repo])
  })

  it('starts from the commit the original started from, whatever the base branch has had since', () => {
    assert.notEqual(factory.remote('acme/app').head('main'), original.base_sha)
    assert.equal(repeat.start_sha, original.base_sha)
    assert.equal(repeat.base_sha, original.base_sha)
    assert.ok(!existsSync(join(factory.data, 'work', repeat.id, 'app', 'NEWS.md')))
    assert.ok(factory.notes(repeat.id).includes(`info prepare: Fetching acme/app (${original.base_sha!.slice(0, 7)})`))
  })

  it('gets the base branch alone to work on: no branch of another task, and none of its commits', () => {
    for (const task of [original, repeat]) {
      const dir = join(factory.data, 'work', task.id, 'app')
      const git = (...words: string[]) => spawnSync('git', ['-C', dir, ...words], { encoding: 'utf8' })
      assert.deepEqual(
        git('for-each-ref', '--format=%(refname)', 'refs/remotes')
          .stdout.trim()
          .split('\n')
          .filter(ref => !ref.endsWith('/HEAD')),
        ['refs/remotes/origin/main'],
      )
      assert.notEqual(git('cat-file', '-e', `${other}^{commit}`).status, 0)
    }
  })

  it('runs under the model and the effort chosen for it', () => {
    for (const call of asked(repeat.id)) assert.deepEqual([call.model, call.effort], ['sonnet', 'low'])
    // The original runs with the definition's: the shipped stages plan and verify with an effort of their own.
    assert.deepEqual(
      asked(original.id).map(call => [call.kind, call.model, call.effort]),
      [
        ['plan', MODEL, 'high'],
        ['implement', MODEL, null],
        ['verify', MODEL, 'high'],
      ],
    )
  })

  it('runs through to the review, whatever stage the original waited at', () => {
    assert.equal(original.hold, 'plan')
    assert.equal(repeat.hold, null)
    assert.deepEqual(
      asked(repeat.id).map(call => call.kind),
      ['plan', 'implement', 'verify'],
    )
  })

  it('never becomes a pull request', async () => {
    const answer = await post(`/api/tasks/${repeat.id}/approve`)
    assert.equal(answer.status, 409)
    assert.match(answer.body.error.en, /^A repeat is there to be compared and does not become a pull request\./)
    assert.equal((await factory.task(repeat.id)).status, 'review')
    assert.deepEqual(factory.pulls(), [])
  })

  it('is set beside the original: what each ran with, what it cost and how its checks went', async () => {
    const { body } = await factory.api(`/api/tasks/${original.id}/comparison`)
    assert.equal(body.original, original.id)
    assert.equal(body.repeatable, true)
    const runs = body.runs.map((run: Record<string, unknown>) => ({
      id: run.id,
      repeat: run.repeat,
      reviewed: run.reviewed,
      model: run.model,
      effort: run.effort,
      turns: run.turns,
      checks: run.checks,
    }))
    const checks = { passed: 1, failed: 1, skipped: 0 }
    // The stages of the original ran with efforts that differ: each is named in turn.
    assert.deepEqual(runs, [
      { id: original.id, repeat: false, reviewed: true, model: MODEL, effort: 'high · — · high', turns: 3, checks },
      { id: repeat.id, repeat: true, reviewed: true, model: 'sonnet', effort: 'low', turns: 3, checks },
    ])
    for (const run of body.runs) assert.ok(run.cost > 0.2 && run.tokens > 0, JSON.stringify(run))
  })

  it('gives the same comparison when asked of the repeat', async () => {
    const [ofOriginal, ofRepeat] = await Promise.all([original, repeat].map(task => factory.api(`/api/tasks/${task.id}/comparison`)))
    assert.deepEqual(ofRepeat.body, ofOriginal.body)
  })

  it('repeats the original when it is itself repeated, so the runs of one request stay one comparison', async () => {
    const { body } = await post(`/api/tasks/${repeat.id}/repeat`, {})
    assert.equal(body.repeats, original.id)
    assert.equal(body.model, null)
    await factory.until(body.id, 'review')
    assert.equal((await factory.api(`/api/tasks/${original.id}/comparison`)).body.runs.length, 3)
  })

  it('stays in the comparison as it stood in review once it is discarded', async () => {
    await post(`/api/tasks/${repeat.id}/discard`)
    await factory.until(repeat.id, 'discarded')
    const { body } = await factory.api(`/api/tasks/${original.id}/comparison`)
    const run = body.runs.find((candidate: { id: string }) => candidate.id === repeat.id)
    assert.deepEqual([run.status, run.reviewed, run.checks], ['discarded', true, { passed: 1, failed: 1, skipped: 0 }])
  })

  it('is left out of what the factory counts as requests', async () => {
    const { body } = await factory.api('/api/factory-analytics')
    assert.equal(body.funnel.requested, 1)
    assert.deepEqual(
      body.tasks.map((task: { id: string }) => task.id),
      [original.id],
    )
  })

  it('refuses a model or an effort that cannot be one', async () => {
    assert.equal((await post(`/api/tasks/${original.id}/repeat`, { effort: 'enormous' })).status, 400)
    assert.equal((await post(`/api/tasks/${original.id}/repeat`, { model: 'two words' })).status, 400)
  })

  it('cannot be asked of a task that never got as far as its clone', async () => {
    const failed = await factory.until((await factory.request('ghost', 'Haunt the repository.')).id, 'failed')
    assert.equal(failed.base_sha, null)
    const answer = await post(`/api/tasks/${failed.id}/repeat`, {})
    assert.equal(answer.status, 409)
    assert.match(answer.body.error.en, /has not got as far as its clone/)
  })

  describe('a request that came with files', () => {
    let withFiles: Task

    before(async () => {
      const form = new FormData()
      form.set('repo', 'app')
      form.set('prompt', 'Greet everybody in the list.')
      form.append('files', new File(['Ann\nBob\n'], 'names.txt'))
      form.append('files', new File(['{"loud":true}'], 'options.json'))
      // Where each file goes: a browser gives the path of a file dropped with its folder.
      form.set('paths', JSON.stringify(['lists/names.txt', '../options.json']))
      const answer = await factory.api<Task>('/api/tasks', { body: form })
      assert.equal(answer.status, 201)
      withFiles = await factory.until(answer.body.id, 'review')
    })

    it('finds them in its clone, where git does not see them, and tells Claude Code of them', () => {
      const clone = join(factory.data, 'work', withFiles.id, 'app')
      assert.equal(readFileSync(join(clone, '.actor/attachments/lists/names.txt'), 'utf8'), 'Ann\nBob\n')
      // A path that tries to leave the folder is kept inside it.
      assert.equal(readFileSync(join(clone, '.actor/attachments/options.json'), 'utf8'), '{"loud":true}')
      const [plan] = asked(withFiles.id)
      assert.match(
        plan.prompt as string,
        /## Files from the operator\n[^\n]+\n- \.actor\/attachments\/lists\/names\.txt \(8 bytes\)\n- \.actor\/attachments\/options\.json \(13 bytes\)/,
      )
    })

    it('keeps them out of the changes', async () => {
      const { body } = await factory.api(`/api/tasks/${withFiles.id}/diff`)
      assert.doesNotMatch(body.diff, /attachments|names\.txt/)
    })

    it('hands them to a repeat', async () => {
      const again = await factory.until((await post(`/api/tasks/${withFiles.id}/repeat`, {})).body.id, 'review')
      assert.equal(again.attachments, withFiles.attachments)
      assert.equal(readFileSync(join(factory.data, 'work', again.id, 'app', '.actor/attachments/lists/names.txt'), 'utf8'), 'Ann\nBob\n')
    })

    it('cannot be repeated once its pull request is opened and the files are gone', async () => {
      await post(`/api/tasks/${withFiles.id}/approve`)
      await factory.until(withFiles.id, 'done')
      await factory.eventually(() => !existsSync(join(factory.data, 'attachments', withFiles.id)), 'the attachments to be removed')
      const answer = await post(`/api/tasks/${withFiles.id}/repeat`, {})
      assert.equal(answer.status, 409)
      assert.match(answer.body.error.en, /^The files attached to this task are gone/)
    })
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
