import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory, MODEL } from '../support/factory.ts'
import type { Call } from '../support/standins/state.ts'

/**
 * OpenRouter: set on the settings page as a key and the models to offer from it. A task or stage whose model is
 * `openrouter/` and OpenRouter's name for one is run by pi in place of Claude Code, with actor's key. OpenRouter
 * is the stand-in's here: it has two models and takes one key.
 */
describe('OpenRouter', () => {
  let factory: Factory

  const KEY = 'sk-or-v1-standin'
  const get = (path: string) => factory.api(path)
  const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
  /** The calls of a stand-in that belong to a task, oldest first; pi's without the ones that only ask what its catalog has. */
  const all = (agent: 'claude' | 'pi', id: string): Call[] => factory.calls(agent).filter(call => call.cwd.includes(`/work/${id}/`))
  const asked = (agent: 'claude' | 'pi', id: string): Call[] => all(agent, id).filter(call => call.kind !== 'catalog')
  const catalogue = (id: string): Call[] => all('pi', id).filter(call => call.kind === 'catalog')
  const envOf = (call: Call) => call.env as Record<string, string | undefined>
  const modelOf = (call: Call) => call.args[call.args.indexOf('--model') + 1]
  const results = (id: string) =>
    factory
      .record(id)
      .map(event => event.data as { type: string } & Record<string, any>)
      .filter(data => data.type === 'result')

  before(async () => {
    // No Claude account is connected here, so the list of models is what OpenRouter gives and nothing is asked of Anthropic.
    factory = await Factory.start({ repositories: { 'acme/app': { 'README.md': '# app\n' } }, env: { CLAUDE_CODE_OAUTH_TOKEN: '' } })
    factory.openrouter({
      key: KEY,
      models: {
        'acme/coder-1': { name: 'Acme: Coder 1' },
        'acme/classic-1': { name: 'Acme: Classic 1' },
        'acme/reader-1': { name: 'Acme: Reader 1', tools: false },
        // What OpenRouter says little about: no limits, and a price for a token read and one written only.
        'acme/plain-1:free': { name: 'Acme: Plain 1 (free)', reasoning: false, context: null, output: null, pricing: { prompt: '0.0000003', completion: '0' } },
      },
    })
    factory.claude([{ stage: 'recipe', cost: 0.02, recipe: { notes: 'A plain repository.' } }])
    factory.pi(
      [
        { stage: 'recipe', cost: 0.01, recipe: { notes: 'A plain repository.' } },
        { stage: 'implement', cost: 0.25, write: { 'README.md': '# app\n\nMore.\n' } },
        { stage: 'verify', cost: 0.04, prose: 1 },
        { cost: 0.1 },
      ],
      // What this pi has in its own catalog: one of OpenRouter's models, and none of the others.
      ['openrouter/acme/classic-1', 'openrouter/acme/classic-1:free', 'another/acme/coder-1'],
    )
  })

  after(() => factory.stop())

  it('is not set at first, and takes a key before it takes models', async () => {
    assert.equal((await get('/api/connections?fresh=1')).body.openrouter, null)
    const early = await post('/api/connections/openrouter', { models: 'acme/coder-1' })
    assert.deepEqual([early.status, early.body.error.en], [400, 'Save a key for OpenRouter first.'])
    const spaced = await post('/api/connections/openrouter', { key: 'sk-or v1' })
    assert.deepEqual([spaced.status, spaced.body.error.en], [400, 'The key has a space in it.'])
  })

  it('says when OpenRouter does not take the key, and never hands a key back', async () => {
    const wrong = await post('/api/connections/openrouter', { key: 'sk-or-v1-another' })
    assert.deepEqual(wrong.body.openrouter, {
      models: [],
      error: { ja: 'OpenRouter がこの API キーを受け付けません', en: 'OpenRouter does not take this key' },
    })
    const saved = await post('/api/connections/openrouter', { key: ` ${KEY} ` })
    assert.deepEqual(saved.body.openrouter, { models: [], error: null })
    assert.ok(!JSON.stringify(saved.body).includes(KEY))
    assert.equal(JSON.parse(readFileSync(join(factory.data, 'secrets.json'), 'utf8')).openrouterKey, KEY)
  })

  it('offers the models OpenRouter has that call tools, under the names OpenRouter has for them', async () => {
    const unknown = await post('/api/connections/openrouter', { models: 'acme/coder-1 acme/gone' })
    assert.deepEqual([unknown.status, unknown.body.error.en], [400, 'OpenRouter has no model named acme/gone.'])
    const toolless = await post('/api/connections/openrouter', { models: 'acme/reader-1' })
    assert.deepEqual([toolless.status, toolless.body.error.en], [400, 'acme/reader-1 does not call tools, so no stage can be run on it.'])
    const half = await post('/api/connections/openrouter', { models: 'coder-1' })
    assert.deepEqual([half.status, half.body.error.en], [400, 'OpenRouter has no model named coder-1.'])
    assert.deepEqual((await get('/api/connections')).body.openrouter.models, [])

    // Written with actor's prefix or without it, with spaces or commas, once or twice: saved as OpenRouter names them.
    const saved = await post('/api/connections/openrouter', { models: ' openrouter/acme/coder-1,acme/plain-1:free  acme/coder-1 ' })
    assert.deepEqual(saved.body.openrouter, { models: ['acme/coder-1', 'acme/plain-1:free'], error: null })
    assert.deepEqual((await get('/api/models')).body.models, [
      { id: 'openrouter/acme/coder-1', name: 'Acme: Coder 1' },
      { id: 'openrouter/acme/plain-1:free', name: 'Acme: Plain 1 (free)' },
    ])
  })

  describe('a task that names one of its models', () => {
    let id: string

    before(async () => {
      id = (await factory.until((await factory.request('app', 'Say more in the README.', { model: 'openrouter/acme/coder-1', effort: 'xhigh' })).id, 'review'))
        .id
    })

    it('has pi asked once whether its catalog has the model', () => {
      const [first, ...more] = catalogue(id)
      assert.equal(first.args[first.args.indexOf('--list-models') + 1], 'acme/coder-1')
      assert.deepEqual(first.models, { providers: { openrouter: { apiKey: '$ACTOR_OPENROUTER_KEY' } } })
      assert.deepEqual(more, [])
      assert.deepEqual(all('pi', id)[0], first)
    })

    it("is run by pi on pi's own provider for OpenRouter, told what OpenRouter lists of the model, with actor's key under a name of its own", () => {
      assert.deepEqual(asked('claude', id), [])
      const calls = asked('pi', id)
      assert.ok(calls.length >= 3)
      for (const call of calls) {
        assert.deepEqual([modelOf(call), call.thinking], ['openrouter/acme/coder-1', 'xhigh'])
        assert.deepEqual(call.models, {
          providers: {
            openrouter: {
              apiKey: '$ACTOR_OPENROUTER_KEY',
              models: [
                {
                  id: 'acme/coder-1',
                  name: 'Acme: Coder 1',
                  reasoning: true,
                  input: ['text'],
                  contextWindow: 200_000,
                  maxTokens: 32_000,
                  cost: { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
                  thinkingLevelMap: { xhigh: 'xhigh', max: 'max' },
                },
              ],
            },
          },
        })
        assert.equal(envOf(call).ACTOR_OPENROUTER_KEY, KEY)
        // A project's own key for OpenRouter would be under this name; actor puts nothing there.
        assert.equal(envOf(call).OPENROUTER_API_KEY, undefined)
      }
    })

    it('counts what OpenRouter charged for each call, and the record says the same', async () => {
      // The stand-in answers twice where it ends with the form, and once where it does not: the recipe, the plan,
      // the change, and the check, which was asked for its form again and is one call all the same.
      const calls = [0.01, 0.2, 0.5, 0.04 + 0.08]
      assert.deepEqual(
        results(id).map(result => [result.total_cost_usd.toFixed(6), result.session_id]),
        calls.map(cost => [cost.toFixed(6), undefined]),
      )
      const task = (await get(`/api/tasks/${id}`)).body
      assert.deepEqual([task.status, task.cost_usd.toFixed(6)], ['review', '0.830000'])
      assert.equal(readFileSync(join(factory.data, 'work', id, 'app', 'README.md'), 'utf8'), '# app\n\nMore.\n')
    })

    it('shows the work under the name the model was chosen by', () => {
      const said = factory
        .record(id)
        .map(event => event.data as { type: string; message?: { model?: string } })
        .filter(data => data.type === 'assistant')
      assert.ok(said.length > 0)
      for (const data of said) assert.equal(data.message?.model, 'openrouter/acme/coder-1')
    })
  })

  it('tells pi what it can of a model OpenRouter says little about', async () => {
    const task = await factory.until(
      (await factory.request('app', 'Say still more in the README.', { model: 'openrouter/acme/plain-1:free', effort: 'high' })).id,
      'review',
    )
    const [call] = asked('pi', task.id)
    const [model] = (call.models as { providers: { openrouter: { models: Record<string, unknown>[] } } }).providers.openrouter.models
    assert.deepEqual(model, {
      id: 'acme/plain-1:free',
      name: 'Acme: Plain 1 (free)',
      reasoning: false,
      input: ['text'],
      contextWindow: 262_144,
      maxTokens: 32_768,
      cost: { input: 0.3, output: 0, cacheRead: 0.3, cacheWrite: 0.3 },
    })
  })

  it('leaves a model that pi has in its own catalog as the catalog has it, and adds only the key', async () => {
    const task = await factory.until(
      (await factory.request('app', 'Say even more in the README.', { model: 'openrouter/acme/classic-1', effort: 'max' })).id,
      'review',
    )
    assert.equal(catalogue(task.id).length, 1)
    const calls = asked('pi', task.id)
    assert.ok(calls.length >= 3)
    for (const call of calls) {
      assert.deepEqual([modelOf(call), call.thinking], ['openrouter/acme/classic-1', 'max'])
      assert.deepEqual(call.models, { providers: { openrouter: { apiKey: '$ACTOR_OPENROUTER_KEY' } } })
      assert.equal(envOf(call).ACTOR_OPENROUTER_KEY, KEY)
    }
  })

  it('stops a task on a model OpenRouter does not have, and says which', async () => {
    const task = await factory.until((await factory.request('app', 'Say it all in the README.', { model: 'openrouter/acme/gone' })).id, 'failed')
    assert.match(JSON.stringify(task.error), /OpenRouter has no model named acme\/gone\./)
    assert.deepEqual(asked('pi', task.id), [])
    assert.deepEqual(asked('claude', task.id), [])
  })

  it('leaves a task on another model to Claude Code and the Claude account', async () => {
    const task = await factory.until((await factory.request('app', 'Say the rest in the README.')).id, 'review')
    assert.deepEqual(asked('pi', task.id), [])
    for (const call of asked('claude', task.id)) assert.equal(call.args[call.args.indexOf('--model') + 1], MODEL)
  })

  it('is taken away, its models with it, when the key is emptied', async () => {
    assert.equal((await post('/api/connections/openrouter', { key: '' })).body.openrouter, null)
    const secrets = JSON.parse(readFileSync(join(factory.data, 'secrets.json'), 'utf8'))
    assert.deepEqual([secrets.openrouterKey, secrets.openrouterModels], [undefined, undefined])
    assert.equal((await get('/api/models')).status, 502)
    const task = await factory.until((await factory.request('app', 'Say it once more.', { model: 'openrouter/acme/coder-1' })).id, 'failed')
    assert.match(JSON.stringify(task.error), /Save a key for OpenRouter in the factory settings\./)
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
