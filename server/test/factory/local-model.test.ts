import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory, MODEL } from '../support/factory.ts'
import type { Call } from '../support/standins/state.ts'

/**
 * The operator's own model: set on the settings page as an address and a name. A task or stage whose model is
 * that name is run by pi in place of Claude Code. Nothing answers at the address here; the stand-ins for pi and
 * for Claude Code show which of them was called, and with what.
 */
describe("the operator's own model", () => {
  let factory: Factory

  const get = (path: string) => factory.api(path)
  const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
  /** The calls of a stand-in that belong to a task, oldest first. */
  const asked = (agent: 'claude' | 'pi', id: string): Call[] => factory.calls(agent).filter(call => call.cwd.includes(`/work/${id}/`))
  const envOf = (call: Call) => call.env as Record<string, string | undefined>
  /** What the record of a task holds of one kind of event, oldest first. */
  const events = (id: string, type: string) =>
    factory
      .record(id)
      .map(event => event.data as { type: string } & Record<string, any>)
      .filter(data => data.type === type)

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/app': { 'README.md': '# app\n' } } })
    factory.claude([{ stage: 'recipe', cost: 0.02, recipe: { notes: 'A plain repository.' } }])
    factory.pi([
      { stage: 'recipe', recipe: { notes: 'A plain repository.' } },
      {
        stage: 'implement',
        say: ['[step] Read the README'],
        tools: [
          { name: 'edit', args: { path: 'README.md', edits: [{ oldText: '# app', newText: '# app\n\nMore.' }] }, result: 'Successfully replaced 1 block(s).' },
        ],
        write: { 'README.md': '# app\n\nMore.\n' },
      },
      { stage: 'verify', prose: 1 },
    ])
  })

  after(() => factory.stop())

  it('is not set at first, and takes an address and a name together', async () => {
    assert.equal((await get('/api/connections?fresh=1')).body.local, null)
    const half = await post('/api/connections/local', { url: 'http://127.0.0.1:9' })
    assert.deepEqual([half.status, half.body.error.en], [400, 'Enter both the address and the model name.'])
    const other = await post('/api/connections/local', { url: 'ftp://127.0.0.1', model: 'own-35b' })
    assert.deepEqual([other.status, other.body.error.en], [400, 'The address starts with http:// or https://.'])
    const spaced = await post('/api/connections/local', { url: 'http://127.0.0.1:9', model: 'own 35b' })
    assert.deepEqual([spaced.status, spaced.body.error.en], [400, 'A model name cannot have spaces.'])
  })

  it('is saved without the end of the address that every call adds, and says when its API does not answer', async () => {
    const saved = await post('/api/connections/local', { url: ' http://127.0.0.1:9/v1/ ', model: ' own-35b ' })
    assert.equal(saved.status, 200)
    assert.deepEqual(saved.body.local, { url: 'http://127.0.0.1:9', model: 'own-35b', harness: 'pi', error: { ja: '応答がありません', en: 'No answer' } })
    const secrets = JSON.parse(readFileSync(join(factory.data, 'secrets.json'), 'utf8'))
    assert.deepEqual([secrets.localUrl, secrets.localModel], ['http://127.0.0.1:9', 'own-35b'])
  })

  describe('a task that names it', () => {
    let id: string

    before(async () => {
      id = (await factory.until((await factory.request('app', 'Say more in the README.', { model: 'own-35b', effort: 'high' })).id, 'review')).id
    })

    it('is run by pi, told where the model is, and Claude Code is not called for it', () => {
      assert.deepEqual(asked('claude', id), [])
      const calls = asked('pi', id)
      assert.ok(calls.length >= 3)
      for (const call of calls) {
        const provider = (call.models as { providers: { actor: { baseUrl: string; api: string; models: { id: string }[] } } }).providers.actor
        assert.deepEqual([provider.baseUrl, provider.api, provider.models[0].id], ['http://127.0.0.1:9', 'anthropic-messages', 'own-35b'])
        assert.deepEqual([call.model, call.thinking], ['own-35b', 'high'])
        // The effort is to reach the model by its name, the highest levels too, not as a budget of tokens.
        const model = provider.models[0] as { compat?: unknown; thinkingLevelMap?: unknown }
        assert.deepEqual([model.compat, model.thinkingLevelMap], [{ forceAdaptiveThinking: true }, { xhigh: 'xhigh', max: 'max' }])
        assert.equal(envOf(call).PI_OFFLINE, '1')
      }
    })

    it('says in the record that pi is the one that works out the recipe', () => {
      const notes = factory.notes(id)
      assert.ok(notes.includes('info prepare: pi is working out what has to run beside it'), notes.join('\n'))
      assert.ok(!notes.some(note => note.includes('Claude Code is working out')))
    })

    it('keeps the stages in one conversation of pi, and the writing of the recipe out of it', () => {
      const calls = asked('pi', id)
      assert.deepEqual(
        calls.map(call => [call.kind, call.session]),
        [
          ['recipe', null],
          ['plan', `actor-${id}`],
          ['implement', `actor-${id}`],
          ['verify', `actor-${id}`],
          // The stand-in answered `verify` in plain words once, and was asked for the form again.
          ['verify', `actor-${id}`],
        ],
      )
      assert.match(calls[4].prompt as string, /^Your last message was not the report form\./)
      assert.match(calls[1].prompt as string, /<form>\n\{.*\}\n<\/form>$/s)
    })

    it("shows pi's work in the record the way Claude Code's is shown", () => {
      const said = events(id, 'assistant').flatMap(data => data.message.content as Record<string, any>[])
      const edit = said.find(block => block.type === 'tool_use' && block.name === 'Edit')
      assert.deepEqual(edit?.input, { file_path: 'README.md', old_string: '# app', new_string: '# app\n\nMore.' })
      assert.ok(said.some(block => block.type === 'text' && block.text === '[step] Read the README'))
      // The form is no text of the record: it became the report.
      assert.ok(!said.some(block => block.type === 'text' && String(block.text).includes('```json')))
      const results = events(id, 'user').flatMap(data => data.message.content as Record<string, any>[])
      assert.ok(results.some(block => block.type === 'tool_result' && block.content === 'Successfully replaced 1 block(s).'))
    })

    it('gives pi, in its own folder of the environment, a time limit for the commands the model gave none, and tells every call so', async () => {
      const extension = join(factory.standins.dir, 'homes', `actor-${id}-app`, '.actor-pi', 'agent', 'extensions', 'actor-limits.js')
      const handlers: Record<string, (event: { toolName: string; input: Record<string, unknown> }) => void> = {}
      const loaded = (await import(extension)) as { default: (pi: { on: (name: string, handler: (typeof handlers)[string]) => void }) => void }
      loaded.default({ on: (name, handler) => void (handlers[name] = handler) })
      /** What a call's arguments are once pi has let the extension see them. */
      const seen = (toolName: string, input: Record<string, unknown>) => (handlers.tool_call({ toolName, input }), input)
      assert.deepEqual(seen('bash', { command: 'npm test' }), { command: 'npm test', timeout: 600 })
      assert.deepEqual(seen('bash', { command: 'npm run build', timeout: 1800 }), { command: 'npm run build', timeout: 1800 })
      assert.deepEqual(seen('read', { path: 'README.md' }), { path: 'README.md' })
      const calls = asked('pi', id)
      for (const call of calls)
        assert.match(
          call.system as string,
          /(^|\n\n)A command you give no time limit is ended after 10 minutes\. Give one that needs longer a time limit of its own\.$/,
        )
      // The writing of the recipe is told nothing of an environment that is not there yet, and this all the same.
      assert.deepEqual(
        [calls[0].kind, calls[0].system],
        ['recipe', 'A command you give no time limit is ended after 10 minutes. Give one that needs longer a time limit of its own.'],
      )
      assert.match(calls[1].system as string, /^About this environment \(from actor\)\n/)
    })

    it('comes to the review with its report, its change, and no cost', async () => {
      const task = (await get(`/api/tasks/${id}`)).body
      assert.deepEqual([task.status, task.cost_usd], ['review', 0])
      assert.equal(readFileSync(join(factory.data, 'work', id, 'app', 'README.md'), 'utf8'), '# app\n\nMore.\n')
    })
  })

  it("has its result also where pi's last events did not arrive whole, and shows nothing of the megabytes that did", async () => {
    // pi writes the whole conversation in one line at the end, pictures included, and leaves before it is through.
    factory.pi([{ stage: 'verify', cut: true, answer: { checks: [{ command: 'npm test', result: 'passed', detail: 'All pass.' }] } }])
    const task = await factory.until((await factory.request('app', 'Say still more in the README.', { model: 'own-35b' })).id, 'review')
    const notes = factory.notes(task.id)
    assert.ok(!notes.some(note => note.includes('ended without a result')))
    const cut = notes.filter(note => note.includes('"type":"agent_end"'))
    assert.equal(cut.length, 1)
    assert.match(cut[0], / … \(30000 characters, cut off\)$/)
    assert.ok(cut[0].length < 500)
    factory.pi([])
  })

  it('leaves a task on another model to Claude Code and the Claude account', async () => {
    const task = await factory.until((await factory.request('app', 'Say still more in the README.')).id, 'review')
    assert.deepEqual(asked('pi', task.id), [])
    for (const call of asked('claude', task.id)) {
      assert.ok(envOf(call).CLAUDE_CODE_OAUTH_TOKEN)
      assert.equal(call.args[call.args.indexOf('--model') + 1], MODEL)
    }
  })

  describe('with Claude Code chosen as its agent', () => {
    let id: string

    before(async () => {
      const wrong = await post('/api/connections/local', { harness: 'aider' })
      assert.deepEqual([wrong.status, wrong.body.error.en], [400, 'The harness is pi, Claude Code or Codex.'])
      // Codex asks a model only through the Responses API, which the local model's Messages API is not.
      const codex = await post('/api/connections/local', { harness: 'codex' })
      assert.deepEqual([codex.status, codex.body.error.en.startsWith('Codex asks a model only through the Responses API')], [400, true])
      assert.equal((await post('/api/connections/local', { harness: 'claude-code' })).body.local.harness, 'claude-code')
      id = (await factory.until((await factory.request('app', 'Say it in other words.', { model: 'own-35b', effort: 'high' })).id, 'review')).id
    })

    it("is run by Claude Code, pointed at the model's address under the model's name, and pi is not called for it", () => {
      assert.deepEqual(asked('pi', id), [])
      const calls = asked('claude', id)
      assert.ok(calls.length >= 3)
      for (const call of calls) {
        assert.deepEqual([call.args[call.args.indexOf('--model') + 1], call.effort], ['own-35b', 'high'])
        const env = envOf(call)
        assert.deepEqual([env.ANTHROPIC_BASE_URL, env.ANTHROPIC_AUTH_TOKEN, env.ANTHROPIC_API_KEY], ['http://127.0.0.1:9', 'local', ''])
        // Its side calls and its subagents are on the same model, and nothing else goes to Anthropic.
        for (const name of [
          'ANTHROPIC_DEFAULT_OPUS_MODEL',
          'ANTHROPIC_DEFAULT_SONNET_MODEL',
          'ANTHROPIC_DEFAULT_HAIKU_MODEL',
          'CLAUDE_CODE_WEB_SEARCH_MODEL',
          'CLAUDE_CODE_SUBAGENT_MODEL',
        ])
          assert.equal(env[name], 'own-35b', name)
        assert.deepEqual([env.CLAUDE_CODE_SUBAGENT_MODEL_FORCE, env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC], ['1', '1'])
      }
    })

    it('has no part of the Claude account: its token is not in the environment Claude Code and its commands run in', () => {
      for (const call of asked('claude', id)) assert.equal(envOf(call).CLAUDE_CODE_OAUTH_TOKEN, undefined)
    })

    it('keeps the stages in one conversation of Claude Code, and costs nothing, whatever Claude Code reckons the tokens at', async () => {
      const [plan, ...later] = asked('claude', id)
      assert.equal(plan.resumed, null)
      for (const call of later) assert.equal(call.resumed, plan.session)
      const results = events(id, 'result')
      assert.ok(results.length >= 3)
      for (const result of results) assert.equal(result.total_cost_usd, 0)
      const task = (await get(`/api/tasks/${id}`)).body
      assert.deepEqual([task.status, task.cost_usd], ['review', 0])
    })

    it('goes back to pi when pi is chosen again, and the choice is not kept as an entry of its own', async () => {
      assert.equal((await post('/api/connections/local', { harness: 'pi' })).body.local.harness, 'pi')
      assert.equal(JSON.parse(readFileSync(join(factory.data, 'secrets.json'), 'utf8')).localHarness, undefined)
    })
  })

  it('is taken away when both are emptied, and the choice of its agent with it', async () => {
    await post('/api/connections/local', { harness: 'claude-code' })
    assert.equal((await post('/api/connections/local', { url: '', model: '' })).body.local, null)
    assert.equal(JSON.parse(readFileSync(join(factory.data, 'secrets.json'), 'utf8')).localHarness, undefined)
  })
})
