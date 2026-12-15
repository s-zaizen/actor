import '../support/data.ts'
import assert from 'node:assert/strict'
import { after, afterEach, describe, it, mock } from 'node:test'
import { createTask, getTask, updateTask } from '../../src/control/db.ts'
import { joinNode, readNodes, removeNode } from '../../src/control/nodes.ts'
import type { NodeDef } from '../../src/control/nodes.ts'
import { GIB, capacity, forgetStatuses, nodeOf, nodeStatus, place, running, used } from '../../src/control/placement.ts'
import type { Answer, Placement } from '../../src/control/placement.ts'
import { Problem, inLanguage } from '../../src/core/i18n.ts'
import type { Localized } from '../../src/core/i18n.ts'
import type { Resources } from '../../src/core/protocol.ts'
import type { Task } from '../../src/core/task.ts'
import { settled, startAgent, status, stopAgents } from '../support/agent.ts'
import type { Agent } from '../support/agent.ts'

// An agent's question waits up to 25 seconds on a timer that `poll` leaves running when the question is answered
// sooner; real timers would hold this process open after the last test. The clock is fake as well, and stands
// still until a test moves it on.
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-01-01T00:00:00.000Z') })
after(() => mock.timers.reset())

// Each test starts with no node, no task at work, and no answer from a node kept.
afterEach(async () => {
  await stopAgents()
  for (const { name } of readNodes()) removeNode(name)
  running.clear()
  forgetStatuses()
})

let count = 0

/** A task of a repository as the database keeps it, on the node that holds its checkout when one is given. */
function task(repo: string, node?: string): Task {
  const id = `t${++count}`
  createTask({ id, title: `Request ${count}`, prompt: 'Do it.', repo, hold: null, model: null, effort: null })
  return node ? updateTask(id, { node }) : getTask(id)!
}

/** Count a task as at work on a node with what it was given there, as the scheduler does while its run lasts. */
function atWork(node: string, cpus: number, memory: number): void {
  running.set(`work-${++count}`, { node, resources: { cpus, memory }, handle: { done: new Promise(() => {}), tell: () => {} } })
}

/** A node as nodes.json has it, without the key. */
const defined = (limits: { cpus?: number; memory?: number } = {}): Omit<NodeDef, 'key'> => ({ name: 'n', joinedAt: '2026-01-01T00:00:00.000Z', ...limits })

/** What a task asks for when its recipe says nothing. */
const asks: Resources = { cpus: 4, memory: 8 }

const WAITING = 'Waiting for room on a node (needed: 4 CPUs, 8 GiB)'

/** The node a task went to, or why it waits, in English. */
const where = (placed: Placement | { wait: Localized }) => ('wait' in placed ? inLanguage(placed.wait, 'en') : placed.node.name)

/** For `assert.throws` and `assert.rejects`: an error for the operator, with these words. */
const problem = (text: Localized) => (error: unknown) => {
  assert.ok(error instanceof Problem)
  assert.deepEqual(error.text, text)
  return true
}

const load = (answer: Answer) => ('error' in answer ? answer : answer.load)

/** How many times a node was asked what it has. */
const asked = (agent: Agent) => agent.commands.filter(command => command.type === 'start' && command.job.op === 'status').length

describe('capacity', () => {
  it('gives tasks all the CPUs and 80% of the memory of a node, in whole GiB', () => {
    assert.deepEqual(capacity(defined(), status({ cpus: 8, memory: 32 * GIB })), { cpus: 8, memory: 25 })
  })

  it('takes what the operator set in place of what the node has', () => {
    assert.deepEqual(capacity(defined({ cpus: 6, memory: 20 }), status({ cpus: 8, memory: 32 * GIB })), { cpus: 6, memory: 20 })
  })

  it("holds tasks to a pool's size, whatever was entered on the page", () => {
    const pooled = status({ memory: 128 * GIB, pool: { parent: 'actor.slice', memory: 64.5 * GIB } })
    assert.deepEqual(capacity(defined(), pooled), { cpus: 8, memory: 64 })
    assert.deepEqual(capacity(defined({ memory: 100 }), pooled), { cpus: 8, memory: 64 })
    assert.deepEqual(capacity(defined({ memory: 32 }), pooled), { cpus: 8, memory: 32 })
  })
})

describe('used', () => {
  it('adds up what the tasks at work on a node were given there', () => {
    atWork('one', 4, 8)
    atWork('one', 2, 16)
    atWork('two', 1, 1)
    assert.deepEqual(used('one'), { cpus: 6, memory: 24 })
    assert.deepEqual(used('three'), { cpus: 0, memory: 0 })
  })
})

describe('nodeOf', () => {
  it("finds the node that holds a task's checkout, and says so when it has not joined or there is none", () => {
    joinNode({ name: 'holder' })
    assert.equal(nodeOf({ node: 'holder' }).name, 'holder')
    assert.throws(
      () => nodeOf({ node: 'gone' }),
      problem({
        ja: 'ノード gone は参加していません。このタスクのクローンとコンテナはそのノードにあります。',
        en: "The node gone has not joined. This task's clone and containers are on that node.",
      }),
    )
    assert.throws(() => nodeOf({ node: null }), /The node \(none\) has not joined/)
  })
})

describe('place', () => {
  it('makes a task wait when there is no node at all', async () => {
    assert.deepEqual(await place(task('app'), asks), {
      wait: {
        ja: 'ノードがありません。工場の設定の「実行場所」でノードを足してください。',
        en: 'There are no nodes. Add one under "Where tasks run" in the factory\'s settings.',
      },
    })
  })

  it('makes a task wait, saying for each node why it cannot take it', async () => {
    joinNode({ name: 'away' })
    startAgent('offline', { status: status({ online: false }) })
    startAgent('broken', {
      status: [
        { type: 'failed', message: { ja: 'Docker に接続できません。\nデーモンがありません', en: 'Docker cannot be reached.\nNo daemon at the socket' } },
      ],
    })
    assert.deepEqual(await place(task('app'), asks), {
      wait: {
        ja: 'ノードの空きを待っています（必要: 4 CPU、8 GiB）\naway: 応答していません\noffline: 外のネットワーク（GitHub）に出られません\nbroken: Docker に接続できません。',
        en: `${WAITING}\naway: not responding\noffline: cannot reach the outside network (GitHub)\nbroken: Docker cannot be reached.`,
      },
    })
  })

  it('places a task on a node with room, counted there as what it asks for', async () => {
    const roomy = startAgent('roomy', { status: status() })
    const placed = await place(task('app'), asks)
    assert.ok(!('wait' in placed))
    assert.equal(placed.node.name, 'roomy')
    assert.deepEqual(placed.resources, asks)
    assert.equal(placed.pool, undefined)
    assert.equal(placed.ceiling, undefined)
    assert.equal(asked(roomy), 1)
  })

  it('gives a task that asks for more than a node has the whole node', async () => {
    startAgent('whole', { status: status({ cpus: 8, memory: 64 * GIB, available: 64 * GIB }) })
    const placed = await place(task('app'), { cpus: 16, memory: 100 })
    assert.ok(!('wait' in placed))
    assert.deepEqual(placed.resources, { cpus: 8, memory: 51 })
  })

  it('counts the CPUs and the memory the tasks at work on a node were given', async () => {
    startAgent('shared', { status: status() })
    atWork('shared', 6, 4)
    assert.equal(where(await place(task('app'), asks)), `${WAITING}\nshared: 6 of 8 CPUs and 4 of 25 GiB in use`)
    running.clear()
    atWork('shared', 2, 20)
    assert.equal(where(await place(task('app'), asks)), `${WAITING}\nshared: 2 of 8 CPUs and 20 of 25 GiB in use`)
    // What is left fits to the last CPU and GiB.
    running.clear()
    atWork('shared', 4, 17)
    assert.equal(where(await place(task('app'), asks)), 'shared')
  })

  it('keeps 4 GiB free beside the task on a node with little memory free right now', async () => {
    const tight = startAgent('tight', { status: status({ available: 11.9 * GIB }) })
    assert.equal(where(await place(task('app'), asks)), `${WAITING}\ntight: 11 GiB of memory is free right now`)
    tight.answers.status = status({ available: 12 * GIB })
    forgetStatuses()
    assert.equal(where(await place(task('app'), asks)), 'tight')
    // Where the node could not say what is free, only what the tasks there were given counts.
    tight.answers.status = status({ available: null })
    forgetStatuses()
    assert.equal(where(await place(task('app'), asks)), 'tight')
  })

  it('asks a node too small for that headroom for no more free memory than tasks may use there at all', async () => {
    // Docker with 8 GiB, as a laptop gives it by default: tasks may use 6, and a task that asks for 8 is given those 6.
    const laptop = startAgent('laptop', { status: status({ memory: 8 * GIB, available: 7 * GIB }) })
    const placed = await place(task('app'), asks)
    assert.ok(!('wait' in placed))
    assert.deepEqual(placed.resources, { cpus: 4, memory: 6 })
    // With less than that free it waits, as on any node.
    laptop.answers.status = status({ memory: 8 * GIB, available: 5.5 * GIB })
    forgetStatuses()
    assert.equal(where(await place(task('app'), asks)), `${WAITING}\nlaptop: 5 GiB of memory is free right now`)
  })

  it('keeps a new task off a node with less disk free than 100 GiB or a tenth of the disk, but not a task whose checkout is there', async () => {
    const full = startAgent('full', { status: status({ disk: { free: 99.5 * GIB, total: 2000 * GIB } }) })
    assert.equal(where(await place(task('app'), asks)), `${WAITING}\nfull: 99 GiB of disk is free. Removing caches or saved environments makes room`)
    assert.equal(where(await place(task('app', 'full'), asks)), 'full')
    // On a small disk a tenth of it is enough.
    full.answers.status = status({ disk: { free: 21 * GIB, total: 200 * GIB } })
    forgetStatuses()
    assert.equal(where(await place(task('app'), asks)), 'full')
  })

  it("places a task in a node's pool, where it may grow up to half the pool, or to what it asked for", async () => {
    startAgent('pooled', { status: status({ memory: 128 * GIB, available: 120 * GIB, pool: { parent: 'actor.slice', memory: 64 * GIB } }) })
    const placed = await place(task('app'), asks)
    assert.ok(!('wait' in placed))
    assert.deepEqual([placed.resources, placed.pool, placed.ceiling], [asks, 'actor.slice', 32])
    const large = await place(task('app'), { cpus: 4, memory: 40 })
    assert.ok(!('wait' in large))
    assert.equal(large.ceiling, 40)
  })

  it("does not add up the CPUs asked for in a pool, and waits there only while the node's load is at its CPUs", async () => {
    const pooled = startAgent('pooled', { status: status({ memory: 128 * GIB, available: 120 * GIB, pool: { parent: 'actor.slice', memory: 64 * GIB } }) })
    atWork('pooled', 8, 8)
    assert.equal(where(await place(task('app'), asks)), 'pooled')
    pooled.answers.status = status({ memory: 128 * GIB, available: 120 * GIB, load: 8.04, pool: { parent: 'actor.slice', memory: 64 * GIB } })
    forgetStatuses()
    assert.equal(where(await place(task('app'), asks)), `${WAITING}\npooled: the load is 8 on 8 CPUs`)
    // The memory the tasks were given is still added up.
    pooled.answers.status = status({ memory: 128 * GIB, available: 120 * GIB, pool: { parent: 'actor.slice', memory: 64 * GIB } })
    forgetStatuses()
    atWork('pooled', 4, 50)
    assert.equal(where(await place(task('app'), asks)), `${WAITING}\npooled: 58 of 64 GiB in use`)
  })

  it('keeps a task out of a pool smaller than what it is expected to hold, while a node without a pool takes it alone', async () => {
    startAgent('small-pool', { status: status({ memory: 128 * GIB, available: 120 * GIB, pool: { parent: 'actor.slice', memory: 8 * GIB } }) })
    assert.equal(
      where(await place(task('app'), { cpus: 4, memory: 16 })),
      'Waiting for room on a node (needed: 4 CPUs, 16 GiB)\nsmall-pool: its pool is 8 GiB, less than this task is expected to hold (16 GiB)',
    )
    assert.equal(where(await place(task('app'), asks)), 'small-pool')
    startAgent('laptop', { status: status({ memory: 10 * GIB, available: 10 * GIB }) })
    assert.equal(where(await place(task('app'), { cpus: 4, memory: 16 })), 'laptop')
  })

  it('does not look at the load of a node without a pool', async () => {
    startAgent('busy', { status: status({ load: 30 }) })
    assert.equal(where(await place(task('app'), asks)), 'busy')
  })

  it("puts a new task where its repository's earlier task is, else where the most memory is free", async () => {
    startAgent('large', { status: status({ memory: 64 * GIB, available: 64 * GIB }) })
    startAgent('medium', { status: status() })
    task('api', 'medium')
    assert.equal(where(await place(task('api'), asks)), 'medium')
    assert.equal(where(await place(task('web'), asks)), 'large')
    // Where that node has no room now, the free memory decides.
    atWork('medium', 8, 0)
    assert.equal(where(await place(task('api'), asks)), 'large')
  })

  it('keeps a task on the node that holds its checkout, and makes it wait there when that node is full or away', async () => {
    startAgent('elsewhere', { status: status({ memory: 64 * GIB, available: 64 * GIB }) })
    startAgent('home', { status: status() })
    assert.equal(where(await place(task('app', 'home'), asks)), 'home')
    atWork('home', 8, 0)
    assert.equal(where(await place(task('app', 'home'), asks)), `${WAITING}\nhome: 8 of 8 CPUs and 0 of 25 GiB in use`)
    joinNode({ name: 'dark' })
    assert.equal(where(await place(task('app', 'dark'), asks)), `${WAITING}\ndark: not responding`)
  })

  it('cannot place a task whose node has gone', async () => {
    startAgent('standing', { status: status() })
    await assert.rejects(place(task('app', 'fallen'), asks), /The node fallen has not joined/)
  })
})

describe('nodeStatus', () => {
  it('asks the node what it has once, and gives that answer for twenty seconds', async () => {
    const steady = startAgent('steady', { status: status({ load: 1 }) })
    assert.equal(load(await nodeStatus(steady.node)), 1)
    steady.answers.status = status({ load: 2 })
    mock.timers.tick(19_999)
    assert.equal(load(await nodeStatus(steady.node)), 1)
    assert.equal(asked(steady), 1)
  })

  it('asks again after that but gives the last answer meanwhile, and waits for the new one when asked for a fresh one', async () => {
    const changing = startAgent('changing', { status: status({ load: 1 }) })
    await nodeStatus(changing.node)
    changing.answers.status = status({ load: 2 })
    mock.timers.tick(20_000)
    assert.equal(load(await nodeStatus(changing.node)), 1)
    await settled()
    assert.equal(load(await nodeStatus(changing.node)), 2)
    changing.answers.status = status({ load: 3 })
    assert.equal(load(await nodeStatus(changing.node, true)), 3)
    assert.equal(asked(changing), 3)
  })

  it('forgets every answer on request: the next question waits for the node', async () => {
    const forgetful = startAgent('forgetful', { status: status({ load: 1 }) })
    await nodeStatus(forgetful.node)
    forgetful.answers.status = status({ load: 2 })
    forgetStatuses()
    assert.equal(load(await nodeStatus(forgetful.node)), 2)
  })

  it('gives what went wrong when the node cannot say, or is not there', async () => {
    const broken = startAgent('no-docker', { status: [{ type: 'failed', message: { ja: 'Docker に接続できません。', en: 'Docker cannot be reached.' } }] })
    assert.deepEqual(await nodeStatus(broken.node), { error: { ja: 'Docker に接続できません。', en: 'Docker cannot be reached.' } })
    joinNode({ name: 'silent' })
    assert.deepEqual(await nodeStatus({ ...defined(), name: 'silent' }), {
      error: { ja: 'ノード silent が応答していません。', en: 'The node silent is not responding.' },
    })
  })
})
