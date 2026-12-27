import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { parse, stringify } from 'yaml'
import { Factory, MODEL } from '../support/factory.ts'
import type { Router } from '../support/standins/openrouter.ts'
import type { Call } from '../support/standins/state.ts'

/**
 * OpenRouter: set on the settings page as a key and the models to offer from it, each with the provider that is
 * to serve it where one is chosen. A task or stage whose model is `openrouter/` and OpenRouter's name for one is
 * run by pi in place of Claude Code, with actor's key. OpenRouter is the stand-in's here: it has a few models and
 * takes one key.
 */
describe('OpenRouter', () => {
  let factory: Factory

  const KEY = 'sk-or-v1-standin'
  const ROUTER: Router = {
    key: KEY,
    models: {
      'acme/coder-1': {
        name: 'Acme: Coder 1',
        // Two of actor's efforts are missing, and OpenRouter's lowest is none of actor's.
        efforts: ['high', 'medium', 'low', 'minimal'],
        providers: {
          swift: { name: 'Swift' },
          // Dearer and with other limits than the model at large, as a provider's faster endpoint is.
          'swift/fast': {
            name: 'Swift',
            context: 128_000,
            output: 64_000,
            pricing: { prompt: '0.000002', completion: '0.00001', input_cache_read: '0.0000002' },
          },
          'steady/fp4': { name: 'Steady', quantization: 'fp4', tools: false },
        },
      },
      'acme/classic-1': { name: 'Acme: Classic 1', providers: { steady: { name: 'Steady' } } },
      'acme/reader-1': { name: 'Acme: Reader 1', tools: false },
      // What OpenRouter says little about: no limits, and a price for a token read and one written only.
      'acme/plain-1:free': { name: 'Acme: Plain 1 (free)', reasoning: false, context: null, output: null, pricing: { prompt: '0.0000003', completion: '0' } },
    },
  }
  const BUSY = '429: {"message":"Provider returned error","code":429}'
  // What this pi has in its own catalog: one of OpenRouter's models, and none of the others.
  const CATALOG = ['openrouter/acme/classic-1', 'openrouter/acme/classic-1:free', 'another/acme/coder-1']
  const get = (path: string) => factory.api(path)
  const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
  /** The calls of a stand-in that belong to a task, oldest first; pi's without the ones that only ask what its catalog has. */
  const all = (agent: 'claude' | 'pi' | 'codex', id: string): Call[] => factory.calls(agent).filter(call => call.cwd.includes(`/work/${id}/`))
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
    factory.openrouter(ROUTER)
    factory.claude([{ stage: 'recipe', cost: 0.02, recipe: { notes: 'A plain repository.' } }])
    factory.pi(
      [
        { stage: 'recipe', cost: 0.01, recipe: { notes: 'A plain repository.' } },
        // The provider is busy when the change is asked for, and answers when asked again.
        { stage: 'implement', cost: 0.25, write: { 'README.md': '# app\n\nMore.\n' }, busy: BUSY },
        { stage: 'verify', cost: 0.04, prose: 1 },
        { cost: 0.1 },
      ],
      CATALOG,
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
      masked: 'sk-or-v1-••••',
      models: [],
      harness: 'pi',
      error: { ja: 'OpenRouter がこの API キーを受け付けません', en: 'OpenRouter does not take this key' },
    })
    const saved = await post('/api/connections/openrouter', { key: ` ${KEY} ` })
    assert.deepEqual(saved.body.openrouter, { masked: 'sk-or-v1-••••', models: [], harness: 'pi', error: null })
    assert.ok(!JSON.stringify(saved.body).includes(KEY))
    assert.equal(JSON.parse(readFileSync(join(factory.data, 'secrets.json'), 'utf8')).openrouterKey, KEY)
  })

  it('says so at once when OpenRouter is not reached, and does not keep the page waiting', async () => {
    factory.openrouter(null)
    const began = Date.now()
    const { openrouter } = (await get('/api/connections?fresh=1')).body
    assert.match(openrouter.error.en, /^OpenRouter could not be asked: /)
    assert.ok(Date.now() - began < 5000)
    factory.openrouter(ROUTER)
    assert.equal((await get('/api/connections?fresh=1')).body.openrouter.error, null)
  })

  it('offers the models OpenRouter has that call tools, under the names OpenRouter has for them', async () => {
    const unknown = await post('/api/connections/openrouter', { models: 'acme/coder-1 acme/gone' })
    assert.deepEqual([unknown.status, unknown.body.error.en], [400, 'OpenRouter has no model named acme/gone.'])
    const toolless = await post('/api/connections/openrouter', { models: 'acme/reader-1' })
    assert.deepEqual([toolless.status, toolless.body.error.en], [400, 'acme/reader-1 does not call tools, so no workflow can be run on it.'])
    const half = await post('/api/connections/openrouter', { models: 'coder-1' })
    assert.deepEqual([half.status, half.body.error.en], [400, 'OpenRouter has no model named coder-1.'])
    assert.deepEqual((await get('/api/connections')).body.openrouter.models, [])

    // Written with actor's prefix or without it, with spaces or commas, once or twice: saved as OpenRouter names them.
    const saved = await post('/api/connections/openrouter', { models: ' openrouter/acme/coder-1,acme/plain-1:free  acme/coder-1 ' })
    assert.deepEqual(saved.body.openrouter, { masked: 'sk-or-v1-••••', models: ['acme/coder-1', 'acme/plain-1:free'], harness: 'pi', error: null })
    // With the efforts each takes: a model that does not think takes none.
    assert.deepEqual((await get('/api/models')).body.models, [
      { id: 'openrouter/acme/coder-1', name: 'Acme: Coder 1', place: 'openrouter', efforts: ['low', 'medium', 'high'] },
      { id: 'openrouter/acme/plain-1:free', name: 'Acme: Plain 1 (free)', place: 'openrouter', efforts: [] },
    ])
  })

  it('lists the providers that serve a model, and offers the model with one of them that calls tools', async () => {
    assert.deepEqual((await get('/api/connections/openrouter/providers?model=acme/coder-1')).body.providers, [
      { slug: 'swift', name: 'Swift', quantization: null, tools: true, input: 1, output: 5 },
      { slug: 'swift/fast', name: 'Swift', quantization: null, tools: true, input: 2, output: 10 },
      { slug: 'steady/fp4', name: 'Steady', quantization: 'fp4', tools: false, input: 1, output: 5 },
    ])
    assert.deepEqual((await get('/api/connections/openrouter/providers?model=acme/plain-1:free')).body.providers, [])
    const unknown = await get('/api/connections/openrouter/providers?model=acme/gone')
    assert.deepEqual([unknown.status, unknown.body.error.en], [400, 'OpenRouter has no model named acme/gone.'])

    const nowhere = await post('/api/connections/openrouter', { models: 'acme/coder-1@nowhere' })
    assert.deepEqual([nowhere.status, nowhere.body.error.en], [400, 'OpenRouter has no provider named nowhere for acme/coder-1.'])
    const toolless = await post('/api/connections/openrouter', { models: 'acme/coder-1@steady/fp4' })
    assert.deepEqual([toolless.status, toolless.body.error.en], [400, 'acme/coder-1@steady/fp4 does not call tools, so no workflow can be run on it.'])

    // The same model may be offered as OpenRouter routes it and as one provider serves it.
    const saved = await post('/api/connections/openrouter', { models: 'acme/coder-1 acme/plain-1:free openrouter/acme/coder-1@swift/fast' })
    assert.deepEqual(saved.body.openrouter, {
      masked: 'sk-or-v1-••••',
      models: ['acme/coder-1', 'acme/plain-1:free', 'acme/coder-1@swift/fast'],
      harness: 'pi',
      error: null,
    })
    // The provider's endpoint takes the efforts the model takes.
    assert.deepEqual((await get('/api/models')).body.models, [
      { id: 'openrouter/acme/coder-1', name: 'Acme: Coder 1', place: 'openrouter', efforts: ['low', 'medium', 'high'] },
      { id: 'openrouter/acme/plain-1:free', name: 'Acme: Plain 1 (free)', place: 'openrouter', efforts: [] },
      { id: 'openrouter/acme/coder-1@swift/fast', name: 'Acme: Coder 1 (swift/fast)', place: 'openrouter', efforts: ['low', 'medium', 'high'] },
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

    it('gives pi its prompt on its input, where no length is too much, and not among the arguments', () => {
      for (const call of asked('pi', id)) {
        assert.ok(String(call.prompt).length > 0)
        assert.ok(!call.args.includes(String(call.prompt)) && !call.args.includes('--'))
      }
    })

    it('sets pi to ask a provider that is busy again for about five minutes, and says in the record when it does', () => {
      // Each environment's pi reads its settings from the folder actor keeps for it there.
      const homes = join(factory.standins.dir, 'homes')
      const settings = readdirSync(homes)
        .map(home => join(homes, home, '.actor-pi', 'agent', 'settings.json'))
        .filter(file => existsSync(file))
        .map(file => JSON.parse(readFileSync(file, 'utf8')))
      assert.ok(settings.length > 0)
      for (const one of settings) assert.deepEqual(one, { retry: { enabled: true, maxRetries: 9, baseDelayMs: 2000, maxAgentDelayMs: 60_000 } })
      // 2 s, then twice as long each time and never more than a minute, nine times: about five minutes in all.
      const waits = Array.from({ length: 9 }, (_, attempt) => Math.min(2000 * 2 ** attempt, 60_000))
      assert.equal(
        waits.reduce((sum, wait) => sum + wait, 0),
        302_000,
      )
      assert.ok(factory.notes(id).includes(`info implement: The model could not answer (${BUSY}). Asking again in 2 s (try 1 of 9).`))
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

  it('holds OpenRouter to the provider chosen for a model, and tells pi what that provider has', async () => {
    // pi has this model in its catalog; with a provider chosen it is told the model all the same, and not asked.
    const task = await factory.until(
      (await factory.request('app', 'Say yet more in the README.', { model: 'openrouter/acme/classic-1@steady', effort: 'high' })).id,
      'review',
    )
    assert.deepEqual(catalogue(task.id), [])
    const calls = asked('pi', task.id)
    assert.ok(calls.length >= 3)
    for (const call of calls) {
      assert.deepEqual([modelOf(call), call.thinking], ['openrouter/acme/classic-1', 'high'])
      assert.deepEqual(call.models, {
        providers: {
          openrouter: {
            apiKey: '$ACTOR_OPENROUTER_KEY',
            models: [
              {
                id: 'acme/classic-1',
                name: 'Acme: Classic 1 (steady)',
                reasoning: true,
                input: ['text'],
                contextWindow: 200_000,
                maxTokens: 32_000,
                cost: { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
                thinkingLevelMap: { xhigh: 'xhigh', max: 'max' },
                api: 'openai-completions',
                baseUrl: 'https://openrouter.ai/api/v1',
                compat: { openRouterRouting: { only: ['steady'], allow_fallbacks: false } },
              },
            ],
          },
        },
      })
    }
    const said = factory
      .record(task.id)
      .map(event => event.data as { type: string; message?: { model?: string } })
      .filter(data => data.type === 'assistant')
    assert.ok(said.length > 0)
    for (const data of said) assert.equal(data.message?.model, 'openrouter/acme/classic-1@steady')
  })

  it("tells pi a provider's own limits and prices, where they differ from the model's", async () => {
    const task = await factory.until((await factory.request('app', 'Say a little more.', { model: 'openrouter/acme/coder-1@swift/fast' })).id, 'review')
    const [call] = asked('pi', task.id)
    const [model] = (call.models as { providers: { openrouter: { models: Record<string, unknown>[] } } }).providers.openrouter.models
    assert.deepEqual(
      [model.contextWindow, model.maxTokens, model.cost, model.compat],
      [128_000, 64_000, { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2 }, { openRouterRouting: { only: ['swift/fast'], allow_fallbacks: false } }],
    )
  })

  it('stops a task on a provider OpenRouter does not have for the model, and says which', async () => {
    const task = await factory.until((await factory.request('app', 'Say it elsewhere.', { model: 'openrouter/acme/coder-1@nowhere' })).id, 'failed')
    assert.match(JSON.stringify(task.error), /OpenRouter has no provider named nowhere for acme\/coder-1\./)
    assert.deepEqual(asked('pi', task.id), [])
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

  describe('with Claude Code chosen as its agent', () => {
    let id: string

    before(async () => {
      assert.equal((await post('/api/connections/openrouter', { harness: 'claude-code' })).body.openrouter.harness, 'claude-code')
      id = (await factory.until((await factory.request('app', 'Say it in other words.', { model: 'openrouter/acme/coder-1' })).id, 'review')).id
    })

    it("is run by Claude Code, pointed at OpenRouter's Messages API with actor's key, and pi is not called for it", () => {
      assert.deepEqual(all('pi', id), [])
      const calls = asked('claude', id)
      assert.ok(calls.length >= 3)
      for (const call of calls) {
        assert.equal(modelOf(call), 'acme/coder-1')
        const env = envOf(call)
        assert.deepEqual([env.ANTHROPIC_BASE_URL, env.ANTHROPIC_AUTH_TOKEN, env.ANTHROPIC_API_KEY], ['https://openrouter.ai/api', KEY, ''])
        assert.deepEqual([env.ANTHROPIC_DEFAULT_HAIKU_MODEL, env.CLAUDE_CODE_SUBAGENT_MODEL], ['acme/coder-1', 'acme/coder-1'])
        assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, undefined)
        // The key reaches Claude Code from the environment, and is on no command line.
        assert.ok(!call.args.join(' ').includes(KEY))
      }
    })

    it("counts the tokens Claude Code reports at OpenRouter's prices for the model, not at Anthropic's", async () => {
      // The stand-in's conversation, after its first, second and third call: tokens as it reports them, each kind at
      // the model's price for a million (1 in, 5 out, 0.1 read from the cache, 1.25 written to it).
      const after = (calls: number) => (calls * 10 * 1 + calls * 100 * 5 + 1000 * calls * (calls - 1) * 0.1 + calls * 2000 * 1.25) / 1e6
      assert.deepEqual(
        results(id).map(result => result.total_cost_usd.toFixed(6)),
        [1, 2, 3].map(calls => after(calls).toFixed(6)),
      )
      const task = (await get(`/api/tasks/${id}`)).body
      assert.deepEqual([task.status, task.cost_usd.toFixed(6)], ['review', after(3).toFixed(6)])
    })

    it('leaves a model held to one provider to pi: Claude Code cannot say which provider is to serve it', async () => {
      await post('/api/connections/openrouter', { models: 'acme/coder-1@swift' })
      const held = await factory.until((await factory.request('app', 'Say it faster.', { model: 'openrouter/acme/coder-1@swift' })).id, 'review')
      assert.deepEqual(asked('claude', held.id), [])
      assert.ok(asked('pi', held.id).length >= 3)
    })

    it('goes back to pi when pi is chosen again', async () => {
      assert.equal((await post('/api/connections/openrouter', { harness: 'pi' })).body.openrouter.harness, 'pi')
      assert.equal(JSON.parse(readFileSync(join(factory.data, 'secrets.json'), 'utf8')).openrouterHarness, undefined)
    })
  })

  describe('with Codex chosen as its agent', () => {
    let id: string

    before(async () => {
      assert.equal((await post('/api/connections/openrouter', { harness: 'codex' })).body.openrouter.harness, 'codex')
      id = (await factory.until((await factory.request('app', 'Say it plainly.', { model: 'openrouter/acme/coder-1', effort: 'high' })).id, 'review')).id
    })

    it("is run by Codex on OpenRouter's Responses API, set up by a file of its own that names actor's key, and pi and Claude Code are not called", () => {
      assert.deepEqual(all('pi', id), [])
      assert.deepEqual(asked('claude', id), [])
      const calls = all('codex', id)
      assert.ok(calls.length >= 3)
      for (const call of calls) {
        assert.equal(call.args[0], 'exec')
        const config = call.config as string
        for (const line of [
          'model = "acme/coder-1"',
          'model_provider = "openrouter"',
          'model_reasoning_effort = "high"',
          'approval_policy = "never"',
          'sandbox_mode = "danger-full-access"',
          'web_search = "disabled"',
          'base_url = "https://openrouter.ai/api/v1"',
          'env_key = "ACTOR_OPENROUTER_KEY"',
          'wire_api = "responses"',
        ])
          assert.ok(config.split('\n').includes(line), line)
        assert.match(config, /\[analytics\]\nenabled = false/)
        const env = envOf(call)
        assert.equal(env.ACTOR_OPENROUTER_KEY, KEY)
        // Nothing of OpenAI's or of the Claude account reaches it, and the key is on no command line and in no file.
        assert.deepEqual([env.OPENAI_API_KEY, env.CODEX_API_KEY, env.CLAUDE_CODE_OAUTH_TOKEN], [undefined, undefined, undefined])
        assert.ok(!call.args.join(' ').includes(KEY))
        assert.ok(!config.includes(KEY))
      }
    })

    it('goes on in one conversation from stage to stage', () => {
      const [first, ...later] = all('codex', id)
      assert.equal(first.resumed, null)
      const thread = factory
        .record(id)
        .map(event => event.data as { type: string; subtype?: string; session_id?: string })
        .find(data => data.type === 'system' && data.subtype === 'init')?.session_id
      assert.ok(thread && later.length >= 2)
      for (const call of later) assert.deepEqual([call.args.slice(0, 3), call.resumed], [['exec', 'resume', thread], thread])
    })

    it("counts each call's own tokens at OpenRouter's prices, though Codex tells a conversation's in all", async () => {
      // Each turn reads 2110 tokens, 2000 of them from the cache, and writes 100: at the model's prices for a
      // million (1 in, 5 out, 0.1 read from the cache), 110 + 200 + 500 millionths of a dollar.
      const turn = (110 * 1 + 2000 * 0.1 + 100 * 5) / 1e6
      const costs = results(id).map(result => result.total_cost_usd.toFixed(6))
      assert.ok(costs.length >= 3)
      assert.deepEqual(
        costs,
        costs.map(() => turn.toFixed(6)),
      )
      const task = (await get(`/api/tasks/${id}`)).body
      assert.deepEqual([task.status, task.cost_usd.toFixed(6)], ['review', (turn * costs.length).toFixed(6)])
    })

    it('hands in the report form it was asked for, and shows the work under the name the model was chosen by', () => {
      const forms = results(id).filter(result => result.structured_output)
      assert.ok(forms.length >= 3)
      // Codex's warnings are said in the record in its own words, and the work goes on.
      const notes = factory
        .record(id)
        .map(event => event.data as { type: string; text?: unknown })
        .filter(data => data.type === 'actor' && typeof data.text === 'string')
        .map(data => data.text as string)
      assert.ok(notes.some(text => text.startsWith('Model metadata for')))
      assert.ok(!notes.includes(''))
      const said = factory
        .record(id)
        .map(event => event.data as { type: string; message?: { model?: string } })
        .filter(data => data.type === 'assistant')
      assert.ok(said.length > 0)
      for (const data of said) assert.equal(data.message?.model, 'openrouter/acme/coder-1')
    })

    it('leaves a model held to one provider to pi: Codex cannot say which provider is to serve it', async () => {
      await post('/api/connections/openrouter', { models: 'acme/coder-1@swift' })
      const held = await factory.until((await factory.request('app', 'Say it at once.', { model: 'openrouter/acme/coder-1@swift' })).id, 'review')
      assert.deepEqual(all('codex', held.id), [])
      assert.ok(asked('pi', held.id).length >= 3)
    })

    it('goes back to pi when pi is chosen again', async () => {
      assert.equal((await post('/api/connections/openrouter', { harness: 'pi' })).body.openrouter.harness, 'pi')
      assert.equal(JSON.parse(readFileSync(join(factory.data, 'secrets.json'), 'utf8')).openrouterHarness, undefined)
    })
  })

  describe('with an agent of its own for a workflow', () => {
    let saved: string
    let id: string

    /** The definition in use with OpenRouter's model for every workflow, run as `harness` says for the definition and for some workflows. */
    const definedWith = (harness: string, own: Record<string, string>, model = 'openrouter/acme/coder-1') => {
      const definition = parse(saved) as { agent: Record<string, string>; stages: Record<string, unknown>[] }
      definition.agent = { ...definition.agent, model, harness }
      for (const stage of definition.stages) if (typeof stage.id === 'string' && own[stage.id]) stage.harness = own[stage.id]
      return stringify(definition)
    }

    before(async () => {
      saved = (await get('/api/factory/yaml')).body.text
      // The connections leave OpenRouter's models to pi; the definition has them run on Claude Code, and the implementation on Codex.
      assert.equal((await post('/api/connections/openrouter', { harness: 'pi' })).body.openrouter.harness, 'pi')
      assert.equal((await post('/api/factory/yaml', { text: definedWith('claude-code', { implement: 'codex' }) })).status, 200)
      id = (await factory.until((await factory.request('app', 'Say it gently.')).id, 'review')).id
    })

    after(async () => {
      await post('/api/factory/yaml', { text: saved })
    })

    it('runs each workflow on the agent named for it, or for the definition, before the one chosen in the connections', () => {
      assert.deepEqual(
        asked('claude', id).map(call => call.kind),
        ['plan', 'verify'],
      )
      assert.deepEqual(
        all('codex', id).map(call => call.kind),
        ['implement'],
      )
      assert.deepEqual(asked('pi', id), [])
    })

    it('tells a workflow whose agent has not been in the conversation the request and what the workflows before it reported', () => {
      const [implement] = all('codex', id)
      assert.match(implement.prompt as string, /# Request\n\nSay it gently\./)
      assert.match(implement.prompt as string, /# What the stages before this one reported[\s\S]*### Plan/)
      // Back on Claude Code, verifying goes on in the conversation the plan began, and is told none of it again.
      const [plan, verify] = asked('claude', id)
      assert.equal(verify.resumed, plan.session)
      assert.doesNotMatch(verify.prompt as string, /What the stages before this one reported/)
    })

    it('refuses an agent that cannot run the model it would run', async () => {
      const refused = await post('/api/factory/yaml', { text: definedWith('claude-code', { implement: 'codex' }, MODEL) })
      assert.equal(refused.status, 400)
      assert.match(refused.body.error.en, /^Implement: Codex cannot run the-usual-model\./)
    })
  })

  describe('a task that failed in a stage and is run again', () => {
    const FAILURE = '500: {"message":"Internal Server Error","code":500}'
    const NOTE = /## Note from actor\n\nThis stage was started before and ended early: 500: /
    let kept: unknown

    before(() => {
      kept = factory.standins.read('pi', [])
    })

    after(async () => {
      factory.pi(kept as never[], CATALOG)
      factory.codex([])
      await post('/api/connections/openrouter', { harness: 'pi' })
    })

    it("goes on from that stage in pi's conversation, and does not repeat the stages that had ended", async () => {
      assert.equal((await post('/api/connections/openrouter', { harness: 'pi' })).body.openrouter.harness, 'pi')
      factory.pi([{ stage: 'implement', error: FAILURE }, ...(kept as never[])], CATALOG)
      const failed = await factory.until((await factory.request('app', 'Say it twice.', { model: 'openrouter/acme/coder-1' })).id, 'failed')
      assert.equal(failed.stage, 'implement')
      // pi's conversation is not the task's session, which is Claude Code's alone; the record has where it began.
      assert.equal(failed.session_id, null)
      factory.pi(kept as never[], CATALOG)
      await factory.act(failed, 'retry')
      const task = await factory.until(failed.id, 'review')
      const calls = asked('pi', task.id).filter(call => call.kind !== 'verify')
      assert.deepEqual(
        calls.map(call => call.kind),
        ['plan', 'implement', 'implement'],
      )
      assert.match(calls[2].prompt as string, NOTE)
      assert.deepEqual(
        calls.map(call => call.session),
        calls.map(() => `actor-${task.id}`),
      )
    })

    it("goes on from that stage in Codex's conversation too", async () => {
      assert.equal((await post('/api/connections/openrouter', { harness: 'codex' })).body.openrouter.harness, 'codex')
      factory.codex([{ stage: 'implement', error: FAILURE }])
      const failed = await factory.until((await factory.request('app', 'Say it thrice.', { model: 'openrouter/acme/coder-1' })).id, 'failed')
      assert.equal(failed.stage, 'implement')
      factory.codex([])
      await factory.act(failed, 'retry')
      const task = await factory.until(failed.id, 'review')
      const calls = all('codex', task.id).filter(call => call.kind !== 'verify')
      assert.deepEqual(
        calls.map(call => call.kind),
        ['plan', 'implement', 'implement'],
      )
      assert.match(calls[2].prompt as string, NOTE)
      // The same conversation as the stages before it.
      assert.ok(calls[1].resumed)
      assert.equal(calls[2].resumed, calls[1].resumed)
    })
  })

  describe('a request longer than a command line can hold', () => {
    // Longer than one argument may be on Linux (128 KiB), and than all of them together on macOS (1 MiB).
    const LONG = `Say all of this in the README.\n\n${'A line of what is wanted. '.repeat(50_000)}`.trim()

    for (const harness of ['pi', 'codex'] as const)
      it(`reaches ${harness} whole`, async () => {
        assert.equal((await post('/api/connections/openrouter', { harness })).body.openrouter.harness, harness)
        const task = await factory.until((await factory.request('app', LONG, { model: 'openrouter/acme/coder-1' })).id, 'review')
        const [first] = harness === 'pi' ? asked('pi', task.id) : all('codex', task.id)
        assert.ok(String(first.prompt).includes(LONG))
        assert.equal(task.error, null)
      })
  })

  describe('when OpenRouter refuses the calls for the account', () => {
    const REFUSAL = '402: {"message":"This request requires more credits, or fewer max_tokens.","code":402}'
    let kept: unknown

    before(async () => {
      kept = factory.standins.read('pi', [])
      assert.equal((await post('/api/connections/openrouter', { harness: 'pi' })).body.openrouter.harness, 'pi')
    })

    after(() => factory.pi(kept as never[], CATALOG))

    it('holds the tasks on its models, and no task on another place', async () => {
      factory.pi([{ error: REFUSAL }])
      const held = await factory.until(
        (await factory.request('app', 'Say it in bold.', { model: 'openrouter/acme/coder-1' })).id,
        task => task.status === 'queued' && factory.notes(task.id).some(note => note.startsWith('info plan: Waiting: calls to OpenRouter are refused (402: ')),
      )
      assert.equal(held.error, null)
      // Claude's models are asked with the Claude account, which is not held.
      const other = await factory.until((await factory.request('app', 'Say it in italics.', { model: MODEL })).id, task => task.status !== 'queued')
      assert.notEqual(other.status, 'queued')
      await factory.act(other, 'discard')
      // The key saved again, the task goes on.
      factory.pi(kept as never[], CATALOG)
      assert.equal((await post('/api/connections/openrouter', { key: KEY })).status, 200)
      assert.equal((await factory.until(held.id, 'review')).error, null)
    })
  })

  it('is taken away, its models with it, when the key is emptied', async () => {
    await post('/api/connections/openrouter', { harness: 'claude-code' })
    assert.equal((await post('/api/connections/openrouter', { key: '' })).body.openrouter, null)
    const secrets = JSON.parse(readFileSync(join(factory.data, 'secrets.json'), 'utf8'))
    assert.deepEqual([secrets.openrouterKey, secrets.openrouterModels, secrets.openrouterHarness], [undefined, undefined, undefined])
    assert.equal((await get('/api/models')).status, 502)
    const task = await factory.until((await factory.request('app', 'Say it once more.', { model: 'openrouter/acme/coder-1' })).id, 'failed')
    assert.match(JSON.stringify(task.error), /Save a key for OpenRouter in the factory settings\./)
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
