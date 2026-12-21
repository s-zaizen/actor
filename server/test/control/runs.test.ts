import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { stageRuns } from '../../src/control/runs.ts'
import type { TaskEvent } from '../../src/core/task.ts'

let seq = 0
const event = (stage: string | null, data: unknown): TaskEvent => ({ seq: ++seq, task_id: 't1', at: '2026-01-01T00:00:00.000Z', stage, data })
const begins = (stage: string) => event(stage, { type: 'actor', level: 'stage', text: { ja: stage, en: stage } })
const result = (stage: string, session: string, total: number, usage?: Record<string, { inputTokens: number; outputTokens: number; costUSD: number }>) =>
  event(stage, { type: 'result', session_id: session, total_cost_usd: total, ...(usage ? { modelUsage: usage } : {}) })

describe('stageRuns', () => {
  it("cuts the record at each stage's first note, and leaves out what happened outside a stage", () => {
    const runs = stageRuns([
      event('prepare', { type: 'actor', level: 'info', text: 'Cloning' }),
      begins('plan'),
      event('plan', { type: 'assistant' }),
      event(null, { type: 'actor', level: 'info', text: 'Waiting for review' }),
      event('plan', { type: 'assistant', note: 'after the review, not part of the run' }),
      begins('implement'),
      event('implement', { type: 'assistant' }),
    ])
    assert.deepEqual(
      runs.map(run => [run.stage, run.events.length]),
      [
        ['plan', 1],
        ['implement', 1],
      ],
    )
  })

  it('goes on through a question to the task and its answer, which may come while a later stage runs', () => {
    const runs = stageRuns([
      begins('plan'),
      result('plan', 's1', 1),
      event(null, { type: 'actor', level: 'question', text: 'Why this way?' }),
      begins('implement'),
      event('implement', { type: 'assistant' }),
      // Asked in the review, answered once the task had been sent back and was at work again.
      event(null, { type: 'actor', level: 'answer', text: 'Because of the tests.' }),
      event('implement', { type: 'assistant' }),
      result('implement', 's1', 2.5),
    ])
    assert.deepEqual(
      runs.map(run => [run.stage, run.events.length, run.cost]),
      [
        ['plan', 1, 1],
        ['implement', 3, 1.5],
      ],
    )
  })

  it('gives each run its share of what a continued session reports in all', () => {
    const runs = stageRuns([begins('plan'), result('plan', 's1', 1.5), begins('implement'), result('implement', 's1', 4), result('implement', 's1', 5)])
    assert.deepEqual(
      runs.map(run => run.cost),
      [1.5, 3.5],
    )
  })

  it('counts a session that started its count again from nothing', () => {
    const runs = stageRuns([begins('plan'), result('plan', 's1', 2), begins('verify'), result('verify', 's2', 0.5)])
    assert.deepEqual(
      runs.map(run => run.cost),
      [2, 0.5],
    )
  })

  it('adds what a result that names no session says, as the cost of one call each', () => {
    // pi's results: the second call cost more than the first, and the third less.
    const call = (stage: string, cost: number) => event(stage, { type: 'result', total_cost_usd: cost })
    const runs = stageRuns([
      begins('plan'),
      call('plan', 0.2),
      begins('implement'),
      call('implement', 0.5),
      call('implement', 0.25),
      result('implement', 's1', 1),
    ])
    assert.deepEqual(
      runs.map(run => run.cost),
      [0.2, 1.75],
    )
  })

  it('splits the tokens and cost by model the same way', () => {
    const runs = stageRuns([
      begins('plan'),
      result('plan', 's1', 1, { opus: { inputTokens: 10, outputTokens: 5, costUSD: 1 } }),
      begins('implement'),
      result('implement', 's1', 3, { opus: { inputTokens: 30, outputTokens: 9, costUSD: 2.5 }, haiku: { inputTokens: 4, outputTokens: 1, costUSD: 0.5 } }),
    ])
    assert.deepEqual(runs[0].models, { opus: { input: 10, cacheRead: 0, cacheWrite: 0, output: 5, cost: 1 } })
    assert.deepEqual(runs[1].models, {
      opus: { input: 20, cacheRead: 0, cacheWrite: 0, output: 4, cost: 1.5 },
      haiku: { input: 4, cacheRead: 0, cacheWrite: 0, output: 1, cost: 0.5 },
    })
  })
})
