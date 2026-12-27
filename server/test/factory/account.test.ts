import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * A place that refuses calls for the account they are made with: a key that is wrong or past its date, no credit
 * left, a limit reached. Every call there ends the same way until the operator has put it right, so the tasks
 * that ask there are not failed one after the other: they wait, one is let through from time to time to see
 * whether calls are answered again, and all go on when one is, or when the operator saves the connection again.
 */
describe('a place that refuses calls for its account', () => {
  let factory: Factory
  let first: Task
  let second: Task

  const REFUSAL = 'Invalid API key · Please run /login'
  const WAITING = `info implement: Waiting: calls to the Claude account are refused (${REFUSAL}). Put it right under Connections in the settings and the task goes on. Whether it is right again is found out by letting one task through from time to time.`
  const stages = (id: string) => factory.stages(id).map(call => call.kind)
  const journal = async (task?: string) =>
    (
      (await factory.api(`/api/journal${task ? `?task=${task}` : ''}`)).body.entries as { kind: string; level: string; text: { en: string }; data: any }[]
    ).reverse()
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } },
      // One task is let through to try six seconds after the refusal, where a minute is the usual. The try after
      // that comes twice as long after the first: late enough, on a slow machine too, for what these tests look at
      // once the first try has ended to be looked at before the second begins.
      env: { ACTOR_HOLD_TRIAL_SECONDS: '6' },
    })
    factory.claude([{ stage: 'implement', error: REFUSAL, cost: 0.3, times: 1 }])
    first = await factory.until(
      (await factory.request('app', 'Add an exclamation mark.')).id,
      task => task.status === 'queued' && stages(task.id).includes('implement'),
    )
    // From here on every call is refused, as it is with a key that is wrong.
    factory.claude([{ error: REFUSAL }])
    second = await factory.request('app', 'Add a question mark.')
  })

  after(() => factory.stop())

  it('does not fail the task that met the refusal: it waits in the line, and says in its record what the place said', async () => {
    first = await factory.until(first.id, task => factory.notes(task.id).includes(WAITING))
    assert.deepEqual([first.status, first.error, first.stage], ['queued', null, 'implement'])
    assert.ok(factory.notes(first.id).includes(`info implement: ${REFUSAL}`))
    assert.deepEqual(
      (await journal(first.id)).filter(entry => entry.kind === 'status').map(entry => entry.data.to),
      ['preparing', 'running', 'queued'],
    )
  })

  it('keeps what the refused call cost', () => {
    // The recipe and the plan at a cent each, and the call that was refused.
    assert.equal(Math.round(first.cost_usd * 100), 32)
  })

  it('says in the journal that the place is held, once', async () => {
    const held = (await journal()).filter(entry => entry.kind === 'hold')
    assert.deepEqual(
      held.map(entry => [entry.level, entry.text.en, entry.data.place]),
      [['error', `Calls to the Claude account are refused, so the tasks that ask there wait (${REFUSAL})`, 'claude']],
    )
  })

  it('starts no other task that would ask there, and tells each why it waits', async () => {
    second = await factory.until(second.id, task => factory.notes(task.id).some(note => note.includes('Waiting: calls to the Claude account are refused')))
    assert.deepEqual([second.status, second.node], ['queued', null])
    assert.deepEqual(stages(second.id), [])
  })

  it('lets one task through after a while to see whether calls are answered, and goes on waiting when they are not', async () => {
    await sleep(6100)
    // Anything that has the line looked at again will do; the server looks by itself every half minute.
    const third = await factory.request('app', 'Add a full stop.')
    first = await factory.until(first.id, task => task.status === 'queued' && stages(task.id).filter(stage => stage === 'implement').length === 2)
    // It went on from the stage it was refused in, in the same session, and was told how that stage had ended.
    assert.deepEqual(stages(first.id), ['plan', 'implement', 'implement'])
    const [, before, again] = factory.stages(first.id)
    assert.equal(again.resumed, before.session)
    assert.match(again.prompt as string, /## Note from actor\n\nThis stage was started before and ended early: Invalid API key · Please run \/login\n/)
    assert.deepEqual([stages(second.id), stages(third.id)], [[], []])
    assert.equal((await journal()).filter(entry => entry.kind === 'hold').length, 1)
    for (const task of [first, second, third]) assert.equal((await factory.task(task.id)).status, 'queued')
    await factory.act(third, 'discard')
  })

  it('goes on with all of them once the operator has saved the connection again', async () => {
    factory.claude([])
    assert.equal((await factory.api('/api/connections/claude', { method: 'POST', body: { token: 'sk-ant-oat01-put-right' } })).status, 200)
    first = await factory.until(first.id, 'review')
    second = await factory.until(second.id, 'review')
    assert.deepEqual(stages(first.id), ['plan', 'implement', 'implement', 'implement', 'verify'])
    assert.deepEqual(stages(second.id), ['plan', 'implement', 'verify'])
    const held = (await journal()).filter(entry => entry.kind === 'hold')
    assert.deepEqual(
      held.map(entry => [entry.level, entry.text.en]),
      [
        ['error', `Calls to the Claude account are refused, so the tasks that ask there wait (${REFUSAL})`],
        ['info', 'Calls to the Claude account are answered again. The tasks that waited go on'],
      ],
    )
  })

  it('never counted a task as failed for it', async () => {
    for (const task of [first, second])
      assert.deepEqual(
        (await journal(task.id)).filter(entry => entry.kind === 'status' && entry.data.to === 'failed'),
        [],
      )
  })

  describe('and takes calls again by itself', () => {
    let task: Task

    before(async () => {
      // Out of credit for one call, as far as the task can tell; the account is topped up without a word to actor.
      factory.claude([{ stage: 'implement', error: 'Credit balance is too low', times: 1 }])
      task = await factory.until(
        (await factory.request('app', 'Add a comma.')).id,
        again => again.status === 'queued' && stages(again.id).includes('implement'),
      )
    })

    it('ends the hold at the first answer the task that tries gets, and that task goes on to its review', async () => {
      await sleep(6100)
      const other = await factory.request('app', 'Add a colon.')
      task = await factory.until(task.id, 'review')
      assert.deepEqual(stages(task.id), ['plan', 'implement', 'implement', 'verify'])
      assert.equal((await factory.until(other.id, 'review')).error, null)
      assert.deepEqual(
        (await journal())
          .filter(entry => entry.kind === 'hold')
          .slice(-2)
          .map(entry => entry.text.en),
        [
          'Calls to the Claude account are refused, so the tasks that ask there wait (Credit balance is too low)',
          'Calls to the Claude account are answered again. The tasks that waited go on',
        ],
      )
    })
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})

/**
 * The same on pi, which ends a call that failed with a message of the model's that says so: that message is no
 * answer of the place's, and the task that tries must not end the hold with it.
 */
describe('a place that refuses the task that tries, on pi', () => {
  let factory: Factory

  const KEY = 'sk-or-v1-standin'
  const REFUSAL = '402: {"message":"This request requires more credits, or fewer max_tokens.","code":402}'
  const MODEL = 'openrouter/acme/coder-1'
  const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
  const journal = async () => ((await factory.api('/api/journal')).body.entries as { kind: string; level: string; text: { en: string } }[]).reverse()
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  /** How often pi was asked for a stage of a task. */
  const asked = (id: string) =>
    factory.calls('pi').filter(call => call.cwd.includes(`/work/${id}/`) && call.kind !== 'catalog' && call.kind !== 'recipe').length

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'README.md': '# app\n' } },
      // As above: the second try comes twelve seconds after the first, after everything this test looks at.
      env: { CLAUDE_CODE_OAUTH_TOKEN: '', ACTOR_HOLD_TRIAL_SECONDS: '6' },
    })
    factory.openrouter({
      key: KEY,
      models: { 'acme/coder-1': { name: 'Acme: Coder 1', efforts: ['high', 'medium', 'low'], providers: { swift: { name: 'Swift' } } } },
    } as never)
    assert.equal((await post('/api/connections/openrouter', { key: KEY })).status, 200)
    assert.equal((await post('/api/connections/openrouter', { models: 'acme/coder-1', harness: 'pi' })).status, 200)
    // The recipe is written, and every call after it is refused.
    factory.pi([{ stage: 'recipe', cost: 0.01, recipe: { notes: 'A plain repository.' } }, { error: REFUSAL }], [])
  })

  after(() => factory.stop())

  it('goes on waiting, and starts no other task, when the task let through is refused again', async () => {
    const waits = (task: Task) => factory.notes(task.id).some(note => note.includes('Waiting: calls to OpenRouter are refused'))
    const first = await factory.until((await factory.request('app', 'Say it in bold.', { model: MODEL })).id, task => task.status === 'queued' && waits(task))
    const second = await factory.until((await factory.request('app', 'Say it in italics.', { model: MODEL })).id, waits)
    const before = asked(first.id)
    await sleep(6100)
    // Anything that has the line looked at again will do.
    const third = await factory.request('app', 'Say it underlined.', { model: MODEL })
    await factory.eventually(() => asked(first.id) > before, 'the first task to be let through to try')
    await factory.until(first.id, task => task.status === 'queued' && asked(task.id) > before)
    // Long enough for a task that was wrongly let go on to have been started.
    await sleep(1500)
    assert.deepEqual(
      (await journal()).filter(entry => entry.kind === 'hold').map(entry => [entry.level, entry.text.en.split(' (')[0]]),
      [['error', 'Calls to OpenRouter are refused, so the tasks that ask there wait']],
    )
    assert.deepEqual([asked(second.id), asked(third.id)], [0, 0])
    for (const task of [first, second, third]) assert.equal((await factory.task(task.id)).status, 'queued')
  })
})
