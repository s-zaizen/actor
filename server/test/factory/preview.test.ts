import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { request } from 'node:http'
import type { IncomingHttpHeaders } from 'node:http'
import { connect } from 'node:net'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Machine } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * A preview: the application of a task that waits for review, started in the task's environment and opened in
 * the operator's browser through a listener of the server's own. The stand-in application (`standins/app.ts`) is
 * a real server that says back what it was asked, so these tests go the whole way: the listener, the connection
 * the node opened, the command that joins it to the application's port.
 */

interface Preview {
  port: number | null
  state: 'off' | 'starting' | 'live' | 'failed'
  steps: { text: { ja: string; en: string } | string; level: string }[]
  path: string
  error?: { ja: string; en: string } | string
  other?: string
  none: boolean
}

interface Answer {
  status: number
  headers: IncomingHttpHeaders
  body: Buffer
  text: string
}

/** Ask a preview's listener as a browser would, with whatever headers: `fetch` does not let a test name the host or the origin. */
function ask(factory: Factory, path: string, init: { method?: string; headers?: Record<string, string>; body?: Buffer | string } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const asked = request({ host: '127.0.0.1', port: factory.previewPort, path, method: init.method ?? 'GET', headers: init.headers }, response => {
      const chunks: Buffer[] = []
      response.on('data', chunk => chunks.push(chunk as Buffer))
      response.on('end', () => {
        const body = Buffer.concat(chunks)
        resolve({ status: response.statusCode ?? 0, headers: response.headers, body, text: body.toString('utf8') })
      })
    })
    asked.on('error', reject)
    asked.end(init.body)
  })
}

const english = (text: { ja: string; en: string } | string | undefined) => (typeof text === 'string' ? text : (text?.en ?? ''))

const state = async (factory: Factory, task: Pick<Task, 'id'>) => (await factory.api<Preview>(`/api/tasks/${task.id}/preview`)).body

const until = (factory: Factory, task: Pick<Task, 'id'>, wanted: Preview['state']) =>
  factory.eventually(async () => {
    const preview = await state(factory, task)
    return preview.state === wanted && preview
  }, `the preview of ${task.id} to be ${wanted}`)

/** The stand-in application of a task, as the stand-in for Docker on its machine has it: its process, while it runs. */
const application = (machine: Machine, task: Task) =>
  Number(machine.docker().containers.find(container => container.name === `actor-${task.id}-${task.repo}`.toLowerCase())?.labels['standin.preview.pid'] ?? 0)

/** What a preview says it did on the way up, without what the environment's start says of the environment. */
const steps = (preview: Preview) => preview.steps.map(step => english(step.text)).filter(text => !text.startsWith('Starting the environment'))

const reviewed = async (factory: Factory, repo: string, words: string) => factory.until((await factory.request(repo, words)).id, 'review')

const OWN = { services: [], env: { API_URL: 'http://api:8080' }, setup: [], checks: [], secrets: [], caches: [], missing: [], known: [], notes: '' }

describe('a preview', () => {
  let factory: Factory
  let task: Task

  before(async () => {
    factory = await Factory.start({
      repositories: {
        'acme/web': { 'package.json': '{"name":"web"}\n' },
        'acme/other': { 'package.json': '{"name":"other"}\n' },
        'acme/looked': { 'package.json': '{"name":"looked"}\n' },
        'acme/library': { 'README.md': '# library\n' },
        'acme/bare': { 'README.md': '# bare\n' },
        'acme/broken': { 'package.json': '{"name":"broken"}\n' },
      },
    })
    const save = (name: string, preview?: object | null) =>
      factory.api(`/api/recipes/${name}`, { body: { ...OWN, ...(preview === undefined ? {} : { preview }) } })
    await save('web', { command: 'standin-app --port 3000', port: 3000, path: '/start', env: { GREETING: 'hello' } })
    await save('other', { command: 'standin-app --port 4000', port: 4000 })
    await save('bare')
    await save('broken', { command: 'standin-app --fail', port: 3000 })
    task = await reviewed(factory, 'web', 'Add a page.')
  })

  after(() => factory.stop())

  describe('of a task under review', () => {
    it('is off until it is asked for, and the listener says so to a browser', async () => {
      const preview = await state(factory, task)
      assert.equal(preview.state, 'off')
      assert.equal(preview.port, factory.previewPort)
      const answer = await ask(factory, '/')
      assert.equal(answer.status, 503)
      assert.match(answer.text, /No preview is up/)
      assert.match((await ask(factory, '/', { headers: { 'accept-language': 'ja,en;q=0.5' } })).text, /プレビューはありません/)
    })

    it('starts the application the recipe names, with its variables, and says what it does on the way', async () => {
      assert.equal((await factory.act(task, 'preview')).status, 200)
      const preview = await until(factory, task, 'live')
      assert.equal(preview.path, '/start')
      assert.deepEqual(steps(preview), ['Starting the application: standin-app --port 3000'])
      const started = factory.calls('devcontainer').filter(call => call.preview)
      assert.equal(started.length, 1)
      assert.equal(started[0].preview, 'standin-app --port 3000')
      const env = started[0].env as Record<string, string>
      assert.equal(env.GREETING, 'hello')
      assert.equal(env.API_URL, 'http://api:8080')
      // None of it is a part of the task's record.
      assert.ok(!factory.notes(task.id).some(note => note.includes('Starting the application')))
    })

    it('asks the application as it would be asked on its own machine', async () => {
      const here = `127.0.0.1:${factory.previewPort}`
      const answer = await ask(factory, '/echo?x=1', {
        headers: {
          host: here,
          origin: `http://${here}`,
          referer: `http://${here}/start?tab=2`,
          cookie: 'theme=dark; actor_access=0123abcd; lang=ja',
          'x-forwarded-for': '203.0.113.7',
          'x-forwarded-host': 'actor.example.test',
          'accept-language': 'ja',
        },
      })
      assert.equal(answer.status, 200)
      const seen = JSON.parse(answer.text) as { method: string; url: string; headers: Record<string, string> }
      assert.equal(seen.url, '/echo?x=1')
      assert.equal(seen.headers.host, 'localhost:3000')
      assert.equal(seen.headers.origin, 'http://localhost:3000')
      assert.equal(seen.headers.referer, 'http://localhost:3000/start?tab=2')
      // The cookie that lets the operator into actor's page does not reach what a task made.
      assert.equal(seen.headers.cookie, 'theme=dark; lang=ja')
      assert.equal(seen.headers['x-forwarded-for'], undefined)
      assert.equal(seen.headers['x-forwarded-host'], undefined)
      assert.equal(seen.headers['accept-language'], 'ja')
    })

    it("leaves another site's name on a request that comes from there", async () => {
      const answer = await ask(factory, '/echo', {
        method: 'POST',
        headers: { origin: 'https://elsewhere.example.test', 'content-type': 'text/plain' },
        body: 'x',
      })
      assert.equal((JSON.parse(answer.text) as { headers: Record<string, string> }).headers.origin, 'https://elsewhere.example.test')
    })

    it('carries what a request sends and what an answer brings, whole', async () => {
      const sent = Buffer.from(Buffer.alloc(700_000, 0).map((_byte, index) => (index * 7) % 253))
      const posted = await ask(factory, '/echo', { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: sent })
      const seen = JSON.parse(posted.text) as { method: string; bytes: number; sha256: string }
      assert.equal(seen.method, 'POST')
      assert.equal(seen.bytes, sent.length)
      assert.equal(seen.sha256, createHash('sha256').update(sent).digest('hex'))
      const big = await ask(factory, '/big')
      assert.equal(big.body.length, 1_500_000)
      assert.equal(createHash('sha256').update(big.body).digest('hex'), big.headers['x-sha256'])
    })

    it('answers many requests at once, more than the connections the node keeps ready', async () => {
      const answers = await Promise.all(Array.from({ length: 20 }, (_unused, index) => ask(factory, `/echo?n=${index}`)))
      assert.deepEqual(
        answers.map(answer => (JSON.parse(answer.text) as { url: string }).url),
        Array.from({ length: 20 }, (_unused, index) => `/echo?n=${index}`),
      )
    })

    it("leads a redirect to the application's own address back to the listener, and leaves one to another site", async () => {
      assert.equal((await ask(factory, '/redirect')).headers.location, '/landed?from=redirect')
      assert.equal((await ask(factory, '/elsewhere')).headers.location, 'https://example.test/away')
    })

    it("passes the application's cookies without the name of its own machine, and never one of actor's name", async () => {
      // Neither as it is written nor with a space after the name, which a browser reads as the same name.
      assert.deepEqual((await ask(factory, '/cookies')).headers['set-cookie'], ['session=abc; Path=/; HttpOnly'])
    })

    it('says so when the application answers what no browser can be given, and goes on answering', async () => {
      // A status under 100: writing it would throw, and what nobody catches ends the server.
      const odd = await ask(factory, '/status-99')
      assert.equal(odd.status, 502)
      assert.match(odd.text, /could not be reached/)
      // A reason phrase with what no header can hold: the answer goes on with the status's usual one.
      const reason = await ask(factory, '/reason')
      assert.ok(reason.status === 200 || reason.status === 502, `answered ${reason.status}`)
      assert.equal((await ask(factory, '/echo')).status, 200)
      assert.equal((await factory.api('/api/tasks')).status, 200)
    })

    it('passes on no length of a body it does not carry', async () => {
      const asked = await ask(factory, '/echo', { headers: { 'content-length': '5' }, body: 'hello' })
      const seen = JSON.parse(asked.text) as { headers: Record<string, string>; bytes: number }
      assert.equal(seen.headers['content-length'], undefined)
      assert.equal(seen.bytes, 0)
      // The next request down a kept connection is read from its own start.
      assert.equal((JSON.parse((await ask(factory, '/echo?next')).text) as { url: string }).url, '/echo?next')
    })

    it('joins a connection that asks to become something else, as a page that reloads itself does', async () => {
      const socket = connect(factory.previewPort, '127.0.0.1')
      const here = `127.0.0.1:${factory.previewPort}`
      let heard = ''
      socket.on('data', chunk => (heard += chunk.toString('utf8')))
      socket.write(`GET /_next/webpack-hmr HTTP/1.1\r\nHost: ${here}\r\nOrigin: http://${here}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`)
      await factory.eventually(() => heard.includes('\r\n\r\n'), 'the upgrade to be answered')
      assert.match(heard, /^HTTP\/1\.1 101 /)
      assert.match(heard, /X-Asked-Host: localhost:3000\r\n/)
      assert.match(heard, /X-Asked-Origin: http:\/\/localhost:3000\r\n/)
      socket.write('ping over the joined connection')
      await factory.eventually(() => heard.endsWith('ping over the joined connection'), 'the echo')
      socket.destroy()
    })

    it('counts against its node what a run of the task would, while it is up', async () => {
      const { body } = await factory.api<{ nodes: { name: string; used: { memory: number } }[] }>('/api/nodes')
      assert.ok(body.nodes.find(node => node.name === 'local')!.used.memory > 0)
    })

    it('ends when it is stopped: the link leads nowhere, and the application is gone', async () => {
      const pid = application(factory, task)
      assert.ok(pid > 0)
      assert.equal((await factory.act(task, 'preview/stop')).status, 200)
      assert.equal((await state(factory, task)).state, 'off')
      assert.equal((await ask(factory, '/echo')).status, 503)
      await factory.eventually(() => application(factory, task) === 0, 'the application to be ended')
      await factory.eventually(async () => {
        const { body } = await factory.api<{ nodes: { name: string; used: { memory: number } }[] }>('/api/nodes')
        return body.nodes.find(node => node.name === 'local')!.used.memory === 0
      }, 'the node to be free of it')
    })

    it("is one at a time: starting another task's ends the one that is up", async () => {
      const second = await reviewed(factory, 'other', 'Add another page.')
      await factory.act(task, 'preview')
      await until(factory, task, 'live')
      assert.equal((await state(factory, second)).other, task.id)
      await factory.act(second, 'preview')
      await until(factory, second, 'live')
      assert.equal((await state(factory, task)).state, 'off')
      assert.equal((await state(factory, task)).other, second.id)
      assert.equal((JSON.parse((await ask(factory, '/echo')).text) as { headers: Record<string, string> }).headers.host, 'localhost:4000')
      await factory.eventually(() => application(factory, task) === 0, "the first task's application to be ended")
      await factory.act(second, 'preview/stop')
    })

    it('ends when the task is sent back, before its next run starts', async () => {
      await factory.act(task, 'preview')
      await until(factory, task, 'live')
      await factory.act(task, 'message', { text: 'Make the heading larger.' })
      assert.equal((await factory.until(task.id, 'review')).status, 'review')
      assert.equal((await state(factory, task)).state, 'off')
      assert.equal(application(factory, task), 0)
      assert.equal((await ask(factory, '/echo')).status, 503)
    })

    it('is not there for a task that is not under review', async () => {
      const done = await reviewed(factory, 'other', 'Add a third page.')
      await factory.act(done, 'discard')
      await factory.until(done.id, 'discarded')
      assert.equal((await factory.act(done, 'preview')).status, 409)
    })
  })

  describe('of a repository whose recipe does not say how', () => {
    it('has Claude Code work it out the first time, keeps that in the recipe, and charges the task', async () => {
      factory.claude([{ stage: 'preview', cost: 0.25, times: 1 }])
      const looked = await reviewed(factory, 'looked', 'Add a page.')
      const before = (await factory.task(looked.id)).cost_usd
      await factory.act(looked, 'preview')
      const preview = await until(factory, looked, 'live')
      assert.deepEqual(steps(preview), ['Claude Code is working out how the preview is started', 'Starting the application: standin-app'])
      const calls = factory.calls('claude').filter(call => call.kind === 'preview')
      assert.equal(calls.length, 1)
      const { body } = await factory.api<{ repositories: { name: string; recipe: { preview: unknown; source: string } }[] }>('/api/config')
      const recipe = body.repositories.find(repo => repo.name === 'looked')!.recipe
      assert.deepEqual(recipe.preview, { command: 'standin-app', port: 3000 })
      assert.equal(recipe.source, 'agent')
      // What was looked up is the task's: in its record, and on its bill.
      assert.ok(factory.notes(looked.id).includes('info prepare: Claude Code is working out how the preview is started'))
      assert.equal(Math.round(((await factory.task(looked.id)).cost_usd - before) * 100), 25)
      await factory.act(looked, 'preview/stop')
      await until(factory, looked, 'off')
      // The second time, the recipe says.
      await factory.act(looked, 'preview')
      await until(factory, looked, 'live')
      assert.equal(factory.calls('claude').filter(call => call.kind === 'preview').length, 1)
      await factory.act(looked, 'preview/stop')
    })

    it('says so when the repository has nothing a browser could open, and does not look again', async () => {
      factory.claude([{ stage: 'preview', write: { '.actor/preview.json': 'null' } }])
      const library = await reviewed(factory, 'library', 'Add a function.')
      assert.equal((await state(factory, library)).none, false)
      await factory.act(library, 'preview')
      const preview = await until(factory, library, 'failed')
      assert.match(english(preview.error), /nothing a browser could open/)
      assert.equal(preview.none, true)
      const asked = factory.calls('claude').filter(call => call.kind === 'preview').length
      await factory.act(library, 'preview')
      await factory.eventually(
        async () => (await state(factory, library)).steps.length > 0 && (await state(factory, library)).state === 'failed',
        'the second try to fail',
      )
      assert.equal(factory.calls('claude').filter(call => call.kind === 'preview').length, asked)
    })

    it("leaves an operator's own recipe to the operator", async () => {
      const bare = await reviewed(factory, 'bare', 'Add a line.')
      await factory.act(bare, 'preview')
      const preview = await until(factory, bare, 'failed')
      assert.match(english(preview.error), /The recipe does not say how the preview is started/)
    })
  })

  describe('of a task whose environment still has something listening on the port', () => {
    it('starts the environment again, which ends what a stage left there, and then the application', async () => {
      const held = await reviewed(factory, 'other', 'Add a footer.')
      // Once: what holds the port is gone when the containers have been stopped and started again.
      factory.standins.break('port held', { times: 1 })
      await factory.act(held, 'preview')
      const preview = await until(factory, held, 'live')
      assert.ok(steps(preview).includes('Something left in the environment listens on port 4000. The environment is stopped and started again'))
      assert.equal((JSON.parse((await ask(factory, '/echo')).text) as { headers: Record<string, string> }).headers.host, 'localhost:4000')
      await factory.act(held, 'preview/stop')
      await until(factory, held, 'off')
    })

    it('says so where the port is still held after that', async () => {
      const held = await reviewed(factory, 'other', 'Add a header.')
      factory.standins.break('port held', { times: 2 })
      await factory.act(held, 'preview')
      const preview = await until(factory, held, 'failed')
      assert.match(english(preview.error), /^Something else listens on port 4000 even after the environment was started again/)
      assert.equal(application(factory, held), 0)
    })
  })

  describe('whose application does not come up', () => {
    it('fails with what the application printed, and can be tried again', async () => {
      const broken = await reviewed(factory, 'broken', 'Add a page.')
      await factory.act(broken, 'preview')
      const preview = await until(factory, broken, 'failed')
      assert.match(english(preview.error), /The application ended while it was starting\.\n[\s\S]*EADDRINUSE/)
      assert.equal((await ask(factory, '/')).status, 503)
      // The task itself is as it was.
      assert.equal((await factory.task(broken.id)).status, 'review')
      await factory.api('/api/recipes/broken', { body: { ...OWN, preview: { command: 'standin-app', port: 3000 } } })
      await factory.act(broken, 'preview')
      await until(factory, broken, 'live')
      await factory.act(broken, 'preview/stop')
    })
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})

describe("a preview on another machine than the server's", () => {
  let factory: Factory
  let node: Machine
  let task: Task

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/web': { 'package.json': '{"name":"web"}\n' } }, local: false })
    node = await factory.node('bench')
    await factory.api('/api/recipes/web', { body: { ...OWN, preview: { command: 'standin-app', port: 3000 } } })
    task = await reviewed(factory, 'web', 'Add a page.')
  })

  after(() => factory.stop())

  it('reaches the application down connections that machine opened', async () => {
    await factory.act(task, 'preview')
    await until(factory, task, 'live')
    assert.ok(application(node, task) > 0)
    assert.equal((JSON.parse((await ask(factory, '/echo')).text) as { headers: Record<string, string> }).headers.host, 'localhost:3000')
  })

  it('is ended by its node when the server has restarted and knows of no preview', async () => {
    await factory.restart()
    assert.equal((await state(factory, task)).state, 'off')
    await factory.eventually(() => application(node, task) === 0, 'the application to be ended')
    // And can be started again, once the server has heard from the node.
    await factory.eventually(async () => {
      const { body } = await factory.api<{ nodes: { name: string; there: boolean; status: unknown }[] }>('/api/nodes')
      return body.nodes.some(listed => listed.name === 'bench' && listed.there && listed.status)
    }, 'the node to be back')
    await factory.act(task, 'preview')
    const preview = await factory.eventually(async () => {
      const now = await state(factory, task)
      return (now.state === 'live' || now.state === 'failed') && now
    }, 'the preview to be up again')
    assert.equal(preview.state, 'live', english(preview.error))
    assert.equal((await ask(factory, '/echo')).status, 200)
  })
})

describe('a preview on a server that asks for an access token', () => {
  let factory: Factory
  let task: Task

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/web': { 'package.json': '{"name":"web"}\n' } },
      env: { ACTOR_ACCESS_TOKEN: 'the-token', ACTOR_PREVIEW_IDLE_MINUTES: '0.03', ACTOR_REVIEW_IDLE_MINUTES: '0.01' },
    })
    await factory.signIn('the-token')
    await factory.api('/api/recipes/web', { body: { ...OWN, preview: { command: 'standin-app', port: 3000 } } })
    task = await reviewed(factory, 'web', 'Add a page.')
  })

  after(() => factory.stop())

  /** How many of the task's containers run. */
  const running = () =>
    factory.docker().containers.filter(container => container.running && container.labels['devcontainer.local_folder']?.includes(`/work/${task.id}/`)).length

  it("starts the task's containers again where they were stopped for the wait, and keeps them while it is up", async () => {
    await factory.eventually(() => running() === 0, 'the containers to be stopped for the wait')
    await factory.act(task, 'preview')
    await until(factory, task, 'live')
    assert.equal(running(), 1)
  })

  it("answers the operator's browser alone, which shows the cookie of actor's page", async () => {
    const refused = await ask(factory, '/echo')
    assert.equal(refused.status, 401)
    assert.match(refused.text, /Enter the access token/)
    assert.equal((await ask(factory, '/echo', { headers: { cookie: 'actor_access=0000' } })).status, 401)
    // A cookie of the same name that something else on this address set, for a narrower path, comes first: the page's own still counts.
    const narrower = `actor_access=0; ${factory.signedIn!.cookie}`
    assert.equal((await ask(factory, '/echo', { headers: { cookie: narrower } })).status, 200)
    assert.equal((await factory.api('/api/tasks', { headers: { cookie: narrower } })).status, 200)
    const answer = await ask(factory, '/echo', { headers: { cookie: `session=1; ${factory.signedIn!.cookie}` } })
    assert.equal(answer.status, 200)
    assert.equal((JSON.parse(answer.text) as { headers: Record<string, string> }).headers.cookie, 'session=1')
  })

  it("gives what a task made no way to ask actor's API as the operator: its page is another origin", async () => {
    // The browser sends the page's cookie to every port of the address, and says where the request comes from.
    const asked = await factory.api('/api/tasks', { body: { repo: 'web', prompt: 'Add a backdoor.' }, headers: { origin: factory.previewUrl } })
    assert.equal(asked.status, 403)
    assert.equal((await factory.api(`/api/tasks/${task.id}/discard`, { body: {}, headers: { origin: factory.previewUrl } })).status, 403)
  })

  it('does not join a connection for anybody else either', async () => {
    const socket = connect(factory.previewPort, '127.0.0.1')
    let heard = ''
    socket.on('data', chunk => (heard += chunk.toString('utf8')))
    socket.write('GET /hmr HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n')
    await factory.eventually(() => heard.includes('\r\n\r\n'), 'an answer')
    assert.match(heard, /^HTTP\/1\.1 401 /)
    socket.destroy()
  })

  it('is stopped once nobody has used it for long enough, and its containers after it', async () => {
    await until(factory, task, 'off')
    await factory.eventually(() => application(factory, task) === 0, 'the application to be ended')
    await factory.eventually(() => running() === 0, 'the containers to be stopped again')
  })
})

describe('a preview on a server without an access token', () => {
  let factory: Factory

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/web': { 'package.json': '{"name":"web"}\n' } } })
  })

  after(() => factory.stop())

  it("answers under the machine's own name alone, as the page does", async () => {
    assert.equal((await ask(factory, '/', { headers: { host: 'localhost:9999' } })).status, 503)
    assert.equal((await ask(factory, '/', { headers: { host: 'rebound.example.test' } })).status, 401)
  })

  it('takes a connection for a preview from a node alone, and for a preview that is up alone', async () => {
    const dial = (path: string, key: string) =>
      new Promise<number>((resolve, reject) => {
        const asked = request({
          host: '127.0.0.1',
          port: factory.agentPort,
          path,
          headers: { connection: 'Upgrade', upgrade: 'actor-tunnel', authorization: `Bearer ${key}` },
        })
        asked.on('response', response => resolve(response.statusCode ?? 0))
        asked.on('upgrade', (_response, socket) => (socket.destroy(), resolve(101)))
        asked.on('error', reject)
        asked.end()
      })
    assert.equal(await dial(`/agent/tunnel/${'0'.repeat(32)}`, 'not-a-key'), 401)
    assert.equal(await dial('/agent/tunnel/short', 'not-a-key'), 404)
  })
})
