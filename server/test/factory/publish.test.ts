import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'

/**
 * What the approval publishes is what the review showed, whatever state the agent left the clone's git in, and
 * nothing of the clone runs on the node while it is published.
 */
describe('publishing a task whose clone is not as actor left it', () => {
  let factory: Factory

  before(async () => {
    factory = await Factory.start({
      repositories: {
        'acme/branch': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' },
        'acme/hook': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' },
        'acme/cost': { 'README.md': '# cost\n' },
      },
    })
  })

  after(() => factory.stop())

  it("pushes the work under the task's branch when the agent left the clone on a branch of its own", async () => {
    const remote = factory.remote('acme/branch')
    factory.claude([
      {
        stage: 'implement',
        write: {
          'greet.js': 'export const greet = name => `Hey, ${name}`\n',
          // What `git checkout -b feature/x` leaves: a new branch at the same commit, and HEAD on it.
          '.git/refs/heads/feature/x': `${remote.head('main')}\n`,
          '.git/HEAD': 'ref: refs/heads/feature/x\n',
        },
      },
    ])
    let task = await factory.until((await factory.request('branch', 'Say hey.')).id, 'review')
    await factory.act(task, 'approve')
    task = await factory.until(task.id, 'done')
    assert.equal(remote.git('rev-list', '--count', `main..${task.branch}`).trim(), '1')
    assert.equal(remote.read(task.branch!, 'greet.js'), 'export const greet = name => `Hey, ${name}`\n')
  })

  it("runs none of the clone's hooks on the node", async () => {
    factory.claude([{ stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hey, ${name}`\n' } }])
    let task = await factory.until((await factory.request('hook', 'Say hey.')).id, 'review')
    // What a hook manager installed in the environment leaves in the clone: hooks that need the environment's tools.
    const hooks = join(factory.data, 'work', task.id, 'hook', '.git', 'hooks')
    const ran = join(factory.dir, 'a-hook-ran-on-the-node')
    mkdirSync(hooks, { recursive: true })
    for (const hook of ['pre-commit', 'post-checkout', 'commit-msg']) {
      writeFileSync(join(hooks, hook), `#!/bin/sh\ntouch '${ran}'\necho "lint-staged: not found" >&2\nexit 127\n`)
      chmodSync(join(hooks, hook), 0o755)
    }
    await factory.act(task, 'approve')
    task = await factory.until(task.id, found => found.status === 'done' || (found.status === 'review' && found.error !== null))
    assert.deepEqual([task.status, task.error, existsSync(ran)], ['done', null, false])
  })

  it('counts a continued session once, also when a call of another session came between its stages', async () => {
    factory.claude([
      { stage: 'recipe', cost: 0.02 },
      { stage: 'plan', cost: 1 },
      { stage: 'implement', cost: 1 },
      { stage: 'verify', cost: 1 },
    ])
    let task = await factory.until((await factory.request('cost', 'Do it.')).id, 'review')
    assert.equal(task.cost_usd, 3.02)
    // The recipe is worked out again by a call with a session of its own, before the stages go on in theirs.
    assert.equal((await factory.api('/api/recipes/cost/reset', { method: 'POST', body: {} })).status, 200)
    await factory.act(task, 'message', { text: 'Once more.' })
    task = await factory.until(task.id, again => again.status === 'review' && again.cost_usd > 3.02)
    assert.equal(Math.round(task.cost_usd * 100) / 100, 5.04)
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
