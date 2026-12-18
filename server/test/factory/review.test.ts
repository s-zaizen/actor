import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory, shippedFor } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * What the operator and the stages themselves do to a task's path: sending it back, holding it after a stage,
 * a gate that opens, a stage that is skipped, and words said while a stage runs.
 */

/** A stage of a repository's own line, with a report of one field. */
const stage = (id: string, title: string, more: object = {}) => ({
  id,
  title: { ja: title, en: title },
  instructions: `Stage ${id}.\n\n{{task}}`,
  report: [{ key: 'summary', title: { ja: '概要', en: 'Summary' }, type: 'text' }],
  ...more,
})

/** The shipped line for `app`; for `docs` a line of its own, whose second stage is skipped on a condition. */
const definition = shippedFor({
  app: 'acme/app',
  docs: {
    github: 'acme/docs',
    base: 'main',
    stages: [stage('draft', 'Draft'), stage('proofread', 'Proofread', { skip: 'Only a typo was fixed.' }), stage('summary', 'Summary')],
  },
})

describe("a task's path, as the operator and the stages bend it", () => {
  let factory: Factory

  const asked = (id: string) => factory.stages(id)
  const stages = (id: string) => asked(id).map(call => call.kind)
  const send = (task: Task, action: string, body?: object) => factory.act(task, action, body)
  /** Held after a stage: in review, with the stage kept. */
  const heldAt = (stage: string) => (task: Task) => task.status === 'review' && task.stage === stage
  const reviewed = (task: Task) => task.status === 'review' && task.stage === null

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' }, 'acme/docs': { 'README.md': '# docs\n' } },
      definition,
    })
  })

  after(() => factory.stop())

  describe('sent back from the review', () => {
    let task: Task

    before(async () => {
      factory.claude([{ stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hello, ${name}!`\n' } }])
      task = await factory.request('app', 'Add an exclamation mark.')
      task = await factory.until(task.id, 'review')
      assert.equal((await send(task, 'message', { text: 'Use two exclamation marks.' })).status, 200)
      task = await factory.until(task.id, 'review')
    })

    it('does the stages after the first again, and does not plan anew', () => {
      assert.deepEqual(stages(task.id), ['plan', 'implement', 'verify', 'implement', 'verify'])
    })

    it("gives the operator's words to the first of them, in the session the task had", () => {
      const [plan, , , implement, verify] = asked(task.id)
      assert.match(implement.prompt as string, /## Comments from the operator's review\n\nUse two exclamation marks\./)
      assert.doesNotMatch(verify.prompt as string, /Use two exclamation marks/)
      assert.equal(implement.resumed, plan.session)
    })

    it('keeps the words in the record, and the clone it had', () => {
      const notes = factory.notes(task.id)
      assert.ok(notes.includes('feedback -: Use two exclamation marks.'))
      assert.equal(notes.filter(note => note.startsWith('info prepare: Fetching')).length, 1)
    })
  })

  describe('told to wait after a stage', () => {
    let task: Task

    before(async () => {
      factory.claude([{ stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hi, ${name}`\n' } }])
      task = await factory.request('app', 'Say hi instead of hello.', { hold: 'plan' })
      task = await factory.until(task.id, heldAt('plan'))
    })

    it('waits for the operator with that stage done and the ones behind it not started', () => {
      assert.deepEqual(stages(task.id), ['plan'])
      assert.equal(factory.notes(task.id).at(-1), 'info plan: Plan is waiting for review')
    })

    it('tells the stage that the operator answers before the next one starts', () => {
      assert.match(asked(task.id)[0].prompt as string, /The operator reads this stage's report and answers before the next stage starts\./)
    })

    it('does the stage again when it is sent back, with the comments on its report', async () => {
      await send(task, 'message', { text: 'Keep the comma.' })
      task = await factory.until(task.id, heldAt('plan'))
      assert.deepEqual(stages(task.id), ['plan', 'plan'])
      assert.match(asked(task.id)[1].prompt as string, /## Comments from the operator on this stage's report\n\n[^\n]+\n\nKeep the comma\./)
    })

    it('goes on with the stages behind it when the operator approves, and then waits at the review', async () => {
      await send(task, 'approve')
      task = await factory.until(task.id, reviewed)
      assert.deepEqual(stages(task.id), ['plan', 'plan', 'implement', 'verify'])
      assert.ok(factory.notes(task.id).includes('info plan: Reviewed. Going on with the rest'))
    })

    it('becomes a pull request on the second approval', async () => {
      await send(task, 'approve')
      task = await factory.until(task.id, 'done')
      assert.equal(factory.pulls().at(-1)!.head, task.branch)
    })
  })

  describe('a gate', () => {
    it('lets the task go on when the stage finds that its condition does not hold', async () => {
      factory.claude([{ stage: 'plan', answer: { gate: { open: false, reason: 'Only a text changes.' } } }])
      const task = await factory.until((await factory.request('app', 'Fix a typo.')).id, 'review')
      assert.equal(task.stage, null)
      assert.deepEqual(stages(task.id), ['plan', 'implement', 'verify'])
    })

    it('holds the task after the stage when the stage finds that it holds, and says why', async () => {
      factory.claude([{ stage: 'plan', answer: { gate: { open: true, reason: 'It changes the public API.' } } }])
      const task = await factory.until((await factory.request('app', 'Rename greet to hello.')).id, heldAt('plan'))
      assert.deepEqual(stages(task.id), ['plan'])
      assert.ok(factory.notes(task.id).includes('info plan: The operator has to look before the task goes on: It changes the public API.'))
    })

    it('holds the task when the stage did not say', async () => {
      factory.claude([{ stage: 'plan', answer: null, result: 'I planned it.' }])
      const task = await factory.until((await factory.request('app', 'Rename greet to hi.')).id, heldAt('plan'))
      assert.ok(factory.notes(task.id).includes('error plan: This workflow did not report in the form it was given. Its answer is shown as it was written.'))
      assert.equal(task.summary, 'I planned it.')
    })
  })

  describe('a stage with a condition for being skipped', () => {
    it('runs when the stage before it finds that the condition does not hold', async () => {
      factory.claude([])
      const task = await factory.until((await factory.request('docs', 'Rewrite the introduction.')).id, 'review')
      assert.deepEqual(stages(task.id), ['draft', 'proofread', 'summary'])
      assert.deepEqual(asked(task.id)[0].parts, ['draft', 'skip'])
    })

    it('is passed over when the stage before it finds that it holds, with a note of why', async () => {
      factory.claude([{ stage: 'draft', answer: { skip: { skip: true, reason: 'One letter changed.' } } }])
      const task = await factory.until((await factory.request('docs', 'Fix the typo in the title.')).id, 'review')
      assert.deepEqual(stages(task.id), ['draft', 'summary'])
      assert.ok(factory.notes(task.id).includes('info draft: "Proofread" is skipped: One letter changed.'))
    })

    it('is still passed over when the task waited for the operator in between', async () => {
      factory.claude([{ stage: 'draft', answer: { skip: { skip: true, reason: 'One letter changed.' } } }])
      let task = await factory.until((await factory.request('docs', 'Fix another typo.', { hold: 'draft' })).id, heldAt('draft'))
      await send(task, 'approve')
      task = await factory.until(task.id, reviewed)
      assert.deepEqual(stages(task.id), ['draft', 'summary'])
    })
  })

  describe('words said while a stage runs', () => {
    it('reach the next stage', async () => {
      factory.claude([{ stage: 'implement', hold: 'implement' }])
      let task = await factory.request('app', 'Add a farewell.')
      await factory.eventually(() => stages(task.id).includes('implement'), 'the implement stage to start')
      assert.equal((await send(task, 'message', { text: 'In French, please.' })).status, 200)
      factory.release('implement')
      task = await factory.until(task.id, 'review')
      assert.deepEqual(stages(task.id), ['plan', 'implement', 'verify'])
      assert.match(asked(task.id)[2].prompt as string, /## Message from the operator during the run\n\nIn French, please\./)
      const feedback = factory.record(task.id).find(event => (event.data as { level?: string }).level === 'feedback')!
      assert.deepEqual(feedback.data, { type: 'actor', level: 'feedback', text: 'In French, please.', queued: true })
    })

    it('have the last stage run once more when it was the one running', async () => {
      factory.claude([{ stage: 'verify', hold: 'verify', times: 1 }])
      let task = await factory.request('app', 'Add a welcome.')
      await factory.eventually(() => stages(task.id).includes('verify'), 'the verify stage to start')
      await send(task, 'message', { text: 'Check it on Windows too.' })
      factory.release('verify')
      task = await factory.until(task.id, 'review')
      assert.deepEqual(stages(task.id), ['plan', 'implement', 'verify', 'verify'])
      assert.match(asked(task.id)[3].prompt as string, /## Message from the operator during the run\n\nCheck it on Windows too\./)
    })
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
