import '../support/data.ts'
import assert from 'node:assert/strict'
import { after, describe, it, mock } from 'node:test'
import type { Command } from '../../src/core/protocol.ts'

const { createTask, getTask } = await import('../../src/control/db.ts')
const { saveFactoryText } = await import('../../src/control/definition.ts')
const { joinNode, nodeOfKey, poll, push, isThere } = await import('../../src/control/nodes.ts')
const { running } = await import('../../src/control/placement.ts')
const { start, stop, discard } = await import('../../src/control/scheduler.ts')

/**
 * A task stopped while its node does not answer is given up by the server at once. The node may come back with the
 * run still going: it is told to stop then, and what the run still says no longer changes the task.
 */
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-01-01T00:00:00.000Z') })
after(() => mock.timers.reset())
const turn = async () => {
  for (let index = 0; index < 20; index++) await new Promise(resolve => setImmediate(resolve))
}

const DEFINITION = `repositories:
  app:
    github: owner/app
agent:
  model: claude-opus
stages:
  - id: plan
    title: { ja: 計画, en: Plan }
    instructions: Read the code and write a plan.
  - id: implement
    title: { ja: 実装, en: Implement }
    instructions: Make the change.
`
const GIB = 2 ** 30
const STATUS = { cpus: 8, memory: 64 * GIB, available: 60 * GIB, load: 0, online: true, disk: null, tools: {}, caches: [], snapshots: [], pool: null }

describe('a task stopped while its node is away', () => {
  saveFactoryText(DEFINITION)
  const node = nodeOfKey(joinNode({ name: 'n1' }).key)!
  const ask = (reported: object[] = []) => poll(node, reported as never, Promise.resolve() as never) as Promise<Command[]>
  const started = (commands: Command[], op: string) =>
    commands.find(entry => entry.type === 'start' && entry.job.op === op) as Extract<Command, { type: 'start' }>

  /** Bring a new task to work on the node, and say which job runs it. */
  async function atWork(id: string) {
    createTask({ id, title: id, prompt: 'Change it.', repo: 'app', hold: null, model: null, effort: null })
    start(id)
    await turn()
    // The node is asked how much room it has, where that is not known, and then handed the run.
    let run: ReturnType<typeof started> | undefined
    for (let round = 0; round < 5 && !run; round++) {
      const commands = await ask()
      const status = started(commands, 'status')
      if (status) push(node, [{ id: status.id, seq: 0, message: { type: 'done', value: STATUS } as never }])
      run = started(commands, 'run')
      await turn()
    }
    assert.ok(run, 'the run was handed to the node')
    push(node, [{ id: run.id, seq: 0, message: { type: 'task', patch: { status: 'running', stage: 'plan' } } as never }])
    return { id: run.id, task: id, resources: (run.job as { resources: unknown }).resources }
  }

  it('fails at once, is stopped on the node when that is back, and stays as it is whatever the run says', async () => {
    await ask()
    const run = await atWork('t1')
    assert.deepEqual([getTask('t1')!.status, running.has('t1')], ['running', true])
    mock.timers.tick(61_000)
    assert.equal(isThere('n1'), false)
    stop('t1')
    assert.deepEqual([getTask('t1')!.status, running.has('t1')], ['failed', false])

    const back = await ask([run])
    assert.deepEqual(
      back.filter(entry => entry.type === 'tell').map(entry => [entry.id, entry.message.type]),
      [[run.id, 'stop']],
    )
    push(node, [{ id: run.id, seq: 1, message: { type: 'task', patch: { status: 'running', stage: 'implement' } } as never }])
    assert.deepEqual([getTask('t1')!.status, running.has('t1')], ['failed', false])
    push(node, [
      { id: run.id, seq: 2, message: { type: 'task', patch: { status: 'review', stage: null } } as never },
      { id: run.id, seq: 3, message: { type: 'done', value: null } as never },
    ])
    await turn()
    assert.equal(getTask('t1')!.status, 'failed')
  })

  it('is discarded without waiting for a run that may never end', async () => {
    const run = await atWork('t2')
    mock.timers.tick(61_000)
    const discarded = discard('t2')
    await turn()
    // The clean-up was asked of a node that does not answer, and is given up; the task is discarded all the same.
    await discarded
    assert.equal(getTask('t2')!.status, 'discarded')
    assert.ok(run.id)
  })
})
