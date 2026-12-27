import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory, MODEL, shippedFor } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * Self Improvement without being asked: the factory looks at its records once enough has come since the last
 * look, as its definition says (`improve`). Here one task sent back is enough.
 */
describe('Self Improvement by itself', () => {
  let factory: Factory
  let task: Task

  const both = (text: string) => ({ ja: text, en: text })
  const improvements = async () => (await factory.api('/api/improvements')).body

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } },
      definition: `${shippedFor({ app: 'acme/app' })}improve:\n  after: { setbacks: 1 }\n`,
    })
    factory.claude([
      { stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hello, ${name}!`\n' } },
      {
        prompt: 'to propose changes to its definition',
        cost: 0.2,
        answer: {
          proposals: [
            {
              title: both('Ask how many'),
              problem: both('The task was sent back for a second mark.'),
              change: both('The plan asks how many.'),
              expected: both('Fewer tasks sent back.'),
              tasks: [],
              edits: [{ old: `model: ${MODEL}`, new: 'model: opus' }],
            },
          ],
          note: both('Read one task.'),
        },
      },
    ])
    task = await factory.until((await factory.request('app', 'Add an exclamation mark.')).id, 'review')
  })

  after(() => factory.stop())

  it('waits while nothing has come: a task that reached its review starts no look', async () => {
    const { auto, look, proposals } = await improvements()
    assert.deepEqual(auto, {
      on: true,
      setbacks: { have: 0, need: 1 },
      finished: { have: 0, need: 10 },
      daily: 1,
      days: 14,
      spent: false,
      effect: 10,
      repositories: [],
    })
    assert.deepEqual([look, proposals], [null, []])
  })

  it('looks once a task is sent back, and keeps with the look and its proposals what had it look', async () => {
    await factory.act(task, 'message', { text: 'Two of them, please.' })
    const { look, proposals } = await factory.eventually(async () => {
      const state = await improvements()
      return state.look && !state.look.running ? state : undefined
    }, 'the look to end')
    const cause = { kind: 'setbacks', count: 1 }
    assert.deepEqual({ found: look.found, dropped: look.dropped, cost: look.cost, cause: look.cause }, { found: 1, dropped: 0, cost: 0.2, cause })
    assert.deepEqual(
      proposals.map((entry: { title: { en: string }; cause: unknown }) => [entry.title.en, entry.cause]),
      [['Ask how many', cause]],
    )
    assert.deepEqual((await factory.api('/api/improvements/waiting')).body, { waiting: 1 })
    const { entries } = (await factory.api('/api/journal')).body
    const said = (kind: string) => entries.filter((entry: { kind: string }) => entry.kind === kind).map((entry: { text: { en: string } }) => entry.text.en)
    assert.deepEqual(said('rework'), ['Add an exclamation mark.: sent back'])
    assert.deepEqual(said('improve'), ['Self improvement (by itself): made 1 proposals'])
  })

  it('counts from that look on, and makes no second one that day', async () => {
    const { auto } = await improvements()
    assert.deepEqual([auto.setbacks, auto.spent], [{ have: 0, need: 1 }, true])
    task = await factory.until(task.id, 'review')
    await factory.act(task, 'message', { text: 'Three, then.' })
    await factory.until(task.id, 'review')
    const state = await improvements()
    assert.deepEqual([state.auto.setbacks, state.auto.spent], [{ have: 1, need: 1 }, true])
    assert.equal(factory.calls('claude').filter(call => call.kind === 'consult').length, 1)
  })

  describe('its settings', () => {
    const save = async (improve: unknown) => {
      const config = (await factory.api('/api/config')).body
      return factory.api('/api/factory', {
        body: {
          repositories: config.repositories.map((repo: { name: string; github: string; base: string }) => ({
            name: repo.name,
            github: repo.github,
            base: repo.base,
          })),
          stages: config.stages,
          model: config.model,
          ...(improve === undefined ? {} : { improve }),
        },
      })
    }
    const yaml = async () => (await factory.api('/api/factory/yaml')).body.text as string
    const USUAL = { auto: true, setbacks: 3, finished: 10, daily: 1, days: 14, model: null, effect: 10 }

    it('come to the settings page in full, what the definition leaves out as usual', async () => {
      assert.deepEqual((await factory.api('/api/config')).body.improve, { ...USUAL, setbacks: 1 })
    })

    it('stay as they are when a page that does not know them saves the definition', async () => {
      assert.equal((await save(undefined)).status, 200)
      assert.deepEqual((await factory.api('/api/config')).body.improve, { ...USUAL, setbacks: 1 })
    })

    it('are saved from the settings page, the file saying only what differs from the usual', async () => {
      assert.equal((await save({ ...USUAL, auto: false, setbacks: null, finished: 5, daily: 2, model: 'claude-haiku' })).status, 200)
      assert.deepEqual((await factory.api('/api/config')).body.improve, {
        auto: false,
        setbacks: null,
        finished: 5,
        daily: 2,
        days: 14,
        model: 'claude-haiku',
        effect: 10,
      })
      assert.match(await yaml(), /^improve:\n  auto: false\n  after:\n    setbacks: false\n    finished: 5\n  daily: 2\n  model: claude-haiku\n/m)
      // Whether approved changes are judged, and after how many tasks.
      assert.equal((await save({ ...USUAL, effect: null })).status, 200)
      assert.equal((await factory.api('/api/config')).body.improve.effect, null)
      assert.match(await yaml(), /^improve:\n  effect: false\n/m)
      assert.equal((await save({ ...USUAL, effect: 25 })).status, 200)
      assert.match(await yaml(), /^improve:\n  effect:\n    after: 25\n/m)
      assert.equal((await save(USUAL)).status, 200)
      assert.doesNotMatch(await yaml(), /^improve:/m)
    })

    it('are refused where a count is none', async () => {
      const daily = await save({ ...USUAL, daily: 0 })
      assert.deepEqual([daily.status, daily.body.error.en], [400, 'Self improvement makes from 1 to 24 looks a day by itself.'])
      const count = await save({ ...USUAL, finished: 2.5 })
      assert.deepEqual([count.status, count.body.error.en], [400, 'A count that starts a look of self improvement is a whole number from 1 to 1000.'])
      const effect = await save({ ...USUAL, effect: 0 })
      assert.deepEqual(
        [effect.status, effect.body.error.en],
        [400, 'Self improvement judges the effect of a change after a whole number of tasks, from 1 to 1000.'],
      )
      const days = await save({ ...USUAL, days: 120 })
      assert.deepEqual([days.status, days.body.error.en], [400, 'Self improvement reads the records of the last 1 to 90 days.'])
    })
  })
})
