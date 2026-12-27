import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory, shippedFor } from '../support/factory.ts'
import type { Step } from '../support/standins/claude.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * Self Improvement where the factory carries goals through: nobody reviews such a repository's work task by task,
 * and its instructions are the factory's own to tune. A look the factory makes by itself is then at that
 * repository alone, and what comes of it is made at once: one change to the instructions of one stage, as the
 * repository's own, measured by its tasks and taken out again when it did not help. Here one task sent back
 * starts a look, and one task after a change has it judged.
 */
describe("Self Improvement of a factory's repository", () => {
  let factory: Factory
  let first: string

  const both = (text: string) => ({ ja: text, en: text })
  const improvements = async () => (await factory.api<any>('/api/improvements')).body
  const config = async () => (await factory.api<any>('/api/config')).body
  const lineOf = async (name: string) => (await config()).repositories.find((repo: { name: string }) => repo.name === name)
  const verifyOf = async (name: string): Promise<string> => (await lineOf(name)).stages.find((stage: { id: string }) => stage.id === 'verify').prompt
  const parts = async (goal: string) =>
    (await factory.api<Task[]>('/api/tasks')).body.filter(task => task.goal === goal).sort((one, other) => (one.id < other.id ? -1 : 1))
  const round = (result: 'passed' | 'failed', tasks: string[]): Step => ({
    stage: 'factory',
    times: 1,
    answer: { factory: { conditions: [{ command: 'C1: the files are there | check: ls', result, detail: 'Seen.' }], tasks, blocked: [] } },
  })
  const change = (more: object) => ({
    title: both('Run the checks twice'),
    problem: both('A task was sent back for a check that failed.'),
    change: both('The stage runs every check a second time.'),
    expected: both('Fewer tasks sent back.'),
    tasks: [],
    measure: { metric: 'sent_back', stage: '' },
    ...more,
  })

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'README.md': '# app\n' }, 'acme/lib': { 'README.md': '# lib\n' } },
      definition: `${shippedFor({ app: 'acme/app', lib: 'acme/lib' })}improve:\n  after: { setbacks: 1 }\n  daily: 5\n  effect: { after: 1 }\n`,
      env: { ACTOR_MERGE_SETTLE_SECONDS: '0' },
    })
    // The line the stage's instructions begin with stands in them once: that is what the change rewrites.
    first = (await verifyOf('app')).split('\n')[0]
    assert.equal((await verifyOf('app')).split(first).length, 2)
  })

  after(() => factory.stop())

  it('rewrites one stage of that repository alone once a task was sent back there, without anyone approving it', async () => {
    factory.claude([
      round('failed', ['T1 | Add a file | after: none\nAdd a.txt.']),
      { stage: 'implement', times: 1, write: { 'a.txt': 'a\n' } },
      { stage: 'verify', times: 1, answer: { verify: { checks: [{ command: 'npm test', result: 'failed', detail: 'One test fails.' }] } } },
      // Sent back, the task waits here until the look has been seen to end.
      { stage: 'implement', times: 1, prompt: 'These checks failed', hold: 'looked' },
      {
        prompt: "to tune the instructions that repository's tasks run on",
        cost: 0.2,
        answer: {
          proposals: [change({ stage: 'verify', edits: [{ old: first, new: `Run every check twice.\n${first}` }] })],
          note: both('Read one task.'),
        },
      },
      round('failed', ['T1 | Add another | after: none\nAdd b.txt.']),
      { stage: 'implement', times: 1, write: { 'b.txt': 'b\n' } },
      { prompt: 'You are judging whether a change', cost: 0.1, answer: { verdict: 'worse', finding: both('The one task after was sent back as well.') } },
      round('passed', []),
    ])
    const goal = (await factory.request('app', 'Add two files.', { goal: 'new' })).goal!
    const { look, proposals, auto } = await factory.eventually(async () => {
      const state = await improvements()
      return state.look && !state.look.running ? state : undefined
    }, 'the look to end')
    // The look was at the one repository, for what came there.
    assert.deepEqual(
      { found: look.found, dropped: look.dropped, cost: look.cost, cause: look.cause },
      { found: 1, dropped: 0, cost: 0.2, cause: { kind: 'setbacks', count: 1, repo: 'app' } },
    )
    const asked = factory.calls('claude').find(call => call.kind === 'consult')!
    assert.match(String(asked.prompt), /## The line of the repository "app"\n\n```yaml\nstages:\n  - id: plan\n/)
    assert.doesNotMatch(String(asked.prompt), /You are the factory of a goal/)
    // What came of it is no proposal: it is in the definition, as that repository's own, and watched from here on.
    const [made, ...more] = proposals
    assert.deepEqual(more, [])
    assert.deepEqual(
      [made.status, made.own, made.cause, made.measure, made.edits],
      [
        'approved',
        { repo: 'app', stage: 'verify', title: { ja: '検証', en: 'Verify' } },
        look.cause,
        { metric: 'sent_back' },
        [{ old: first, new: `Run every check twice.\n${first}` }],
      ],
    )
    assert.deepEqual([made.watch.have, made.watch.need], [0, 1])
    assert.deepEqual(auto.repositories, [{ repo: 'app', setbacks: { have: 0, need: 1 }, finished: { have: 0, need: 10 }, watching: true }])
    assert.equal((await factory.api<any>('/api/improvements/waiting')).body.waiting, 0)
    const app = await lineOf('app')
    assert.deepEqual([app.ownStages, app.stages.map((stage: { id: string }) => stage.id)], [true, ['plan', 'implement', 'verify']])
    assert.equal(await verifyOf('app'), `Run every check twice.\n${await verifyOf('lib')}`)
    // The other repository, and the factory's own line, keep the instructions they had.
    assert.equal((await lineOf('lib')).ownStages, false)
    assert.equal((await config()).stages.find((stage: { id: string }) => stage.id === 'verify').prompt.split('\n')[0], first)
    assert.match(
      (await factory.api<any>('/api/factory/yaml')).body.text,
      /  app:\n    github: acme\/app\n    base: main\n    stages:\n      - plan\n      - implement\n      - id: verify\n/,
    )

    // The tasks that follow run on the new instructions; the one after the change has it judged.
    factory.release('looked')
    const [, , , later] = await factory.eventually(async () => {
      const tasks = await parts(goal)
      return tasks.length >= 4 && tasks[3].status === 'done' && tasks
    }, 'the task of the second round to be done')
    assert.match(String(factory.stages(later.id).find(call => call.kind === 'verify')!.prompt), /^Run every check twice\.\n/)
  })

  it('takes the change out again by itself when it is judged to have done harm, and looks no further while one is watched', async () => {
    const judged = await factory.eventually(async () => {
      const [made] = (await improvements()).proposals
      return made.status === 'reverted' && made
    }, 'the change to be taken out again')
    assert.deepEqual([judged.effect.verdict, judged.effect.before, judged.effect.after], ['worse', { value: 1, count: 1 }, { value: 0, count: 1 }])
    const app = await lineOf('app')
    assert.equal(app.ownStages, false)
    assert.equal((await verifyOf('app')).split('\n')[0], first)
    assert.doesNotMatch((await factory.api<any>('/api/factory/yaml')).body.text, /Run every check twice/)
    // One look was made, and one judging: nothing more while the change stood.
    const consulted = factory.calls('claude').filter(call => call.kind === 'consult')
    assert.deepEqual(
      consulted.map(call => (String(call.prompt).startsWith('You are judging') ? 'judging' : 'look')),
      ['look', 'judging'],
    )
    const { auto } = await improvements()
    assert.equal(auto.repositories[0].watching, false)
    assert.equal((await factory.api<any>('/api/improvements/waiting')).body.waiting, 0)
  })

  it('leaves the other repositories to the operator: what comes there starts a look at the whole definition, whose proposals wait', async () => {
    // What came in the factory's repository does not count for them.
    assert.deepEqual((await improvements()).auto.setbacks, { have: 0, need: 1 })
    factory.claude([
      { stage: 'implement', write: { 'c.txt': 'c\n' } },
      {
        prompt: 'to propose changes to its definition',
        answer: { proposals: [change({ edits: [{ old: 'daily: 5', new: 'daily: 4' }] })], note: both('Read one task.') },
      },
    ])
    const task = await factory.until((await factory.request('lib', 'Add a file.')).id, 'review')
    const before = (await improvements()).look.at
    await factory.act(task, 'message', { text: 'Another name, please.' })
    const { look, proposals } = await factory.eventually(async () => {
      const state = await improvements()
      return state.look.at !== before && !state.look.running ? state : undefined
    }, 'the second look to end')
    assert.deepEqual(look.cause, { kind: 'setbacks', count: 1 })
    assert.deepEqual([proposals[0].status, proposals[0].own, proposals.length], ['proposed', undefined, 2])
    assert.equal((await factory.api<any>('/api/improvements/waiting')).body.waiting, 1)
    assert.match((await factory.api<any>('/api/factory/yaml')).body.text, /daily: 5/)
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
