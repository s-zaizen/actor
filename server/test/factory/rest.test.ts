import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * The containers of a task nobody works on: one that waits for review, or one that failed. After a while
 * (`ACTOR_REVIEW_IDLE_MINUTES`, here a fraction of a second) they are stopped and kept; the task's next run
 * starts them again.
 */
describe('the containers of a task that waits', () => {
  let factory: Factory

  /** How many of the task's containers run. */
  const running = (task: Task) =>
    factory.docker().containers.filter(container => container.running && container.labels['devcontainer.local_folder']?.includes(`/work/${task.id}/`)).length

  /** Until `check` holds, or fail after ten seconds. */
  async function eventually(check: () => boolean): Promise<void> {
    for (let tries = 0; tries < 100 && !check(); tries++) await new Promise(resolve => setTimeout(resolve, 100))
    assert.ok(check())
  }

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } },
      env: { ACTOR_REVIEW_IDLE_MINUTES: '0.01' },
    })
  })

  after(() => factory.stop())

  it('are stopped once a task has waited for review, and the task can still be approved', async () => {
    const task = await factory.until((await factory.request('app', 'Add a farewell.')).id, 'review')
    await eventually(() => running(task) === 0)
    await eventually(() => factory.notes(task.id).some(note => note.includes('waited 0.01 minutes for review, so the containers')))
    await factory.act(task, 'approve')
    assert.equal((await factory.until(task.id, 'done')).status, 'done')
  })

  it('are stopped once a task has stayed failed, and started again when it is run again', async () => {
    factory.claude([{ stage: 'implement', error: 'API Error: 529 Overloaded', times: 1 }])
    const task = await factory.until((await factory.request('app', 'Add a greeting in French.')).id, 'failed')
    await eventually(() => running(task) === 0)
    await eventually(() =>
      factory
        .notes(task.id)
        .some(
          note =>
            note ===
            'info implement: The task stayed failed for 0.01 minutes, so the containers of its environment were stopped (1). Run again, the task starts them again.',
        ),
    )
    await factory.act(task, 'retry')
    assert.equal((await factory.until(task.id, 'review')).status, 'review')
  })
})
