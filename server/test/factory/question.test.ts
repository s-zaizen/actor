import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * A question the operator asks a task that waits for review: the server answers it from the task's record, on the
 * model of the task's last stage, without a node or a container, and the task goes on waiting. Nothing is sent back.
 */
describe('a question asked while a task waits', () => {
  let factory: Factory

  const ask = (task: Task, text: string) => factory.act(task, 'ask', { text })
  type Said = { stage: string | null; level?: string; text?: unknown; error?: boolean }
  /** The questions and answers in the task's record, where each went. */
  const talk = (id: string): Said[] =>
    factory
      .record(id)
      .map(event => ({ stage: event.stage, ...(event.data as Omit<Said, 'stage'>) }))
      .filter(data => data.level === 'question' || data.level === 'answer')
  /** The server's own calls of the stand-in for Claude Code whose prompt has `text`. */
  const asked = (text: string) => factory.calls('claude').filter(call => call.kind === 'consult' && String(call.prompt).includes(text))
  const answered = (id: string) => factory.eventually(() => talk(id).find(data => data.level === 'answer'), 'the answer')

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } } })
  })

  after(() => factory.stop())

  describe('in the review of its changes', () => {
    let task: Task
    let stages: number
    let events: number

    before(async () => {
      factory.claude([
        { stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hello, ${name}!`\n' } },
        { stage: 'consult', prompt: 'How much faster is it now?', answer: { answer: 'About **twice** as fast.' }, cost: 0.02 },
      ])
      task = await factory.until((await factory.request('app', 'Add an exclamation mark.', { model: 'claude-opus-5-5' })).id, 'review')
      stages = factory.stages(task.id).length
      events = factory.record(task.id).length
      assert.equal((await ask(task, 'How much faster is it now?')).status, 200)
      await answered(task.id)
    })

    it('is answered from the record, on the model of the last stage, and shows in the review', () => {
      assert.deepEqual(talk(task.id), [
        { stage: null, type: 'actor', level: 'question', text: 'How much faster is it now?' },
        { stage: null, type: 'actor', level: 'answer', text: 'About **twice** as fast.' },
      ])
      const [call] = asked('How much faster is it now?')
      assert.equal(call.model, 'claude-opus-5-5')
      const prompt = String(call.prompt)
      assert.match(prompt, /# The request\n\nAdd an exclamation mark\./)
      assert.match(prompt, /# What the stages reported\n\n## /)
      assert.ok(prompt.includes('+export const greet = name => `Hello, ${name}!`'))
      assert.match(prompt, /# The question\n\nHow much faster is it now\?$/)
    })

    it('starts nothing on the node, and the task waits as it did, its cost counted', async () => {
      assert.equal(factory.stages(task.id).length, stages)
      // Besides the question and the answer, nothing came into the record: no preparation, no stage.
      assert.equal(factory.record(task.id).length, events + 2)
      const now = await factory.task(task.id)
      assert.deepEqual([now.status, now.stage], ['review', null])
      assert.equal(Math.round((now.cost_usd - task.cost_usd) * 100), 2)
    })

    it('goes into the next question, and the task can be approved after it', async () => {
      factory.claude([{ stage: 'consult', prompt: 'And by hand?', answer: { answer: 'Not by hand.' } }])
      await ask(task, 'And by hand?')
      await factory.eventually(() => talk(task.id).filter(data => data.level === 'answer').length === 2, 'the second answer')
      assert.match(
        String(asked('And by hand?')[0].prompt),
        /# What was said\n\n- The operator asked: How much faster is it now\?\n- You answered: About \*\*twice\*\* as fast\./,
      )
      await factory.act(task, 'approve')
      assert.equal((await factory.until(task.id, 'done')).status, 'done')
    })
  })

  describe('after a stage it is held at', () => {
    it('is answered under that stage, and the task still waits after it', async () => {
      factory.claude([{ stage: 'consult', prompt: 'Does the plan rename anything?', answer: { answer: 'No.' } }])
      let task = await factory.request('app', 'Say hi instead of hello.', { hold: 'plan' })
      task = await factory.until(task.id, held => held.status === 'review' && held.stage === 'plan')
      await ask(task, 'Does the plan rename anything?')
      await answered(task.id)
      assert.deepEqual(
        talk(task.id).map(data => [data.stage, data.level]),
        [
          ['plan', 'question'],
          ['plan', 'answer'],
        ],
      )
      const now = await factory.task(task.id)
      assert.deepEqual([now.status, now.stage], ['review', 'plan'])
    })
  })

  describe('that cannot be answered', () => {
    it('says why where the answer would be, and the task goes on waiting', async () => {
      factory.claude([{ stage: 'consult', prompt: 'Why this name?', error: 'API Error: 529 Overloaded' }])
      const task = await factory.until((await factory.request('app', 'Add a farewell.')).id, 'review')
      await ask(task, 'Why this name?')
      const answer = await answered(task.id)
      assert.equal(answer.error, true)
      assert.match(JSON.stringify(answer.text), /529 Overloaded/)
      assert.equal((await factory.task(task.id)).status, 'review')
    })
  })

  it('is refused while the task is at work', async () => {
    factory.claude([{ stage: 'plan', hold: 'asked-while-planning' }])
    const task = await factory.request('app', 'Add a greeting in French.')
    await factory.until(task.id, 'running')
    assert.equal((await ask(task, 'Is it done?')).status, 409)
    factory.release('asked-while-planning')
  })
})
