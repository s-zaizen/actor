import assert from 'node:assert/strict'
import { request } from 'node:http'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'

/**
 * Who may reach what: the page and its API behind the access token, a request another site makes through the
 * operator's browser, and the agents' listener, which is a door of its own.
 */
describe('a factory that asks for an access token', () => {
  let factory: Factory

  const page = '<!doctype html><title>actor</title><div id="root"></div>'

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'README.md': '# app\n' } },
      env: { ACTOR_ACCESS_TOKEN: 'open sesame' },
      local: false,
      page: { 'index.html': page, 'assets/app.js': 'console.log("actor")\n' },
    })
  })

  after(() => factory.stop())

  it('serves the page itself to anybody, so that the page can ask for the token', async () => {
    assert.deepEqual(await factory.api('/').then(answer => [answer.status, answer.body]), [200, page])
    const script = await factory.api('/assets/app.js')
    assert.deepEqual([script.status, script.body], [200, 'console.log("actor")\n'])
    assert.match(script.headers.get('content-type')!, /javascript/)
    // An address of the page's own that is no file: the page, which reads the address itself.
    assert.deepEqual(await factory.api('/tasks/t123').then(answer => [answer.status, answer.body]), [200, page])
  })

  it('answers nothing of the API without the token', async () => {
    for (const path of ['/api/tasks', '/api/config', '/api/nodes', '/api/connections', '/api/journal', '/api/equipment', '/api/tasks/t123/events']) {
      const answer = await factory.api(path)
      assert.deepEqual([answer.status, answer.body.error.en], [401, 'Enter the access token.'], path)
    }
    assert.equal((await factory.api('/api/tasks', { body: { repo: 'app', prompt: 'Add a licence.' } })).status, 401)
  })

  it('refuses a token that is wrong', async () => {
    for (const token of ['', 'open', 'open sesame!', 'ｏｐｅｎ ｓｅｓａｍｅ']) {
      const answer = await factory.api('/api/login', { body: { token } })
      assert.deepEqual([answer.status, answer.body.error.en, answer.headers.get('set-cookie')], [401, 'The token is wrong.', null], token)
    }
  })

  it('gives a cookie for the right one, which the browser keeps to itself and sends to this site alone', async () => {
    const answer = await factory.signIn('open sesame')
    assert.equal(answer.status, 200)
    const cookie = answer.headers.get('set-cookie')!
    assert.match(cookie, /^actor_access=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=31536000$/)
    assert.ok(!cookie.includes('sesame'))
  })

  it('answers the API to whoever has the cookie, and to no other cookie', async () => {
    assert.equal((await factory.api('/api/tasks')).status, 200)
    assert.equal((await factory.api('/api/tasks', { headers: { cookie: 'actor_access=deadbeef' } })).status, 401)
    assert.equal((await factory.api('/api/tasks', { headers: { cookie: 'other=1' } })).status, 401)
  })

  it("refuses what another site asks through the operator's browser, cookie or not", async () => {
    const elsewhere = await factory.api('/api/tasks', { body: { repo: 'app', prompt: 'Add a backdoor.' }, headers: { origin: 'https://elsewhere.example' } })
    assert.deepEqual([elsewhere.status, elsewhere.body.error], [403, 'Cross-origin requests are not accepted.'])
    // A page without an origin of its own (sandboxed, or a file) says `null`: refused as well, and not an error of the server's.
    assert.equal((await factory.api('/api/tasks', { body: { repo: 'app', prompt: 'Add a backdoor.' }, headers: { origin: 'null' } })).status, 403)
    assert.equal((await factory.api('/api/login', { body: { token: 'open sesame' }, headers: { origin: 'https://elsewhere.example' } })).status, 403)
    assert.deepEqual((await factory.api('/api/tasks')).body, [])
    // The page's own requests name the page's own address.
    const own = await factory.api('/api/tasks', { body: { repo: 'app', prompt: 'Add a licence.' }, headers: { origin: factory.url } })
    assert.equal(own.status, 201)
  })

  it("lets no other origin show the page in a frame, where it could take the operator's clicks", async () => {
    for (const path of ['/', '/assets/app.js', '/api/login']) {
      const { headers } = await factory.api(path)
      assert.equal(headers.get('x-frame-options'), 'SAMEORIGIN', path)
      assert.equal(headers.get('content-security-policy'), "frame-ancestors 'self'", path)
    }
  })

  it('squeezes what it sends, but not the stream of a record, whose lines must not wait', async () => {
    const [task] = (await factory.api('/api/tasks')).body
    const config = await fetch(`${factory.url}/api/config`, { headers: { ...factory.signedIn, 'accept-encoding': 'gzip' } })
    assert.equal(config.headers.get('content-encoding'), 'gzip')
    const abort = new AbortController()
    const stream = await fetch(`${factory.url}/api/tasks/${task.id}/events`, {
      headers: { ...factory.signedIn, 'accept-encoding': 'gzip' },
      signal: abort.signal,
    })
    assert.deepEqual([stream.status, stream.headers.get('content-encoding')], [200, null])
    assert.match(stream.headers.get('content-type')!, /^text\/event-stream/)
    abort.abort()
  })

  it("keeps the agents' listener a door of its own: no page, no API, and a token of its own", async () => {
    assert.equal((await fetch(`${factory.agentUrl}/join.sh`)).status, 200)
    assert.equal((await fetch(`${factory.agentUrl}/api/tasks`)).status, 404)
    assert.equal((await fetch(`${factory.agentUrl}/`)).status, 404)
    // The page's cookie is nothing there.
    assert.equal((await fetch(`${factory.agentUrl}/agent/poll`, { method: 'POST', headers: factory.signedIn, body: '{}' })).status, 401)
  })
})

describe('a factory without an access token', () => {
  let factory: Factory

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/app': { 'README.md': '# app\n' } }, local: false })
  })

  after(() => factory.stop())

  /** A request as a browser sends it to the name the page was opened under: its status, and what it was answered. */
  const under = (host: string, path = '/api/nodes') =>
    new Promise<{ status: number; body: string }>((resolve, reject) => {
      request(`${factory.url}${path}`, { headers: { host } }, answer => {
        let body = ''
        answer.on('data', chunk => (body += chunk)).on('end', () => resolve({ status: answer.statusCode ?? 0, body }))
      })
        .on('error', reject)
        .end()
    })

  it("answers at the machine's own names, and at no other: a site whose name was pointed here reads nothing", async () => {
    const port = new URL(factory.url).port
    for (const own of [`127.0.0.1:${port}`, `localhost:${port}`, `actor.localhost:${port}`, `[::1]:${port}`, 'localhost'])
      assert.equal((await under(own)).status, 200, own)
    // The join token is among what `/api/nodes` tells.
    for (const other of [`evil.example:${port}`, `192.168.1.20:${port}`, `localhost.evil.example:${port}`, `127.0.0.1.evil.example:${port}`])
      assert.equal((await under(other)).status, 403, other)
    const refused = JSON.parse((await under(`evil.example:${port}`, '/api/tasks')).body) as { error: { en: string } }
    assert.match(refused.error.en, /^Without an access token, actor answers only at this machine's own address/)
  })
})

describe('the networks agents may come from', () => {
  it('lets nobody in from another network, whatever token they have', async () => {
    const factory = await Factory.start({ env: { ACTOR_AGENT_ALLOW: '10.0.0.0/8, 192.168.1.0/24' }, local: false })
    try {
      const answer = await fetch(`${factory.agentUrl}/join.sh`)
      assert.deepEqual([answer.status, await answer.json()], [403, { error: 'Not from here.' }])
      assert.equal((await fetch(`${factory.agentUrl}/agent/join`, { method: 'POST', body: '{}' })).status, 403)
    } finally {
      await factory.stop()
    }
  })

  it('lets in who comes from one of them', async () => {
    const factory = await Factory.start({ env: { ACTOR_AGENT_ALLOW: '10.0.0.0/8, 127.0.0.0/8' }, local: false })
    try {
      assert.equal((await fetch(`${factory.agentUrl}/join.sh`)).status, 200)
    } finally {
      await factory.stop()
    }
  })
})
