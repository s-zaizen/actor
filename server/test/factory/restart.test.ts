import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Node } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * The server stops and starts again, as it does when a new version is put in its place, while its node goes on
 * with what it was doing: a job belongs to the node's agent, and its messages wait there for the server.
 */
describe('the server restarts while its node works on', () => {
  let factory: Factory
  let worker: Node

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } }, local: false })
    // Room for one task of the default size.
    worker = await factory.node('worker', { cpus: 4 })
  })

  after(() => factory.stop())

  describe('with a task at work and another waiting for room', () => {
    let atWork: Task
    let waiting: Task

    before(async () => {
      worker.claude([{ stage: 'implement', hold: 'implement', write: { 'greet.js': 'export const greet = name => `Hello, ${name}!`\n' }, times: 1 }])
      atWork = await factory.request('app', 'Add an exclamation mark.')
      await factory.eventually(() => worker.stages(atWork.id).some(call => call.kind === 'implement'), 'the implement stage to start')
      waiting = await factory.request('app', 'Add a question mark.')
      await factory.eventually(() => factory.notes(waiting.id).some(note => note.includes('Waiting for room')), 'the second task to wait')
      await factory.restart()
    })

    it('finds both as they were', async () => {
      assert.deepEqual([(await factory.task(atWork.id)).status, (await factory.task(waiting.id)).status], ['running', 'queued'])
    })

    it('hears the rest of the running task from its node, and brings it to the review', async () => {
      worker.release('implement')
      atWork = await factory.until(atWork.id, 'review')
      assert.deepEqual(
        worker.stages(atWork.id).map(call => call.kind),
        ['plan', 'implement', 'verify'],
      )
      assert.match((await factory.api(`/api/tasks/${atWork.id}/diff`)).body.diff, /Hello, \$\{name\}!/)
      const reports = factory.notes(atWork.id).filter(note => note.startsWith('report '))
      assert.deepEqual(reports, ['report prepare: Environment', 'report plan: Plan', 'report implement: Implement', 'report verify: Verify'])
    })

    it('starts the task that waited once there is room again', async () => {
      waiting = await factory.until(waiting.id, 'review')
      assert.equal(waiting.node, 'worker')
    })

    it('notes its own start in the journal each time', async () => {
      const { body } = await factory.api('/api/journal')
      const starts = body.entries.filter((entry: { kind: string }) => entry.kind === 'start')
      assert.equal(starts.length, 2)
      assert.deepEqual(starts[0].text, { ja: 'サーバーが起動しました', en: 'The server started' })
    })
  })

  it('starts a task that was sent back and waited for room where it was sent back to, with the words', async () => {
    worker.claude([{ stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hello, ${name}?!`\n' } }])
    let sentBack = await factory.until((await factory.request('app', 'Add both marks.')).id, 'review')
    // Another task takes the node's room and holds it.
    worker.claude([
      { stage: 'implement', prompt: 'Add a colon', hold: 'colon', times: 1 },
      { stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hello, ${name}!?`\n' } },
    ])
    const atWork = await factory.request('app', 'Add a colon.')
    await factory.eventually(() => worker.stages(atWork.id).some(call => call.kind === 'implement'), 'the implement stage to start')
    await factory.act(sentBack, 'message', { text: 'The other way round.' })
    await factory.eventually(() => factory.notes(sentBack.id).some(note => note.includes('Waiting for room')), 'the sent-back task to wait')
    await factory.restart()
    worker.release('colon')
    await factory.until(atWork.id, 'review')
    sentBack = await factory.until(sentBack.id, 'review')
    const calls = worker.stages(sentBack.id)
    // Planning is not repeated, and the stage it starts with hears what the operator wrote.
    assert.deepEqual(
      calls.map(call => call.kind),
      ['plan', 'implement', 'verify', 'implement', 'verify'],
    )
    assert.match(calls[3].prompt as string, /The other way round\./)
  })

  it('keeps a task that waits for review, and can still open its pull request', async () => {
    worker.claude([{ stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hi, ${name}`\n' } }])
    let task = await factory.until((await factory.request('app', 'Say hi.')).id, 'review')
    await factory.restart()
    assert.equal((await factory.task(task.id)).status, 'review')
    // The node has to be heard from again before it can be handed the job.
    await factory.eventually(async () => (await factory.api('/api/nodes')).body.nodes[0].there, 'the node to ask for work again')
    await factory.act(task, 'approve')
    task = await factory.until(task.id, 'done')
    assert.equal(factory.pulls().at(-1)!.head, task.branch)
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(worker.notUnderstood(), [])
  })
})
