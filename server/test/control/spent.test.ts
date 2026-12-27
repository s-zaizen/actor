import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { spentOf } from '../../src/control/spent.ts'
import { inLanguage } from '../../src/core/i18n.ts'
import type { TaskEvent } from '../../src/core/task.ts'

let seq = 0
const event = (stage: string | null, data: unknown): TaskEvent => ({ seq: ++seq, task_id: 't1', at: '2026-01-01T00:00:00.000Z', stage, data })
const begins = (stage: string, title: string) => event(stage, { type: 'actor', level: 'stage', text: { ja: title, en: title } })
/** A call's result as pi gives it: what the call itself cost, with its tokens, and no session. */
const result = (stage: string, cost: number, tokens: [number, number, number] = [0, 0, 0]) =>
  event(stage, { type: 'result', total_cost_usd: cost, usage: { input_tokens: tokens[0], cache_read_input_tokens: tokens[1], output_tokens: tokens[2] } })
const answer = (stage: string, model: string) => event(stage, { type: 'assistant', message: { id: `m${seq}`, model, content: [] } })
const task = (cost: number, more: { status?: 'running' | 'preparing' | 'done'; stage?: string | null } = {}) => ({
  id: 't1',
  status: more.status ?? ('done' as const),
  stage: more.stage ?? null,
  cost_usd: cost,
})

describe('spentOf', () => {
  it('adds up each stage over its runs, says what of it was run again, and names the model of its last run', () => {
    const spent = spentOf(task(3.5), [
      begins('plan', 'Plan'),
      answer('plan', 'a-large-model'),
      result('plan', 0.5, [100, 900, 50]),
      begins('implement', 'Implement'),
      answer('implement', 'a-small-model'),
      result('implement', 1, [200, 0, 300]),
      begins('verify', 'Verify'),
      result('verify', 0.25),
      // The check failed: the change is made again and checked again.
      begins('implement', 'Implement'),
      answer('implement', 'another-model'),
      result('implement', 1.5, [10, 20, 30]),
      begins('verify', 'Verify'),
      result('verify', 0.25),
    ])
    assert.deepEqual(
      spent.stages.map(line => [line.stage, line.runs, line.cost, line.again, line.model]),
      [
        ['plan', 1, 0.5, 0, 'a-large-model'],
        ['implement', 2, 2.5, 1.5, 'another-model'],
        ['verify', 2, 0.5, 0.25, null],
      ],
    )
    assert.deepEqual(spent.stages[0].title, { ja: 'Plan', en: 'Plan' })
    const { input, cacheRead, cacheWrite, output } = spent.stages[1]
    assert.deepEqual([input, cacheRead, cacheWrite, output], [210, 20, 0, 330])
    assert.deepEqual([spent.tools, spent.other], [[], 0])
  })

  it('counts what working out the environment cost as a line of its own, before the stages', () => {
    const spent = spentOf(task(0.75), [
      event('prepare', { type: 'actor', level: 'info', text: 'Cloning' }),
      answer('prepare', 'a-small-model'),
      result('prepare', 0.25, [10, 0, 5]),
      begins('plan', 'Plan'),
      result('plan', 0.5),
    ])
    assert.deepEqual(
      spent.stages.map(line => [line.stage, inLanguage(line.title, 'en'), line.cost, line.model]),
      [
        ['prepare', 'Environment', 0.25, 'a-small-model'],
        ['plan', 'Plan', 0.5, null],
      ],
    )
  })

  it('takes a session that reports what it has cost so far for the difference, as the runs of a stage are', () => {
    const spent = spentOf(task(0.75), [
      event('prepare', { type: 'result', session_id: 'recipe', total_cost_usd: 0.25 }),
      begins('plan', 'Plan'),
      event('plan', { type: 'result', session_id: 's1', total_cost_usd: 0.25 }),
      begins('implement', 'Implement'),
      event('implement', { type: 'result', session_id: 's1', total_cost_usd: 0.5 }),
    ])
    assert.deepEqual(
      spent.stages.map(line => [line.stage, line.cost]),
      [
        ['prepare', 0.25],
        ['plan', 0.25],
        ['implement', 0.25],
      ],
    )
  })

  it("lists what the task's tools paid by tool and by what each asked, as its node wrote it down", () => {
    const paid = (lines: unknown[]) =>
      event('implement', { type: 'actor', level: 'info', text: { ja: '道具が支払った費用', en: 'What the tools paid' }, paid: lines })
    const spent = spentOf(task(1.75), [
      begins('implement', 'Implement'),
      result('implement', 1),
      paid([
        { tool: 'higgsfield', asked: 'a/model/text-to-image', count: 1, sum: 0.25, unknown: 0 },
        { tool: 'higgsfield', asked: 'a/model/edit', count: 2, sum: 0.25, unknown: 1, why: 'the estimate answered 500' },
      ]),
      begins('verify', 'Verify'),
      paid([
        { tool: 'higgsfield', asked: 'a/model/edit', count: 1, sum: 0.25, unknown: 0 },
        { tool: 'another', count: 1, sum: 0, unknown: 1 },
      ]),
    ])
    assert.deepEqual(spent.tools, [
      { tool: 'higgsfield', title: 'Higgsfield', asked: 'a/model/text-to-image', count: 1, cost: 0.25, unknown: 0 },
      { tool: 'higgsfield', title: 'Higgsfield', asked: 'a/model/edit', count: 3, cost: 0.5, unknown: 1, why: 'the estimate answered 500' },
      // A tool actor does not know keeps the name it gave itself.
      { tool: 'another', title: null, asked: null, count: 1, cost: 0, unknown: 1 },
    ])
    assert.equal(spent.other, 0)
  })

  it('reads a note of payments from before they were written down by tool out of its words', () => {
    const noted = (en: string) => event('implement', { type: 'actor', level: 'info', text: { ja: '…', en } })
    const spent = spentOf(task(0.5), [
      noted('What the tools paid: 4 payments, $0.2500 (1 of unknown amount: the estimate answered 500: {"code":500}). Counted into the task\'s cost.'),
      noted("What the tools paid: 1 payment, $0.2500. Counted into the task's cost."),
      // A note that only looks like one is none.
      noted('What the tools paid is a question for later.'),
    ])
    assert.deepEqual(spent.tools, [
      { tool: 'higgsfield', title: 'Higgsfield', asked: null, count: 5, cost: 0.5, unknown: 1, why: 'the estimate answered 500: {"code":500}' },
    ])
  })

  it('puts what no result has told yet to the stage the task is at work in, and what is left of a task at rest aside', () => {
    const record = [begins('plan', 'Plan'), result('plan', 0.5), begins('implement', 'Implement')]
    const going = spentOf(task(1.25, { status: 'running', stage: 'implement' }), record)
    assert.deepEqual(
      going.stages.map(line => [line.stage, line.cost]),
      [
        ['plan', 0.5],
        ['implement', 0.75],
      ],
    )
    assert.equal(going.other, 0)
    const ended = spentOf(task(1.25), record)
    assert.deepEqual([ended.stages[1].cost, ended.other], [0, 0.75])
    // A difference of less than half a cent is the rounding of small figures, and no line.
    assert.equal(spentOf(task(0.504), [begins('plan', 'Plan'), result('plan', 0.5)]).other, 0)
  })
})
