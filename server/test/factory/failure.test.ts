import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Localized } from '../../src/core/i18n.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * What becomes of a task when something goes wrong: Claude Code fails or dies, the operator stops it, the
 * environment does not start, the pull request cannot be opened. And what is left of one that is discarded.
 */
describe('a task that does not go well', () => {
  let factory: Factory

  const asked = (id: string) => factory.stages(id)
  const stages = (id: string) => asked(id).map(call => call.kind)
  const send = (task: Task, action: string) => factory.act(task, action)
  /** A task's error in English: the column holds the text itself, or the JSON of its translations. */
  const errorOf = (task: Task) => {
    const text: Localized = task.error?.startsWith('{') ? (JSON.parse(task.error) as Localized) : (task.error ?? '')
    return typeof text === 'string' ? text : text.en
  }

  before(async () => {
    factory = await Factory.start({
      repositories: {
        'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' },
        'acme/fresh': { 'README.md': '# fresh\n' },
      },
    })
  })

  after(() => factory.stop())

  describe('when a stage ends in an error', () => {
    let task: Task

    before(async () => {
      factory.claude([{ stage: 'implement', error: 'API Error: 529 Overloaded', cost: 0.3, times: 1 }])
      task = await factory.until((await factory.request('app', 'Add an exclamation mark.')).id, 'failed')
    })

    it("fails with Claude Code's own words, at the stage it was in", () => {
      assert.equal(task.error, 'API Error: 529 Overloaded')
      assert.equal(task.stage, 'implement')
      assert.equal(factory.notes(task.id).at(-1), 'error implement: API Error: 529 Overloaded')
    })

    it('counts what the failed call cost', () => {
      // The recipe and the plan at a cent each, and the call that failed.
      assert.equal(Math.round(task.cost_usd * 100), 32)
    })

    it('goes on from that stage when it is run again, and tells Claude Code how the stage ended before', async () => {
      await send(task, 'retry')
      task = await factory.until(task.id, 'review')
      assert.deepEqual(stages(task.id), ['plan', 'implement', 'implement', 'verify'])
      const [plan, , again] = asked(task.id)
      assert.match(again.prompt as string, /## Note from actor\n\nThis stage was started before and ended early: API Error: 529 Overloaded\n/)
      assert.equal(again.resumed, plan.session)
      assert.equal(task.error, null)
    })
  })

  describe('when a stage reports more than once', () => {
    let task: Task

    before(async () => {
      // A call that put a subagent in the background ends its turn with a report, and is woken to report again when the subagent has ended.
      factory.claude([
        {
          stage: 'plan',
          cost: 0.2,
          times: 1,
          early: [{ plan: { approach: 'The subagent has not answered yet.' } }],
          answer: { plan: { approach: 'Add the mark where the subagent found the greeting.' } },
        },
      ])
      task = await factory.until((await factory.request('app', 'Add an exclamation mark.')).id, 'review')
    })

    it('keeps the last report, made when everything had ended', () => {
      const reports = factory.record(task.id).filter(event => event.stage === 'plan' && (event.data as { level?: string }).level === 'report')
      assert.equal(reports.length, 1)
      const [approach] = (reports[0].data as { sections: { value: unknown }[] }).sections
      assert.equal(approach.value, 'Add the mark where the subagent found the greeting.')
    })

    it('counts what the call cost once, though each of its turns says what the session has cost', () => {
      const results = factory.record(task.id).filter(event => event.stage === 'plan' && (event.data as { type?: string }).type === 'result')
      assert.equal(results.length, 2)
      // The plan, and the two stages after it at a cent each.
      assert.equal(Math.round(task.cost_usd * 100), 22)
    })
  })

  describe('when Claude Code ends without a result', () => {
    it('says how it ended and what memory its containers held', async () => {
      factory.claude([{ stage: 'plan', exit: 137, times: 1 }])
      const task = await factory.until((await factory.request('app', 'Say goodbye.')).id, 'failed')
      const [first, memory] = errorOf(task).split('\n')
      assert.match(first, /^Claude Code ended without a result \(exit 137, ended by SIGKILL; 0 min after it started\)\.$/)
      assert.equal(
        memory,
        'Memory: the containers peaked at 1.0 GiB of a 8.0 GiB limit; the kernel ended 0 process(es) for want of memory, so memory is not the cause and something inside the environment most likely ended the process.',
      )
    })

    it('says so when the kernel ended a process at the memory limit', async () => {
      factory.claude([{ stage: 'plan', hold: 'memory', exit: 137, times: 1 }])
      const task = await factory.request('app', 'Say good night.')
      await factory.eventually(() => stages(task.id).includes('plan'), 'the plan to start')
      factory.standins.update('memory', {} as Record<string, object>, kills => void (kills[`actor-${task.id}-app`] = { oom: 1, oom_kill: 1 }))
      factory.release('memory')
      const failed = await factory.until(task.id, 'failed')
      assert.match(
        errorOf(failed),
        /^A process was ended at the memory limit \(8 GiB\)\. Give this repository more memory in the factory's settings, then "Run again"\.\n/,
      )
    })
  })

  describe('when the operator stops it', () => {
    let task: Task

    before(async () => {
      factory.claude([{ stage: 'implement', hold: 'never', times: 1 }])
      task = await factory.request('app', 'Add a question mark.')
      await factory.eventually(() => stages(task.id).includes('implement'), 'the implement stage to start')
      assert.equal((await send(task, 'stop')).status, 200)
      task = await factory.until(task.id, 'failed')
    })

    it('ends the stage and says that it was stopped', () => {
      assert.equal(errorOf(task), 'Stopped.')
      assert.equal(factory.notes(task.id).at(-1), 'error implement: Stopped.')
    })

    it('can be run again from the stage it was stopped in', async () => {
      await send(task, 'retry')
      task = await factory.until(task.id, 'review')
      assert.deepEqual(stages(task.id), ['plan', 'implement', 'implement', 'verify'])
      assert.match(asked(task.id)[2].prompt as string, /This stage was started before and ended early: Stopped\./)
    })
  })

  describe('when the environment does not start', () => {
    it('fails with the end of what the start printed, and says so when the disk looks full', async () => {
      factory.standins.break('devcontainer up', { times: 1, message: 'failed to register layer: no space left on device' })
      const task = await factory.until((await factory.request('fresh', 'Add a licence.')).id, 'failed')
      assert.equal(
        errorOf(task),
        "Could not start the standard image. Docker's disk seems to be short of room.\nfailed to register layer: no space left on device",
      )
      assert.equal(task.stage, 'prepare')
      assert.deepEqual(stages(task.id), [])
    })

    it('creates it from the start when the saved one is what does not start', async () => {
      // `app` has a saved environment from the tasks above.
      const saved = factory.docker().images.map(image => image.name)
      assert.equal(saved.length, 1)
      factory.standins.break('devcontainer up', { times: 1, saved: true, message: 'OCI runtime create failed' })
      factory.claude([])
      const task = await factory.until((await factory.request('app', 'Add a semicolon.')).id, 'review')
      const notes = factory.notes(task.id)
      assert.ok(notes.includes('info prepare: It could not be started from the saved environment, so it is created from the start\nOCI runtime create failed'))
      const ups = factory.calls('devcontainer').filter(call => call.args[0] === 'up' && call.args[2].includes(task.id))
      assert.deepEqual(
        ups.map(call => (call.config as { image: string }).image.split(':')[0]),
        ['actor-env-acme-app', 'mcr.microsoft.com/devcontainers/base'],
      )
      // Saved again, from the environment that did start.
      assert.deepEqual(
        factory.docker().images.map(image => image.name),
        saved,
      )
    })
  })

  describe('when the pull request cannot be opened', () => {
    let task: Task

    before(async () => {
      factory.claude([{ stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hey, ${name}`\n' } }])
      task = await factory.until((await factory.request('app', 'Say hey.')).id, 'review')
      factory.standins.break('gh pr create', { times: 1, message: 'pull request create failed: GraphQL: was submitted too quickly' })
      await send(task, 'approve')
      task = await factory.until(task.id, found => found.status === 'review' && found.error !== null)
    })

    it('comes back to the review with what gh said, the work intact', async () => {
      assert.match(task.error!, /^gh pr exited with 1\npull request create failed: GraphQL: was submitted too quickly$/)
      assert.equal(task.pr_url, null)
      assert.match((await factory.api(`/api/tasks/${task.id}/diff`)).body.diff, /Hey, \$\{name\}/)
    })

    it('is opened on the next approval, from the one commit made the first time', async () => {
      await send(task, 'approve')
      task = await factory.until(task.id, 'done')
      const remote = factory.remote('acme/app')
      assert.equal(remote.git('rev-list', '--count', `main..${task.branch}`).trim(), '1')
      assert.equal(factory.pulls().at(-1)!.head, task.branch)
      assert.equal(task.error, null)
    })
  })

  describe('a discarded task', () => {
    const gone = async (task: Task) => {
      await factory.eventually(() => !existsSync(join(factory.data, 'work', task.id)), "the task's folder to be removed")
      assert.deepEqual(
        factory.docker().containers.filter(container => container.name.includes(task.id)),
        [],
      )
    }

    it('leaves no clone and no container on its node when it waited for review', async () => {
      factory.claude([])
      let task = await factory.until((await factory.request('app', 'Add a colon.')).id, 'review')
      assert.ok(existsSync(join(factory.data, 'work', task.id)))
      await send(task, 'discard')
      task = await factory.until(task.id, 'discarded')
      await gone(task)
      assert.equal(task.stage, null)
    })

    it('is stopped first when it was at work', async () => {
      factory.claude([{ stage: 'plan', hold: 'never', times: 1 }])
      let task = await factory.request('app', 'Add a dash.')
      await factory.eventually(() => stages(task.id).includes('plan'), 'the plan to start')
      await send(task, 'discard')
      task = await factory.until(task.id, 'discarded')
      await gone(task)
    })

    it('takes no further action', async () => {
      const task = (await factory.api('/api/tasks')).body.find((listed: Task) => listed.status === 'discarded')
      for (const action of ['approve', 'retry', 'stop', 'discard', 'message']) assert.equal((await send(task, action)).status, 409, action)
    })
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
