import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory, shippedFor } from '../support/factory.ts'
import type { Call } from '../support/standins/state.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * The whole shipped line, from the request to the review: the triage that finds out what the request is about
 * before the work, and the preparation of the pull request after it. The other tests run the work alone (`WORK` in
 * `support/factory.ts`).
 */
const LINE = ['triage', 'plan', 'implement', 'verify', 'ready']

describe('the whole shipped line', () => {
  let factory: Factory

  /** The stages a task's calls were for, the recipe left out, oldest first. */
  const asked = (id: string): Call[] => factory.calls('claude').filter(call => call.cwd.includes(`/work/${id}/`) && call.kind !== 'recipe')
  const reviewed = (task: Task) => task.status === 'review' && task.stage === null

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } },
      definition: shippedFor({ app: 'acme/app' }, LINE),
    })
  })

  after(() => factory.stop())

  it('runs every stage in order, in one conversation that the triage starts with the request', async () => {
    factory.claude([{ stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hello, ${name}!`\n' } }])
    const task = await factory.until((await factory.request('app', 'Add an exclamation mark to the greeting.')).id, reviewed)
    const calls = asked(task.id)
    assert.deepEqual(
      calls.map(call => call.kind),
      LINE,
    )
    assert.equal(calls[0].resumed, null)
    for (const call of calls.slice(1)) assert.equal(call.resumed, calls[0].session)
    assert.match(calls[0].prompt as string, /# This stage: triage[\s\S]*# How to work in every stage[\s\S]*Add an exclamation mark to the greeting\./)
    // The triage says whether the plan is needed and whether to wait; the last stage writes the pull request.
    assert.deepEqual(
      calls.map(call => call.parts),
      [['triage', 'skip', 'gate'], ['plan', 'gate'], ['implement'], ['verify'], ['ready', 'pull_request']],
    )
  })

  it('goes past the plan when the triage finds a small change with nothing to choose', async () => {
    factory.claude([{ stage: 'triage', answer: { skip: { skip: true, reason: 'One line of greet.js.' } } }])
    const task = await factory.until((await factory.request('app', 'Add a full stop to the greeting.')).id, reviewed)
    assert.deepEqual(
      asked(task.id).map(call => call.kind),
      ['triage', 'implement', 'verify', 'ready'],
    )
    assert.ok(factory.notes(task.id).includes('info triage: "Plan" is skipped: One line of greet.js.'))
  })

  it('waits after the triage when the request can be read in ways that lead to different changes', async () => {
    factory.claude([{ stage: 'triage', answer: { gate: { open: true, reason: 'Greet whom: the user or the team?' } } }])
    const task = await factory.until((await factory.request('app', 'Greet them.')).id, held => held.status === 'review' && held.stage === 'triage')
    assert.deepEqual(
      asked(task.id).map(call => call.kind),
      ['triage'],
    )
  })

  it('writes the pull request in its last stage, the one that ran what the CI runs', async () => {
    factory.claude([
      {
        stage: 'ready',
        answer: {
          ready: { ci: [{ command: 'node --test', result: 'passed', detail: '1 test' }] },
          pull_request: { title: 'Explain the greeting in a comment' },
        },
      },
    ])
    const task = await factory.until((await factory.request('app', 'Explain the greeting in a comment.')).id, reviewed)
    assert.equal(task.pr_title, 'Explain the greeting in a comment')
    assert.match(asked(task.id).at(-1)!.prompt as string, /# This stage: ready for the pull request[\s\S]*Run what the CI runs/)
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
