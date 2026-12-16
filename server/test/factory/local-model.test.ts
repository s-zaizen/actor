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
    assert.deepEqual(saved.body.local, { url: 'http://127.0.0.1:9', model: 'own-35b', error: { ja: '応答がありません', en: 'No answer' } })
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

    it('comes to the review with its report, its change, and no cost', async () => {
      const task = (await get(`/api/tasks/${id}`)).body
      assert.deepEqual([task.status, task.cost_usd], ['review', 0])
      assert.equal(readFileSync(join(factory.data, 'work', id, 'app', 'README.md'), 'utf8'), '# app\n\nMore.\n')
    })
  })

  it('leaves a task on another model to Claude Code and the Claude account', async () => {
    const task = await factory.until((await factory.request('app', 'Say still more in the README.')).id, 'review')
    assert.deepEqual(asked('pi', task.id), [])
    for (const call of asked('claude', task.id)) {
      assert.ok(envOf(call).CLAUDE_CODE_OAUTH_TOKEN)
      assert.equal(call.args[call.args.indexOf('--model') + 1], MODEL)
    }
  })

  it('is taken away when both are emptied', async () => {
    assert.equal((await post('/api/connections/local', { url: '', model: '' })).body.local, null)
  })
})
