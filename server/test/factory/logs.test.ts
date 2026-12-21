import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * actor's own log, as a factory writes it while a task runs: what the server and its node say on their standard
 * output, for whoever runs actor. Here it is asked for at `debug`, to see everything it can hold.
 */
describe("actor's own log", () => {
  let factory: Factory
  let task: Task

  /** A value only the operator has, which reaches the task's environment and must reach nothing else. */
  const SECRET = 'the-value-of-a-variable-0451'

  /** The lines of an event, with what each says. */
  const said = (event: string) => factory.log().filter(line => line.event === event)

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/app': { 'package.json': '{"name":"app"}\n' } }, env: { ACTOR_LOG_LEVEL: 'debug' } })
    assert.equal((await factory.api('/api/repositories/app/env', { body: { name: 'API_PASSWORD', value: SECRET } })).status, 200)
    task = await factory.until((await factory.request('app', 'Add a start script.')).id, 'review')
  })

  after(() => factory.stop())

  it('is lines of JSON, each with when, how loud and what', () => {
    const lines = factory.log()
    assert.ok(lines.length > 20)
    for (const line of lines) {
      assert.ok(!Number.isNaN(Date.parse(line.time)), JSON.stringify(line))
      assert.match(line.level, /^(debug|info|warn|error)$/)
      assert.match(line.event, /^[a-z][a-z.-]*$/)
    }
  })

  it('says where the server listens and which node started', () => {
    assert.deepEqual(
      said('server.listening').map(line => line.port),
      [factory.port],
    )
    assert.deepEqual(
      said('server.agents.listening').map(line => line.port),
      [factory.agentPort],
    )
    assert.deepEqual(
      said('agent.started').map(line => line.node),
      ['local'],
    )
  })

  it('has every line of the journal: the task on its way, by its id', () => {
    const turns = said('journal.status')
      .filter(line => line.task === task.id)
      .map(line => line.text)
    assert.ok(turns.includes('Add a start script.: preparing its environment'), turns.join('\n'))
    assert.ok(turns.includes('Add a start script.: waiting for review'), turns.join('\n'))
    assert.ok(said('journal.stage').some(line => line.task === task.id))
    assert.ok(said('journal.start').some(line => line.source === 'server'))
  })

  it("follows the task's job from the server to its node and back", async () => {
    const mine = (event: string) => said(event).filter(line => line.task === task.id && line.op === 'run')
    // The task waits for review a moment before the server writes that the job is done.
    await factory.eventually(() => mine('job.done').length > 0, 'the server to hear that the job is done')
    const [handed] = mine('job.handed')
    assert.deepEqual([handed.node, handed.level], ['local', 'info'])
    // The node says when it took the job up and when it was through; the server, when it heard so.
    assert.deepEqual(
      ['job.started', 'job.ended', 'job.done'].map(event => mine(event).map(line => line.job)),
      [[handed.job], [handed.job], [handed.job]],
    )
    assert.equal(typeof mine('job.done')[0].ms, 'number')
    assert.deepEqual(mine('job.failed'), [])
  })

  it('has each request by its method, path and status, and nothing of what it carried', () => {
    const asked = said('http').filter(line => line.listener === 'page')
    assert.ok(asked.some(line => line.method === 'POST' && line.path === '/api/tasks' && line.status === 201 && typeof line.ms === 'number'))
    assert.ok(asked.some(line => line.method === 'POST' && line.path === '/api/repositories/app/env'))
    assert.ok(asked.every(line => !String(line.path).includes('?')))
    assert.ok(said('http').some(line => line.listener === 'agents' && line.path === '/agent/poll'))
  })

  it('has the commands a node ran by their names, passed on from the worker that ran them', () => {
    const commands = said('command')
    assert.ok(commands.length > 5)
    const names = new Set(commands.map(line => String(line.command)))
    assert.ok(
      [...names].some(name => name.startsWith('git ')),
      [...names].join(', '),
    )
    assert.ok(
      [...names].some(name => name.startsWith('devcontainer ')),
      [...names].join(', '),
    )
    for (const line of commands) {
      assert.match(String(line.command), /^[A-Za-z0-9_./-]+( [a-z][a-z-]*){0,2}$/)
      assert.equal(typeof line.code, 'number')
    }
  })

  it('never has a credential or the value of a variable, at its most talkative either', () => {
    const everything = factory.printedAll()
    const joinToken = readFileSync(join(factory.data, 'join-token'), 'utf8').trim()
    // The variable did reach the task's environment.
    assert.equal((factory.stages(task.id)[0].env as Record<string, string>).API_PASSWORD, SECRET)
    for (const secret of [SECRET, 'sk-ant-oat01-standin', 'ghs_standin', joinToken]) {
      assert.ok(secret.length > 8)
      assert.ok(!everything.includes(secret), `the log holds ${secret.slice(0, 6)}…`)
    }
  })
})
