import assert from 'node:assert/strict'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Node } from '../support/factory.ts'
import { GIB } from '../support/standins/state.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * The machines tasks run on: a task that waits for one, what a machine needs to join, where a task goes when
 * there are several, and what the operator sees and sets of each. The server here is no node itself; each node
 * is an agent of its own with its own Docker, as on another machine.
 */
describe('the machines tasks run on', () => {
  let factory: Factory
  let waiting: Task

  const node = async (name: string) => (await factory.api('/api/nodes?fresh=1')).body.nodes.find((candidate: { name: string }) => candidate.name === name)
  const agents = (path: string, init: RequestInit = {}) => fetch(`${factory.agentUrl}${path}`, init)
  const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
  /** Run a task of `app` to its review. */
  const reviewed = async (request: string) => factory.until((await factory.request('app', request)).id, 'review')
  /** What a task waits for, as its record last said. */
  const waitsFor = (task: Task) => factory.notes(task.id).findLast(note => note.startsWith('info -:'))

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/app': { 'package.json': '{"name":"app"}\n' } }, local: false })
    // The operator's own recipe, so that no task has to work one out: a folder kept between the repository's tasks.
    assert.equal((await factory.api('/api/recipes/app', { body: { caches: ['node_modules'] } })).status, 200)
    waiting = await factory.request('app', 'Add a start script.')
  })

  after(() => factory.stop())

  describe('before any has joined', () => {
    it('keeps a task waiting, and says what is missing', async () => {
      await factory.eventually(() => waitsFor(waiting), 'the task to say why it waits')
      assert.equal(waitsFor(waiting), 'info -: There are no nodes. Add one under "Where tasks run" in the factory\'s settings.')
      assert.equal((await factory.task(waiting.id)).status, 'queued')
    })

    it('gives a waiting task up at once when the operator stops it', async () => {
      const task = await factory.request('app', 'Add a test script.')
      await factory.act(task, 'stop')
      const stopped = await factory.until(task.id, 'failed')
      assert.equal(JSON.parse(stopped.error!).en, 'Stopped.')
      assert.equal(stopped.node, null)
    })
  })

  describe('what a machine joins with', () => {
    it('is a script the server hands out, which names where the server takes agents', async () => {
      const script = await (await agents('/join.sh')).text()
      assert.match(script, new RegExp(`^SERVER="${factory.agentUrl}"$`, 'm'))
      assert.match(script, /docker run -d --name actor-agent /)
      // The page shows the line to run, with the join token in it.
      const { body } = await factory.api('/api/nodes')
      assert.match(body.join.command, new RegExp(`^curl -fsS ${factory.agentUrl}/join\\.sh \\| ACTOR_JOIN_TOKEN=\\S+ sh$`))
      assert.equal(body.join.image, false)
    })

    it('is refused with a join token that is wrong', async () => {
      const answer = await agents('/agent/join', {
        method: 'POST',
        headers: { ...bearer('not-the-token'), 'content-type': 'application/json' },
        body: '{"name":"x"}',
      })
      assert.equal(answer.status, 401)
      assert.deepEqual((await factory.api('/api/nodes')).body.nodes, [])
    })

    it('answers a machine it does not know nothing', async () => {
      for (const [method, path] of [
        ['POST', '/agent/poll'],
        ['POST', '/agent/push'],
        ['GET', `/agent/attachments/${waiting.id}?path=x`],
        ['PUT', `/agent/shots/${waiting.id}/plan-0.png`],
        ['GET', '/agent/snapshots/actor-env-acme-app:0123456789ab'],
        ['PUT', '/agent/snapshots/actor-env-acme-app:0123456789ab'],
      ]) {
        const answer = await agents(path, { method, headers: bearer('not-a-key'), ...(method === 'GET' ? {} : { body: '{}' }) })
        assert.equal(answer.status, 401, `${method} ${path}`)
      }
    })

    it("hands out the agent's image, when it has one, for the join token alone", async () => {
      const { join: joining } = (await factory.api('/api/nodes')).body
      const token = joining.command.match(/ACTOR_JOIN_TOKEN=(\S+)/)[1]
      assert.equal((await agents('/agent/image', { headers: bearer(token) })).status, 404)
      writeFileSync(join(factory.data, 'agent-image.tar.gz'), 'the image')
      assert.equal((await agents('/agent/image', { headers: bearer('not-the-token') })).status, 401)
      const answer = await agents('/agent/image', { headers: bearer(token) })
      assert.deepEqual([answer.status, answer.headers.get('content-length'), await answer.text()], [200, '9', 'the image'])
      assert.equal((await factory.api('/api/nodes')).body.join.image, true)
    })
  })

  describe('with two nodes', () => {
    let large: Node
    let small: Node
    let held: Task

    before(async () => {
      // One task of the default size fills either: four CPUs each.
      large = await factory.node('large', { cpus: 4, memory: 64 * GIB, available: 60 * GIB })
      small = await factory.node('small', { cpus: 4, memory: 16 * GIB, available: 14 * GIB })
    })

    it('starts the task that waited, on the node with the most memory free', async () => {
      waiting = await factory.until(waiting.id, 'review')
      assert.equal(waiting.node, 'large')
    })

    it("starts a repository's next task where its earlier ones are", async () => {
      assert.equal((await reviewed('Add a build script.')).node, 'large')
    })

    it('shows a node with what it has, what tasks may use there and what runs there', async () => {
      large.claude([{ stage: 'plan', hold: 'large', times: 1 }])
      held = await factory.request('app', 'Add a lint script.')
      await factory.eventually(() => large.stages(held.id).length, 'the task to start on the large node')
      const seen = await node('large')
      assert.equal(seen.there, true)
      assert.deepEqual(seen.capacity, { cpus: 4, memory: 51 })
      assert.deepEqual(seen.used, { cpus: 4, memory: 8 })
      assert.deepEqual(seen.tasks, [{ id: held.id, title: held.title }])
      // The two that wait for review keep their clones and containers there.
      assert.equal(seen.kept, 2)
      assert.deepEqual([seen.status.cpus, seen.status.memory, seen.status.online], [4, 64 * GIB, true])
      assert.deepEqual(
        seen.status.caches.map((cache: { repository: string; path: string }) => [cache.repository, cache.path]),
        [['acme/app', 'node_modules']],
      )
      assert.deepEqual(await node('small').then(found => [found.capacity, found.used, found.tasks, found.kept]), [
        { cpus: 4, memory: 12 },
        { cpus: 0, memory: 0 },
        [],
        0,
      ])
    })

    it('takes the next node when the first is full, and hands it the environment the first saved', async () => {
      // A node hands the server each environment it saves, for the nodes that lack it.
      await factory.eventually(
        () => existsSync(join(factory.data, 'snapshots')) && readdirSync(join(factory.data, 'snapshots')).length,
        'the saved environment',
      )
      assert.deepEqual(small.docker().images, [])
      const task = await reviewed('Add a format script.')
      assert.equal(task.node, 'small')
      const notes = factory.notes(task.id)
      assert.ok(notes.includes('info prepare: Taking the environment another node saved'))
      assert.ok(notes.includes('info prepare: Starting the environment: the standard image (Node.js) (from the saved environment)'))
      assert.deepEqual(
        small.docker().images.map(image => image.name),
        large.docker().images.map(image => image.name),
      )
    })

    it('says why a task waits when no node has room, and starts it when one has', async () => {
      small.claude([{ stage: 'plan', hold: 'small', times: 1 }])
      const second = await factory.request('app', 'Add a clean script.')
      await factory.eventually(() => small.stages(second.id).length, 'the task to start on the small node')
      const third = await factory.request('app', 'Add a watch script.')
      await factory.eventually(() => waitsFor(third), 'the task to say why it waits')
      assert.equal(
        waitsFor(third),
        'info -: Waiting for room on a node (needed: 4 CPUs, 8 GiB)\nlarge: 4 of 4 CPUs and 8 of 51 GiB in use\nsmall: 4 of 4 CPUs and 8 of 12 GiB in use',
      )
      large.release('large')
      await factory.until(held.id, 'review')
      assert.equal((await factory.until(third.id, 'review')).node, 'large')
      small.release('small')
      await factory.until(second.id, 'review')
    })

    it('gives no task to a node that cannot reach GitHub', async () => {
      large.online = false
      small.online = false
      // What a node says of itself is asked again when the nodes change.
      await factory.api('/api/nodes/large/limits', { body: {} })
      const task = await factory.request('app', 'Add a deploy script.')
      await factory.eventually(() => waitsFor(task), 'the task to say why it waits')
      assert.match(waitsFor(task)!, /\nlarge: cannot reach the outside network \(GitHub\)\nsmall: cannot reach the outside network \(GitHub\)$/)
      large.online = true
      await factory.api('/api/nodes/large/limits', { body: {} })
      assert.equal((await factory.until(task.id, 'review')).node, 'large')
      small.online = true
    })

    it('lets the operator set what tasks may use on a node', async () => {
      assert.equal((await factory.api('/api/nodes/small/limits', { body: { cpus: 2, memory: '6' } })).status, 200)
      assert.deepEqual((await node('small')).capacity, { cpus: 2, memory: 6 })
      const refused = await factory.api('/api/nodes/small/limits', { body: { cpus: -1 } })
      assert.deepEqual([refused.status, refused.body.error.en], [400, 'Enter CPU and memory as positive numbers.'])
      assert.equal((await factory.api('/api/nodes/nowhere/limits', { body: { cpus: 2 } })).status, 400)
      // Left empty, a limit goes back to what the node has.
      await factory.api('/api/nodes/small/limits', { body: { cpus: '', memory: null } })
      assert.deepEqual((await node('small')).capacity, { cpus: 4, memory: 12 })
    })

    it('removes a cache or a saved environment from a node when the operator asks, and nothing else of the node', async () => {
      const [cache] = (await node('small')).status.caches
      const [snapshot] = (await node('small')).status.snapshots
      assert.match(cache.volume, /^actor-cache-acme-app-[0-9a-f]{8}$/)
      const other = await factory.api('/api/nodes/small/caches/remove', { body: { volume: 'somebody-elses-volume' } })
      assert.deepEqual([other.status, other.body.error.en], [400, 'This is not a cache of actor.'])
      assert.equal((await factory.api('/api/nodes/small/snapshots/remove', { body: { image: 'ubuntu:24.04' } })).status, 400)
      await factory.api('/api/nodes/small/caches/remove', { body: { volume: cache.volume } })
      await factory.api('/api/nodes/small/snapshots/remove', { body: { image: snapshot.image } })
      const docker = small.docker()
      assert.deepEqual([docker.volumes, docker.images], [[], []])
      assert.deepEqual(await node('small').then(found => [found.status.caches, found.status.snapshots]), [[], []])
    })

    it('does not forget a node that still holds a task', async () => {
      const answer = await factory.api('/api/nodes/large/remove', { method: 'POST' })
      assert.equal(answer.status, 400)
      assert.match(answer.body.error.en, /^The node large has a task in progress \(/)
    })

    it('forgets a node whose tasks are over, and refuses its agent from then on', async () => {
      for (const task of (await factory.api('/api/tasks')).body.filter((listed: Task) => listed.node === 'small' && listed.status === 'review')) {
        await factory.act(task, 'discard')
        await factory.until(task.id, 'discarded')
      }
      assert.equal((await factory.api('/api/nodes/small/remove', { method: 'POST' })).status, 200)
      assert.equal(await node('small'), undefined)
      // The agent ends when the server no longer knows it.
      assert.equal(await small.ended, 1)
    })

    it('asked nothing of the stand-ins that they do not know', () => {
      assert.deepEqual([...large.notUnderstood(), ...small.notUnderstood()], [])
    })
  })
})
