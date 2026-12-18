import '../support/data.ts'
import assert from 'node:assert/strict'
import { after, afterEach, before, describe, it, mock } from 'node:test'
import { listed, parts, providers } from '../../src/core/openrouter.ts'
import { answer } from '../support/standins/openrouter.ts'
import type { Router } from '../support/standins/openrouter.ts'

/** What OpenRouter lists, as actor asks for it: how often, and what it does when OpenRouter cannot answer. */
describe("what OpenRouter lists of a model's providers", () => {
  const provider = { swift: { name: 'Swift' } }
  // A model for each case: what was asked of one is kept, and would answer for the next.
  const router: Router = {
    key: 'sk-or-v1-standin',
    models: Object.fromEntries(['shared', 'aged', 'busy', 'held', 'gone'].map(name => [`acme/${name}-1`, { name: `Acme: ${name}`, providers: provider }])),
  }
  const real = globalThis.fetch
  /** The requests OpenRouter got, by their paths, and the answers it gives before it answers as it should. */
  let requests: string[] = []
  let first: Response[] = []
  const refusal = (status: number) => new Response(JSON.stringify({ error: { message: 'Not now.', code: status } }), { status })
  const swift = [{ slug: 'swift', name: 'Swift', quantization: null, tools: true, input: 1, output: 5 }]

  before(() => {
    globalThis.fetch = async (input, init) => {
      const request = new Request(input, init)
      requests.push(new URL(request.url).pathname.replace('/api/v1', ''))
      return first.shift() ?? (await answer(request, router)) ?? real(input, init)
    }
  })

  afterEach(() => {
    mock.timers.reset()
    requests = []
    first = []
  })

  after(() => {
    globalThis.fetch = real
  })

  it('takes a name apart at the `@`: the model, and the provider where one is named', () => {
    assert.deepEqual(parts('acme/coder-1'), { id: 'acme/coder-1' })
    assert.deepEqual(parts('acme/coder-1:free@swift/fast'), { id: 'acme/coder-1:free', provider: 'swift/fast' })
  })

  it('is asked for once, however many ask at the same time and whoever asks next', async () => {
    const [one, other, model] = await Promise.all([providers('acme/shared-1'), providers('acme/shared-1'), listed('acme/shared-1@swift')])
    assert.deepEqual([one, other], [swift, swift])
    assert.equal(model.name, 'Acme: shared (swift)')
    assert.deepEqual(await providers('acme/shared-1'), swift)
    // The model itself is asked once too, for the efforts it takes, which its providers' endpoints do not say.
    assert.deepEqual(requests, ['/models/acme/shared-1/endpoints', '/model/acme/shared-1'])
  })

  it('is asked for again after ten minutes', async () => {
    mock.timers.enable({ apis: ['Date'] })
    await providers('acme/aged-1')
    mock.timers.tick(599_000)
    await providers('acme/aged-1')
    assert.equal(requests.length, 1)
    mock.timers.tick(2_000)
    await providers('acme/aged-1')
    assert.equal(requests.length, 2)
  })

  it('is asked for again after a pause when OpenRouter has too many requests or fails', async () => {
    first = [refusal(429), refusal(503)]
    assert.deepEqual(await providers('acme/busy-1'), swift)
    assert.equal(requests.length, 3)
  })

  it('holds for a minute more when OpenRouter cannot be asked again, and is then asked for once more', async () => {
    mock.timers.enable({ apis: ['Date'] })
    await providers('acme/held-1')
    mock.timers.tick(601_000)
    first = [refusal(400)]
    assert.deepEqual(await providers('acme/held-1'), swift)
    mock.timers.tick(59_000)
    assert.deepEqual(await providers('acme/held-1'), swift)
    assert.equal(requests.length, 2)
    mock.timers.tick(2_000)
    await providers('acme/held-1')
    assert.equal(requests.length, 3)
  })

  it('does not hold when OpenRouter no longer has the model, or never said what it is', async () => {
    mock.timers.enable({ apis: ['Date'] })
    await providers('acme/gone-1')
    mock.timers.tick(601_000)
    delete router.models['acme/gone-1']
    await assert.rejects(providers('acme/gone-1'), { message: 'OpenRouter has no model named acme/gone-1.' })
    first = [refusal(400)]
    await assert.rejects(providers('acme/never-1'), /^Error: OpenRouter did not say what acme\/never-1 is: /)
    // Neither is kept: the next one who asks has OpenRouter asked.
    await assert.rejects(providers('acme/never-1'), { message: 'OpenRouter has no model named acme/never-1.' })
  })
})
