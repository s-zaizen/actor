import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory, shippedFor } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * Whether an approved change did what it was made for: a proposal names the figure it should lower, and once
 * enough tasks have come after its approval the factory has a model judge it. Here one task is enough.
 */
describe("the effect of Self Improvement's approved changes", () => {
  let factory: Factory

  const both = (text: string) => ({ ja: text, en: text })
  const judged = () => factory.calls('claude').filter(call => call.kind === 'consult' && String(call.prompt).includes('You are judging whether a change'))
  const improvements = async () => (await factory.api('/api/improvements')).body
  const named = async (title: string) => (await improvements()).proposals.find((entry: { title: { en: string } }) => entry.title.en === title)
  const reviewed = async (request: string): Promise<Task> => factory.until((await factory.request('app', request)).id, 'review')

  const proposal = (title: string, edit: [string, string], measure: unknown) => ({
    title: both(title),
    problem: both('The stage reads more than it needs.'),
    change: both('Tells it to read less.'),
    expected: both('The stage costs less.'),
    tasks: [],
    edits: [{ old: edit[0], new: edit[1] }],
    measure,
  })

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } },
      definition: `${shippedFor({ app: 'acme/app' })}improve:\n  auto: false\n  effect: { after: 1 }\n`,
    })
    factory.claude([
      { stage: 'implement', cost: 0.5, write: { 'greet.js': 'export const greet = name => `Hello, ${name}!`\n' } },
      {
        prompt: 'to propose changes to its definition',
        answer: {
          proposals: [
            proposal('Read less in implement', ['  auto: false', '  auto: false # read less'], { metric: 'stage_cost', stage: 'implement' }),
            proposal('Fewer tasks sent back', ['model: the-usual-model', 'model: the-usual-model '], { metric: 'sent_back', stage: '' }),
            // A stage there is not, and a figure there is not: kept as proposals, without a measure.
            proposal('Measured by a stage that is not there', ['title:\n      ja: 計画', 'title:\n      ja:  計画'], { metric: 'stage_cost', stage: 'deploy' }),
          ],
          note: both('Read one task.'),
        },
      },
      {
        prompt: 'You are judging whether a change',
        cost: 0.3,
        answer: { verdict: 'unchanged', finding: both('The stage read as much as before in the one task after.') },
      },
    ])
    // A task before any approval: what the later ones are set beside.
    await reviewed('Add an exclamation mark.')
    assert.equal((await factory.api('/api/improvements/look', { method: 'POST' })).status, 200)
    await factory.eventually(async () => (await improvements()).look?.running === false, 'the look to end')
  })

  after(() => factory.stop())

  it('keeps with a proposal the figure it should lower, and the name of its stage; none where it fits no stage', async () => {
    assert.deepEqual((await named('Read less in implement')).measure, { metric: 'stage_cost', stage: 'implement', title: { ja: '実装', en: 'Implement' } })
    assert.deepEqual((await named('Fewer tasks sent back')).measure, { metric: 'sent_back' })
    assert.equal((await named('Measured by a stage that is not there')).measure, undefined)
    // Nothing is watched before it is approved.
    assert.equal((await named('Read less in implement')).watch, undefined)
  })

  it('watches an approved change: the tasks since, of those it takes, with the figure before', async () => {
    const change = await named('Read less in implement')
    assert.equal((await factory.api(`/api/improvements/${change.id}/approve`, { method: 'POST' })).status, 200)
    const { watch, effect } = await named('Read less in implement')
    assert.deepEqual([watch.have, watch.need, watch.before, watch.after, effect], [0, 1, { value: 0.5, count: 1 }, { value: null, count: 0 }, undefined])
    assert.equal(judged().length, 0)
  })

  it('judges it once enough tasks have come, with the figures of both sides and what the later tasks left behind', async () => {
    const later = await reviewed('Add a question mark.')
    const change = await factory.eventually(async () => {
      const found = await named('Read less in implement')
      return found.effect ? found : undefined
    }, 'the change to be judged')
    assert.deepEqual(
      { verdict: change.effect.verdict, finding: change.effect.finding.en, before: change.effect.before, after: change.effect.after, cost: change.effect.cost },
      {
        verdict: 'unchanged',
        finding: 'The stage read as much as before in the one task after.',
        before: { value: 0.5, count: 1 },
        after: { value: 0.5, count: 1 },
        cost: 0.3,
      },
    )
    assert.equal(change.watch, undefined)
    const [call] = judged()
    const prompt = call.prompt as string
    assert.match(prompt, /## The change \(approved [^)]+\)\n\nRead less in implement\n/)
    assert.match(prompt, /## The figure: the cost of one run of the stage, in dollars \(median\) — stage "implement"/)
    assert.match(
      prompt,
      /Before the approval \(the 14 days before it\): 0\.50 over 1 values: 0\.50\nAfter the approval: 0\.50 over 1 values from 1 tasks: 0\.50/,
    )
    assert.match(prompt, new RegExp(`### ${later.id} — Add a question mark\\.`))
    // Judged once: a second task does not ask again.
    await reviewed('Add a full stop.')
    assert.equal(judged().length, 1)
  })

  it('puts a change that did nothing to the operator, and says so in the journal', async () => {
    // Two proposals not answered yet, and this verdict.
    assert.deepEqual((await factory.api('/api/improvements/waiting')).body, { waiting: 3 })
    const { entries } = (await factory.api('/api/journal')).body
    const said = entries.filter((entry: { kind: string }) => entry.kind === 'improve').map((entry: { text: { en: string } }) => entry.text.en)
    assert.ok(said.includes('Self improvement: judged the effect of "Read less in implement": unchanged'), said.join('\n'))
  })

  it('lets the operator keep it, once; or take it out of the definition as before', async () => {
    const change = await named('Read less in implement')
    assert.equal((await factory.api(`/api/improvements/${change.id}/keep`, { method: 'POST' })).status, 200)
    assert.equal((await named('Read less in implement')).effect.kept, true)
    assert.deepEqual((await factory.api('/api/improvements/waiting')).body, { waiting: 2 })
    const again = await factory.api(`/api/improvements/${change.id}/keep`, { method: 'POST' })
    assert.deepEqual([again.status, again.body.error.en], [409, 'There is no such verdict.'])
    // Kept is not locked in: it can still be taken out.
    assert.equal((await factory.api(`/api/improvements/${change.id}/revert`, { method: 'POST' })).status, 200)
    assert.equal((await named('Read less in implement')).status, 'reverted')
  })

  it('judges nothing where the definition turns it off, and watches nothing', async () => {
    const change = await named('Fewer tasks sent back')
    const yaml = (await factory.api('/api/factory/yaml')).body.text as string
    assert.equal((await factory.api('/api/factory/yaml', { body: { text: yaml.replace('effect: { after: 1 }', 'effect: false') } })).status, 200)
    assert.equal((await factory.api(`/api/improvements/${change.id}/approve`, { method: 'POST' })).status, 200)
    await reviewed('Add a comma.')
    assert.equal((await named('Fewer tasks sent back')).watch, undefined)
    assert.equal(judged().length, 1)
  })
})
