import '../support/data.ts'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, afterEach, describe, it, mock } from 'node:test'
import {
  hasAsked,
  isJoinToken,
  isThere,
  joinNode,
  joinScript,
  joinToken,
  launch,
  limitNode,
  listen,
  nodeOfKey,
  poll,
  push,
  readNodes,
  removeNode,
  seenAt,
  watch,
} from '../../src/control/nodes.ts'
import type { Handle, NodeDef } from '../../src/control/nodes.ts'
import type { Secrets } from '../../src/core/credentials.ts'
import type { Factory } from '../../src/core/factory.ts'
import { Problem } from '../../src/core/i18n.ts'
import type { Localized } from '../../src/core/i18n.ts'
import { PROTOCOL } from '../../src/core/protocol.ts'
import type { Report, Upstream } from '../../src/core/protocol.ts'
import type { Task } from '../../src/core/task.ts'
import { DATA } from '../support/data.ts'

// An agent's question waits up to 25 seconds on a timer that `poll` leaves running when the question is answered
// sooner; real timers would hold this process open after the last test. The clock is fake as well, and stands
// still until a test moves it on.
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-01-01T00:00:00.000Z') })
after(() => mock.timers.reset())

// Each test starts with no node, and with nobody watching the nodes.
afterEach(() => {
  watch({ changed: () => {}, adopt: () => {} })
  for (const { name } of readNodes()) removeNode(name)
})

/** A machine that has joined, as the server finds it by the key its agent sends. */
const joined = (name: string): NodeDef => nodeOfKey(joinNode({ name }).key)!

/** The agent asks, and is answered at once with whatever the server has for it. */
const ask = (node: NodeDef, reported: Report[] = []) => poll(node, reported, Promise.resolve())

/** The agent asks, and the question waits until there is something to say, or 25 seconds. */
const wait = (node: NodeDef) => poll(node, [], new Promise(() => {}))

/** A node whose agent has asked once, so that it counts as there. */
async function there(name: string): Promise<NodeDef> {
  const node = joined(name)
  await ask(node)
  return node
}

/** A job's messages as its agent sends them, numbered on from `seq`. */
const said = (id: string, seq: number, ...messages: Upstream[]) => messages.map((message, at) => ({ id, seq: seq + at, message }))

const hello: Upstream = { type: 'hello', protocol: PROTOCOL }

/** A task's run as the scheduler hands it to a node. This end of the jobs does not look into the task or the definition. */
const run = (task: string): Parameters<typeof launch>[1] => ({
  op: 'run',
  task: { id: task } as Task,
  factory: {} as Factory,
  credentials: {} as Secrets,
  env: {},
  resources: { cpus: 2, memory: 4 },
  stages: [],
  feedback: '',
})

const limits = (node: NodeDef | undefined) => ({ cpus: node?.cpus, memory: node?.memory })

/** For `assert.throws` and `assert.rejects`: an error for the operator, with these words. */
const problem = (text: Localized) => (error: unknown) => {
  assert.ok(error instanceof Problem)
  assert.deepEqual(error.text, text)
  return true
}

/** Whether a promise has settled once everything already under way has run. */
async function isSettled(promise: Promise<unknown>): Promise<boolean> {
  let settled = false
  void promise.then(
    () => (settled = true),
    () => (settled = true),
  )
  await new Promise(resolve => setImmediate(resolve))
  return settled
}

describe('joinToken', () => {
  it('makes the token once, and keeps it readable by the operator only', () => {
    const token = joinToken()
    assert.equal(joinToken(), token)
    // The settings page writes it into a shell command as it is.
    assert.match(token, /^[\w-]{32,}$/)
    assert.equal(statSync(join(DATA, 'join-token')).mode & 0o777, 0o600)
  })

  it('makes a new one on request, and the old one is refused from then on', () => {
    const old = joinToken()
    const renewed = joinToken(true)
    assert.notEqual(renewed, old)
    assert.equal(isJoinToken(renewed), true)
    assert.equal(isJoinToken(old), false)
  })

  it('refuses a token that is nearly right, shorter, longer or of other characters, without an error', () => {
    const token = joinToken()
    const nearly = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`
    for (const wrong of ['', token.slice(0, -1), `${token}A`, nearly, 'é'.repeat(token.length)]) assert.equal(isJoinToken(wrong), false, wrong)
  })

  it('makes a new token when the file holds none, rather than let in a machine that shows none', () => {
    writeFileSync(join(DATA, 'join-token'), ' \n')
    assert.match(joinToken(), /^[\w-]{32,}$/)
    assert.equal(isJoinToken(''), false)
    assert.equal(isJoinToken(' '), false)
  })
})

describe('joinNode', () => {
  it('names the node by the name the machine gives, in lower-case letters, digits and dashes', () => {
    assert.equal(joinNode({ name: 'Build Box.local' }).name, 'build-box-local')
    assert.equal(joinNode({ name: '--GPU_2--' }).name, 'gpu-2')
    assert.equal(joinNode({ name: 'サーバー' }).name, 'node')
    assert.deepEqual(
      readNodes().map(node => node.name),
      ['build-box-local', 'gpu-2', 'node'],
    )
  })

  it('keeps only a hash of the key it gives the machine', () => {
    const { name, key } = joinNode({ name: 'hashed' })
    assert.equal(readFileSync(join(DATA, 'nodes.json'), 'utf8').includes(key), false)
    assert.equal(nodeOfKey(key)?.name, name)
  })

  it('takes the limits a machine suggests the first time it joins, where they are positive numbers', () => {
    joinNode({ name: 'suggests', cpus: 6, memory: 12 })
    joinNode({ name: 'suggests', cpus: 16, memory: 64 })
    joinNode({ name: 'nonsense', cpus: 0, memory: -8 })
    joinNode({ name: 'not-numbers', cpus: Number.NaN, memory: Infinity })
    const of = (name: string) => limits(readNodes().find(node => node.name === name))
    assert.deepEqual(of('suggests'), { cpus: 6, memory: 12 })
    assert.deepEqual(of('nonsense'), { cpus: undefined, memory: undefined })
    assert.deepEqual(of('not-numbers'), { cpus: undefined, memory: undefined })
  })

  it('gives a machine that joins again under its name a new key, and keeps the limits the operator set', () => {
    const first = joinNode({ name: 'rebuilt', cpus: 8, memory: 16 })
    limitNode('rebuilt', { cpus: 2, memory: 4 })
    // Set up again from the start, the machine joins with the join token under the same name.
    const again = joinNode({ name: 'Rebuilt', cpus: 8, memory: 16 })
    assert.equal(again.name, 'rebuilt')
    assert.equal(nodeOfKey(first.key), undefined)
    assert.deepEqual(limits(nodeOfKey(again.key)), { cpus: 2, memory: 4 })
    assert.equal(readNodes().filter(node => node.name === 'rebuilt').length, 1)
  })
})

describe('nodeOfKey', () => {
  it('finds the node a key was given to, and none for any other text', () => {
    const { key } = joinNode({ name: 'keyed' })
    assert.equal(nodeOfKey(key)?.name, 'keyed')
    for (const other of ['', key.slice(1), `${key} `, joinToken()]) assert.equal(nodeOfKey(other), undefined, other)
  })
})

describe('limitNode', () => {
  it('sets what tasks may use on a node, and an amount left out goes back to the default', () => {
    const { key } = joinNode({ name: 'limited', cpus: 8, memory: 16 })
    limitNode('limited', { cpus: 2.5, memory: 4 })
    assert.deepEqual(limits(nodeOfKey(key)), { cpus: 2.5, memory: 4 })
    limitNode('limited', { cpus: 3 })
    assert.deepEqual(limits(nodeOfKey(key)), { cpus: 3, memory: undefined })
  })

  it('refuses a node that has not joined, and amounts that are not positive numbers, and then changes nothing', () => {
    assert.throws(() => limitNode('nobody', { cpus: 2 }), problem({ ja: 'そのノードは参加していません。', en: 'That node has not joined.' }))
    const { key } = joinNode({ name: 'careful', cpus: 8, memory: 16 })
    for (const wrong of [{ cpus: 0 }, { memory: -1 }, { cpus: Number.NaN }, { memory: Infinity }]) {
      assert.throws(
        () => limitNode('careful', wrong),
        problem({ ja: 'CPU とメモリは正の数で入れてください。', en: 'Enter CPU and memory as positive numbers.' }),
      )
    }
    assert.deepEqual(limits(nodeOfKey(key)), { cpus: 8, memory: 16 })
  })
})

describe('removeNode', () => {
  it('forgets a node: its agent is refused from then on, and it is no longer there', async () => {
    const { key } = joinNode({ name: 'leaving' })
    await ask(nodeOfKey(key)!)
    assert.equal(isThere('leaving'), true)
    removeNode('leaving')
    assert.equal(nodeOfKey(key), undefined)
    assert.equal(isThere('leaving'), false)
    assert.equal(seenAt('leaving'), undefined)
    assert.deepEqual(readNodes(), [])
  })
})

describe('watch', () => {
  it('tells the watcher when a node joins, gets new limits or is removed', () => {
    let changes = 0
    watch({ changed: () => changes++, adopt: () => {} })
    joinNode({ name: 'watched' })
    assert.equal(changes, 1)
    limitNode('watched', { cpus: 2 })
    assert.equal(changes, 2)
    removeNode('watched')
    assert.equal(changes, 3)
  })

  it('tells the watcher when a node comes, and when it comes back after a minute away, but not while it stays', async () => {
    const node = joined('returning')
    let changes = 0
    watch({ changed: () => changes++, adopt: () => {} })
    await ask(node)
    assert.equal(changes, 1)
    await ask(node)
    assert.equal(changes, 1)
    mock.timers.tick(60_000)
    await ask(node)
    assert.equal(changes, 2)
  })
})

describe('poll', () => {
  it('counts a node as there from its first question until a minute passes without a word from it', async () => {
    const node = joined('heartbeat')
    assert.equal(isThere('heartbeat'), false)
    assert.equal(seenAt('heartbeat'), undefined)
    await ask(node)
    assert.equal(seenAt('heartbeat'), Date.now())
    mock.timers.tick(59_999)
    assert.equal(isThere('heartbeat'), true)
    mock.timers.tick(1)
    assert.equal(isThere('heartbeat'), false)
  })

  it('counts what a node pushes as a word from it too', async () => {
    const node = await there('talkative')
    mock.timers.tick(50_000)
    push(node, [])
    mock.timers.tick(50_000)
    assert.equal(isThere('talkative'), true)
  })

  it('lets a question wait up to 25 seconds for something to say, then answers with nothing', async () => {
    const node = await there('patient')
    const question = wait(node)
    mock.timers.tick(24_999)
    assert.equal(await isSettled(question), false)
    mock.timers.tick(1)
    assert.deepEqual(await question, [])
    // The node is seen again as the answer goes: an agent that keeps asking keeps its node there.
    assert.equal(seenAt('patient'), Date.now())
  })
})

describe('hasAsked', () => {
  it('is true from the first question since this server started, also while the node is away, until the node is removed', async () => {
    const node = joined('newcomer')
    assert.equal(hasAsked('newcomer'), false)
    await ask(node)
    assert.equal(hasAsked('newcomer'), true)
    // Away, the node's jobs are still known here.
    mock.timers.tick(60_000)
    assert.equal(isThere('newcomer'), false)
    assert.equal(hasAsked('newcomer'), true)
    removeNode('newcomer')
    assert.equal(hasAsked('newcomer'), false)
  })
})

describe('launch', () => {
  it('refuses a job for a node whose agent has not asked, or has said nothing for a minute, as not responding', async () => {
    const asleep = joined('asleep')
    const refused = launch(asleep, { op: 'status' })
    await assert.rejects(refused.done, problem({ ja: 'ノード asleep が応答していません。', en: 'The node asleep is not responding.' }))
    // Nothing is left for the agent: neither the job nor a word to it.
    refused.tell({ type: 'stop' })
    assert.deepEqual(await ask(asleep), [])
    const quiet = await there('quiet')
    mock.timers.tick(60_000)
    await assert.rejects(launch(quiet, { op: 'status' }).done, problem({ ja: 'ノード quiet が応答していません。', en: 'The node quiet is not responding.' }))
  })

  it("wakes the agent's waiting question with the job, and gives the listener the job's messages up to its last word", async () => {
    const node = await there('worker')
    // The agent asks; there is nothing to do, so its question waits.
    const question = wait(node)
    const heard: Upstream[] = []
    const handle = launch(node, run('t1'), message => heard.push(message))
    // The job wakes it at once, with the number of the protocol the server speaks.
    const [start, ...more] = await question
    assert.deepEqual(more, [])
    assert.ok(start.type === 'start')
    assert.deepEqual(start.job, { protocol: PROTOCOL, ...run('t1') })
    // The agent starts a worker for it, and carries the worker's lines back numbered.
    const event: Upstream = { type: 'event', stage: 'plan', data: { type: 'assistant' } }
    push(node, said(start.id, 0, hello, { type: 'progress', text: 'Cloning' }, event, { type: 'task', patch: { stage: 'implement' } }, { type: 'done' }))
    assert.equal(await handle.done, undefined)
    // The hello and the last word are for the server; the listener gets the rest, in order.
    assert.deepEqual(heard, [{ type: 'progress', text: 'Cloning' }, event, { type: 'task', patch: { stage: 'implement' } }])
  })

  it("ends a job with its last word: done answers with its value, failed with the worker's words in both languages", async () => {
    const node = await there('ending')
    const measured = launch(node, { op: 'cache-sizes' })
    const removed = launch(node, { op: 'remove-cache', volume: 'actor-cache-app-npm' })
    const [first, second] = await ask(node)
    push(node, said(first.id, 0, hello, { type: 'done', value: { 'actor-cache-app-npm': 2048 } }))
    push(node, said(second.id, 0, hello, { type: 'failed', message: { ja: 'ボリュームは使用中です。', en: 'The volume is in use.' } }))
    assert.deepEqual(await measured.done, { 'actor-cache-app-npm': 2048 })
    await assert.rejects(removed.done, problem({ ja: 'ボリュームは使用中です。', en: 'The volume is in use.' }))
  })

  it('takes a message the agent sends again only once', async () => {
    const node = await there('resending')
    const heard: string[] = []
    const handle = launch(node, run('t2'), message => message.type === 'progress' && heard.push(message.text))
    const [start] = await ask(node)
    const first = said(start.id, 0, hello, { type: 'progress', text: 'Cloning' })
    push(node, first)
    // The answer to that push was lost on the way, so the agent sends the same messages again, with what was said since.
    push(node, [...first, ...said(start.id, 2, { type: 'progress', text: 'Starting the environment' })])
    assert.deepEqual(heard, ['Cloning', 'Starting the environment'])
    push(node, said(start.id, 3, { type: 'done' }))
    await handle.done
  })

  it('takes no word for a job from another node, and nothing after its last word', async () => {
    const node = await there('owner')
    const other = await there('stranger')
    const heard: Upstream[] = []
    const handle = launch(node, run('t3'), message => heard.push(message))
    const [start] = await ask(node)
    push(other, said(start.id, 0, { type: 'progress', text: 'Not mine to say' }, { type: 'done' }))
    assert.equal(await isSettled(handle.done), false)
    push(node, said(start.id, 0, { type: 'progress', text: 'Cloning' }, { type: 'done' }, { type: 'progress', text: 'Too late' }))
    await handle.done
    push(node, said(start.id, 3, { type: 'progress', text: 'Later still' }))
    push(node, said('no-such-job', 0, { type: 'done' }))
    assert.deepEqual(heard, [{ type: 'progress', text: 'Cloning' }])
  })

  it("passes a word to a running job at the agent's next question, waking it", async () => {
    const node = await there('listening')
    const handle = launch(node, run('t4'))
    const [start] = await ask(node)
    const question = wait(node)
    handle.tell({ type: 'say', text: 'Use the staging database.' })
    assert.deepEqual(await question, [{ type: 'tell', id: start.id, message: { type: 'say', text: 'Use the staging database.' } }])
    push(node, said(start.id, 0, hello, { type: 'done' }))
    await handle.done
  })

  it('gives the agent everything that piled up since it last asked, in order, and each thing once', async () => {
    const node = await there('busy')
    const status = launch(node, { op: 'status' })
    const sizes = launch(node, { op: 'cache-sizes' })
    status.tell({ type: 'stop' })
    const [first, second, third, ...more] = await ask(node)
    assert.deepEqual(more, [])
    assert.ok(first.type === 'start' && second.type === 'start')
    assert.deepEqual([first.job.op, second.job.op], ['status', 'cache-sizes'])
    assert.notEqual(first.id, second.id)
    assert.deepEqual(third, { type: 'tell', id: first.id, message: { type: 'stop' } })
    assert.deepEqual(await ask(node), [])
    push(node, [...said(first.id, 0, { type: 'done' }), ...said(second.id, 0, { type: 'done' })])
    await Promise.all([status.done, sizes.done])
  })
})

describe('a job the agent no longer has', () => {
  it('fails half a minute after it was started, when the agent asks without it: the agent was restarted under it', async () => {
    const node = await there('gpu-1')
    const handle = launch(node, run('t5'))
    const [start] = await ask(node)
    // Within half a minute the agent may not have started it yet.
    await ask(node)
    assert.equal(await isSettled(handle.done), false)
    // Reported, it stays however long it takes.
    mock.timers.tick(30_001)
    await ask(node, [{ id: start.id, task: 't5', resources: { cpus: 2, memory: 4 } }])
    assert.equal(await isSettled(handle.done), false)
    await ask(node)
    await assert.rejects(
      handle.done,
      problem({ ja: 'ノード gpu-1 のエージェントが再起動し、実行が失われました。', en: 'The agent of the node gpu-1 restarted, and the run was lost.' }),
    )
  })

  it('does not count a job as lost while its start still waits for the agent to ask', async () => {
    const node = await there('gpu-2')
    const handle = launch(node, run('t5'))
    // The agent could not be reached for half a minute; when it asks again it has not heard of the job yet.
    mock.timers.tick(31_000)
    const [start] = await ask(node)
    assert.equal(start.type, 'start')
    assert.equal(await isSettled(handle.done), false)
    push(node, said(start.id, 0, hello, { type: 'done', value: 'ran after all' }))
    assert.equal(await handle.done, 'ran after all')
  })
})

describe('a job the server does not know', () => {
  /** Watch for jobs to take up, as the scheduler does, and keep each offer. */
  function offers(): { node: string; job: Report; handle: Handle }[] {
    const taken: { node: string; job: Report; handle: Handle }[] = []
    watch({
      changed: () => {},
      adopt: (node, job, handle) => {
        taken.push({ node, job, handle })
        // Whoever takes a job up hears when it fails.
        handle.done.catch(() => {})
      },
    })
    return taken
  }

  it("offers a task's run the agent reports to the watcher, once, and nothing else", async () => {
    const taken = offers()
    const node = await there('kept-going')
    const report = { id: 'run-t6-0a1b2c3d', task: 't6', resources: { cpus: 4, memory: 8 } }
    // A job this server started is not offered; nor is a job of no task, which no one could take up.
    const known = launch(node, { op: 'status' })
    const [start] = await ask(node)
    await ask(node, [report, { id: start.id }, { id: 'status-4e5f6a7b' }])
    await ask(node, [report, { id: start.id }])
    assert.deepEqual(
      taken.map(({ node, job }) => ({ node, job })),
      [{ node: 'kept-going', job: report }],
    )
    push(node, said(start.id, 0, { type: 'done' }))
    await known.done
  })

  it("passes a taken-up job's messages to whoever listens from then on, and its last word to its handle", async () => {
    const taken = offers()
    const node = await there('carried-on')
    const report = { id: 'run-t7-5e6f7a8b', task: 't7' }
    await ask(node, [report])
    const [{ handle }] = taken
    // Its worker said more while this server was away: the numbers go on from there.
    push(node, said(report.id, 40, { type: 'progress', text: 'Before anyone listened' }))
    const heard: Upstream[] = []
    listen(report.id, message => heard.push(message))
    handle.tell({ type: 'say', text: 'Also update the docs.' })
    assert.deepEqual(await ask(node, [report]), [{ type: 'tell', id: report.id, message: { type: 'say', text: 'Also update the docs.' } }])
    push(node, said(report.id, 41, { type: 'progress', text: 'Verifying' }, { type: 'done' }))
    await handle.done
    assert.deepEqual(heard, [{ type: 'progress', text: 'Verifying' }])
  })

  it("lets a job that nobody took up fail without an error of the server's own", async () => {
    // Nobody takes it up: its task ended here while the node was away.
    watch({ changed: () => {}, adopt: () => {} })
    const node = await there('came-back')
    const report = { id: 'run-t8-9c0d1e2f', task: 't8' }
    const unhandled: unknown[] = []
    const noted = (reason: unknown) => unhandled.push(reason)
    process.on('unhandledRejection', noted)
    try {
      await ask(node, [report])
      push(node, said(report.id, 0, { type: 'failed', message: 'Stopped.' }))
      // A rejection nobody handles is reported once everything under way has run.
      await new Promise(resolve => setImmediate(resolve))
      await new Promise(resolve => setImmediate(resolve))
    } finally {
      process.off('unhandledRejection', noted)
    }
    assert.deepEqual(unhandled, [])
  })
})

describe('joinScript', () => {
  const script = joinScript('http://192.168.1.10:12001', 'actor:1.4')

  it("fetches the agent's image from the server with the join token, and starts the agent from it to restart with the machine", () => {
    assert.match(script, /^#!\/bin\/sh\n/)
    assert.match(script, /^SERVER="http:\/\/192\.168\.1\.10:12001"$/m)
    // The token comes from the machine's environment, and the script goes no further without it.
    assert.match(script, /^TOKEN="\$\{ACTOR_JOIN_TOKEN:\?/m)
    assert.match(script, /curl -fsS -H "Authorization: Bearer \$TOKEN" "\$SERVER\/agent\/image" \| gunzip \| docker load/)
    assert.match(script, /docker run -d --name actor-agent --restart unless-stopped/)
    assert.match(script, /-e ACTOR_SERVER="\$SERVER" -e ACTOR_JOIN_TOKEN="\$TOKEN" -e ACTOR_NODE_NAME="\$NAME"/)
    assert.match(script, /^ {2}actor:1\.4 node src\/agent\.ts/m)
  })

  it('gives the user it runs the agent as a name inside, which the image alone has only for its own users', () => {
    assert.match(script, /^docker run --rm actor:1\.4 cat \/etc\/passwd > "\$PASSWD"$/m)
    assert.match(
      script,
      /grep -q "\^\[\^:\]\*:\[\^:\]\*:\$\(id -u\):" "\$PASSWD" \|\| echo "actor:x:\$\(id -u\):\$\(id -g\)::\$DATA\/home:\/bin\/sh" >> "\$PASSWD"/,
    )
    assert.match(script, /-v "\$PASSWD:\/etc\/passwd:ro"/)
  })

  it('writes a script every sh reads, also the old bash that is the sh of macOS', () => {
    // That bash takes an apostrophe inside `${NAME:?message}` for a quote that is never closed.
    assert.doesNotMatch(script, /\$\{[^}]*'[^}]*\}/)
    const checked = spawnSync('sh', ['-n'], { input: script, encoding: 'utf8' })
    assert.deepEqual([checked.status, checked.stderr], [0, ''])
  })
})
