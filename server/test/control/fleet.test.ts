import '../support/data.ts'
import assert from 'node:assert/strict'
import { after, afterEach, describe, it, mock } from 'node:test'
import { createTask, listLogs, updateTask } from '../../src/control/db.ts'
import { attendance, overview, removeCache, removeSnapshot } from '../../src/control/fleet.ts'
import type { NodeView } from '../../src/control/fleet.ts'
import { joinNode, limitNode, nodeOfKey, poll, readNodes, removeNode } from '../../src/control/nodes.ts'
import { GIB, forgetStatuses, running } from '../../src/control/placement.ts'
import { Problem, inLanguage } from '../../src/core/i18n.ts'
import type { Localized } from '../../src/core/i18n.ts'
import { PROTOCOL } from '../../src/core/protocol.ts'
import type { CacheVolume } from '../../src/core/protocol.ts'
import type { Status } from '../../src/core/task.ts'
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

/** A node as the settings page gets it. */
async function view(name: string, fresh = false): Promise<NodeView> {
  const found = (await overview(fresh)).find(node => node.name === name)
  assert.ok(found, `${name} is not in the overview`)
  return found
}

let count = 0

/** A task on a node, as the database keeps it. */
function task(node: string, state: Status, title = `Request ${count + 1}`): string {
  const id = `t${++count}`
  createTask({ id, title, prompt: 'Do it.', repo: 'app', hold: null, model: null, effort: null })
  updateTask(id, { node, status: state })
  return id
}

/** Count a task as at work on a node with what it was given there, as the scheduler does while its run lasts. */
function atWork(id: string, node: string, cpus: number, memory: number): void {
  running.set(id, { node, resources: { cpus, memory }, handle: { done: new Promise(() => {}), tell: () => {} } })
}

/** The jobs a stand-in was given, in order. */
const jobs = (agent: Agent) => agent.commands.flatMap(command => (command.type === 'start' ? [command.job] : []))

const ops = (agent: Agent) => jobs(agent).map(job => job.op)

/** What the journal says of a node, oldest first: how much it matters, and the English. */
const journal = (name: string) =>
  listLogs()
    .filter(line => line.source === name)
    .reverse()
    .map(line => [line.level, inLanguage(line.text as Localized, 'en')])

/** For `assert.rejects`: an error for the operator, with these words. */
const problem = (text: Localized) => (error: unknown) => {
  assert.ok(error instanceof Problem)
  assert.deepEqual(error.text, text)
  return true
}

const npm: CacheVolume = { volume: 'actor-cache-app-npm', repository: 'owner/app', path: '/home/node/.npm', size: null }

describe('overview', () => {
  it('shows a node that has not asked since this server started: its limits, and nothing it has', async () => {
    joinNode({ name: 'new-machine', cpus: 4, memory: 8 })
    assert.deepEqual(await view('new-machine'), {
      name: 'new-machine',
      joinedAt: new Date().toISOString(),
      cpus: 4,
      memory: 8,
      there: false,
      seenAt: null,
      status: null,
      error: { ja: 'このサーバーが起動してから、まだ接続がありません。', en: 'It has not connected since this server started.' },
      capacity: null,
      used: { cpus: 0, memory: 0 },
      tasks: [],
      kept: 0,
    })
  })

  it('shows what a node that is there has, what tasks may use there, and what the tasks at work were given', async () => {
    const has = status({ caches: [npm], snapshots: [{ image: 'actor-env-owner-app:0123456789ab', repository: 'owner/app', size: 3 * GIB }] })
    startAgent('at-work', { status: has })
    limitNode('at-work', { cpus: 6 })
    const id = task('at-work', 'running', 'Fix the login')
    atWork(id, 'at-work', 4, 8)
    assert.deepEqual(await view('at-work'), {
      name: 'at-work',
      joinedAt: new Date().toISOString(),
      cpus: 6,
      there: true,
      seenAt: new Date().toISOString(),
      // Its caches' sizes are not measured yet.
      status: has,
      error: null,
      capacity: { cpus: 6, memory: 25 },
      used: { cpus: 4, memory: 8 },
      tasks: [{ id, title: 'Fix the login' }],
      kept: 0,
    })
  })

  it('shows the size of a cache once the node has measured it, and asks again for a fresh look', async () => {
    const measured = startAgent('measured', { status: status({ caches: [npm] }), 'cache-sizes': [{ type: 'done', value: { [npm.volume]: 3 * GIB } }] })
    const size = async (fresh = false) => (await view('measured', fresh)).status?.caches[0].size
    // Measuring takes a while on a node, so it goes on behind the answer.
    assert.equal(await size(), null)
    await settled()
    assert.equal(await size(), 3 * GIB)
    assert.deepEqual(ops(measured), ['status', 'cache-sizes'])
    measured.answers['cache-sizes'] = [{ type: 'done', value: { [npm.volume]: 4 * GIB } }]
    assert.equal(await size(true), 3 * GIB)
    await settled()
    assert.equal(await size(), 4 * GIB)
    assert.deepEqual(ops(measured), ['status', 'cache-sizes', 'status', 'cache-sizes'])
  })

  it('lists the tasks at work on a node, and counts the others that keep a checkout and containers there', async () => {
    startAgent('busy', { status: status() })
    atWork(task('busy', 'running', 'Add the export'), 'busy', 4, 8)
    atWork(task('busy', 'preparing', 'Fix the header'), 'busy', 2, 4)
    for (const state of ['review', 'failed', 'queued', 'done', 'discarded'] as const) task('busy', state)
    task('elsewhere', 'review')
    const busy = await view('busy')
    assert.deepEqual(busy.tasks.map(({ title }) => title).sort(), ['Add the export', 'Fix the header'])
    assert.equal(busy.kept, 3)
    assert.deepEqual(busy.used, { cpus: 6, memory: 12 })
  })

  it('says a node that went quiet is not responding, and when it was last heard from', async () => {
    const quiet = startAgent('quiet', { status: status() })
    const heard = new Date().toISOString()
    await quiet.stop()
    mock.timers.tick(60_000)
    const seen = await view('quiet')
    assert.deepEqual(
      [seen.there, seen.seenAt, seen.status, seen.error, seen.capacity],
      [false, heard, null, { ja: '応答していません。', en: 'Not responding.' }, null],
    )
  })

  it('gives what went wrong when a node that is there cannot say what it has', async () => {
    const broken = startAgent('no-docker', { status: [{ type: 'failed', message: { ja: 'Docker に接続できません。', en: 'Docker cannot be reached.' } }] })
    const seen = await view('no-docker')
    assert.deepEqual(
      [seen.there, seen.status, seen.error, seen.capacity],
      [true, null, { ja: 'Docker に接続できません。', en: 'Docker cannot be reached.' }, null],
    )
    // Nor are its caches measured.
    await settled()
    assert.deepEqual(ops(broken), ['status'])
  })
})

describe('attendance', () => {
  it('tells the journal of a node that is there when first looked at, and of none that is away', () => {
    startAgent('present', { status: status() })
    joinNode({ name: 'absent' })
    attendance()
    attendance()
    assert.deepEqual(journal('present'), [['info', 'The node connected']])
    assert.deepEqual(journal('absent'), [])
    const [line] = listLogs().filter(entry => entry.source === 'present')
    assert.deepEqual([line.kind, line.task_id, line.text], ['node', null, { ja: 'ノードがつながりました', en: 'The node connected' }])
  })

  it('tells the journal when a node stops answering, and when it comes back', async () => {
    const node = nodeOfKey(joinNode({ name: 'flaky' }).key)!
    const asks = () => poll(node, [], Promise.resolve())
    await asks()
    attendance()
    mock.timers.tick(60_000)
    attendance()
    attendance()
    await asks()
    attendance()
    assert.deepEqual(journal('flaky'), [
      ['info', 'The node connected'],
      ['warn', 'The node stopped answering'],
      ['info', 'The node connected'],
    ])
  })
})

describe('removeCache', () => {
  it('removes a cache on its node, asks the node again what it has, and measures the caches again at the next look', async () => {
    const cleaned = startAgent('cleaned', { status: status({ caches: [npm] }) })
    await view('cleaned')
    await settled()
    cleaned.answers.status = status({ caches: [] })
    await removeCache('cleaned', npm.volume)
    assert.deepEqual(jobs(cleaned).slice(2), [
      { protocol: PROTOCOL, op: 'remove-cache', volume: npm.volume },
      { protocol: PROTOCOL, op: 'status' },
    ])
    assert.deepEqual((await view('cleaned')).status?.caches, [])
    // The sizes measured before are forgotten.
    await settled()
    assert.deepEqual(ops(cleaned).slice(4), ['cache-sizes'])
  })

  it('refuses a node that is not in the settings, and passes on what went wrong on the node', async () => {
    await assert.rejects(removeCache('nowhere', npm.volume), problem({ ja: 'そのノードは設定にありません。', en: 'That node is not in the settings.' }))
    startAgent('refusing', { status: status(), 'remove-cache': [{ type: 'failed', message: { ja: 'ボリュームは使用中です。', en: 'The volume is in use.' } }] })
    await assert.rejects(removeCache('refusing', npm.volume), problem({ ja: 'ボリュームは使用中です。', en: 'The volume is in use.' }))
  })
})

describe('removeSnapshot', () => {
  it('removes a saved environment on its node, and asks the node again what it has', async () => {
    const image = 'actor-env-owner-app:0123456789ab'
    const saved = startAgent('saved', { status: status({ snapshots: [{ image, repository: 'owner/app', size: 3 * GIB }] }) })
    saved.answers.status = status()
    await removeSnapshot('saved', image)
    assert.deepEqual(jobs(saved), [
      { protocol: PROTOCOL, op: 'remove-snapshot', image },
      { protocol: PROTOCOL, op: 'status' },
    ])
    assert.deepEqual((await view('saved')).status?.snapshots, [])
  })

  it('refuses a node that is not in the settings', async () => {
    await assert.rejects(
      removeSnapshot('nowhere', 'actor-env-owner-app:0123456789ab'),
      problem({ ja: 'そのノードは設定にありません。', en: 'That node is not in the settings.' }),
    )
  })
})
