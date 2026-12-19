import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory, shippedFor } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * The stages' gates turned off for the whole factory (`gates: false`), and a task that chooses otherwise. The
 * shipped plan stage has a gate; here the stand-in always finds that its condition holds.
 */
describe('gates turned off', () => {
  let factory: Factory

  const kinds = (id: string) => factory.stages(id).map(call => String(call.kind))
  const heldAt = (stage: string) => (task: Task) => task.status === 'review' && task.stage === stage

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } },
      definition: `${shippedFor({ app: 'acme/app' })}gates: false\n`,
    })
    factory.claude([{ stage: 'plan', answer: { gate: { open: true, reason: 'It changes the public API.' } } }])
  })

  after(() => factory.stop())

  it('are not judged: the task runs through to the review, and no stage is told of a gate', async () => {
    assert.equal((await factory.api('/api/config')).body.gates, false)
    const task = await factory.until((await factory.request('app', 'Rename greet to hello.')).id, 'review')
    assert.equal(task.stage, null)
    assert.deepEqual(kinds(task.id), ['plan', 'implement', 'verify'])
    const [plan] = factory.stages(task.id)
    assert.ok(!(plan.parts as string[]).includes('gate'))
    assert.ok(!factory.notes(task.id).some(note => note.includes('has to look before the task goes on')))
  })

  it('hold a task that was asked to judge them', async () => {
    const task = await factory.until((await factory.request('app', 'Rename greet to hi.', { gates: 'on' })).id, heldAt('plan'))
    assert.equal(task.gates, 'on')
    assert.deepEqual(kinds(task.id), ['plan'])
    assert.ok(factory.notes(task.id).includes('info plan: The operator has to look before the task goes on: It changes the public API.'))
  })

  it('are judged as the original judged them by a repeat of it', async () => {
    const original = await factory.until((await factory.request('app', 'Rename greet to hey.', { gates: 'on' })).id, heldAt('plan'))
    const repeat = (await factory.api<Task>(`/api/tasks/${original.id}/repeat`, { body: {} })).body
    assert.equal(repeat.gates, 'on')
  })

  it('are asked for as on or off, and nothing else', async () => {
    const answer = await factory.api('/api/tasks', { body: { repo: 'app', prompt: 'Do it.', gates: 'sometimes' } })
    assert.deepEqual([answer.status, answer.body.error.en], [400, 'gates is on or off.'])
  })

  it('are turned on again from the settings page, and off again, the file saying so', async () => {
    const config = (await factory.api('/api/config')).body
    const save = (gates: boolean) =>
      factory.api('/api/factory', {
        body: {
          repositories: config.repositories.map((repo: { name: string; github: string; base: string }) => ({
            name: repo.name,
            github: repo.github,
            base: repo.base,
          })),
          stages: config.stages,
          model: config.model,
          gates,
        },
      })
    assert.equal((await save(true)).status, 200)
    assert.equal((await factory.api('/api/config')).body.gates, true)
    assert.doesNotMatch((await factory.api('/api/factory/yaml')).body.text, /^gates:/m)
    assert.equal((await save(false)).status, 200)
    assert.equal((await factory.api('/api/config')).body.gates, false)
    assert.match((await factory.api('/api/factory/yaml')).body.text, /^gates: false$/m)
  })
})
