import '../support/data.ts'
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import { addEvent, createTask, getTask, saveScore, updateTask } from '../../src/control/db.ts'
import { comparison, originalOf } from '../../src/control/comparison.ts'
import { resetFactory, saveFactoryText } from '../../src/control/definition.ts'
import { emit, set } from '../../src/control/events.ts'
import type { Localized } from '../../src/core/i18n.ts'
import type { Filled } from '../../src/core/report.ts'
import type { Task } from '../../src/core/task.ts'

const MINUTE = 60_000
const DAY = 86_400_000

// Each test begins in a stretch of time of its own, so that what it writes is in the order it writes it.
let start = Date.parse('2026-01-01T00:00:00.000Z')
beforeEach(() => {
  start += 60 * DAY
  mock.timers.enable({ apis: ['Date'], now: start })
})
afterEach(() => {
  mock.timers.reset()
  resetFactory()
})

/** Sets the clock to a minute of the test's stretch of time: what is written next is written then. */
const at = (minute: number) => mock.timers.setTime(start + minute * MINUTE)

const TITLES: Record<string, Localized> = {
  plan: { ja: '計画', en: 'Plan' },
  implement: { ja: '実装', en: 'Implement' },
  verify: { ja: '検証', en: 'Verify' },
}

// A task's record and row are written the way the server writes them (`events.ts`), so the journal has its lines too.

/** A request, or a repeat of one under the model or effort chosen for it. */
function asked(id: string, minute: number, more: { repeats?: string; model?: string; effort?: string } = {}): void {
  at(minute)
  createTask({
    id,
    title: 'Add a dark mode',
    prompt: 'Add a dark mode to the settings page.',
    repo: 'app',
    hold: null,
    model: more.model ?? null,
    effort: more.effort ?? null,
    repeats: more.repeats ?? null,
    start_sha: more.repeats ? 'c0ffee0' : null,
  })
}

/** The repository cloned for the task: from here on it has a commit to be repeated from. */
function cloned(id: string, minute: number): void {
  at(minute)
  set(id, { status: 'preparing', stage: 'prepare', base_sha: 'c0ffee0', branch: `actor/${id}` })
}

/**
 * A stage's run from `from` to `to`: actor's note, Claude Code's call with one answer of `model`, which reports `turns`
 * turns and 1,350 tokens and what the session has cost so far, and the stage's report.
 */
function ran(id: string, stage: string, from: number, to: number, run: { spent: number; turns: number; model?: string; sections?: Filled[] }): void {
  at(from)
  set(id, { status: 'running', stage })
  emit(id, stage, { type: 'actor', level: 'stage', text: TITLES[stage] })
  emit(id, stage, { type: 'system', subtype: 'init', session_id: `session-${id}`, model: run.model ?? 'claude-opus' })
  emit(id, stage, {
    type: 'assistant',
    message: { id: `${id}-${stage}-${from}`, model: run.model ?? 'claude-opus', content: [{ type: 'text', text: 'Working on it.' }] },
    parent_tool_use_id: null,
    timestamp: new Date(start + from * MINUTE).toISOString(),
  })
  at(to)
  emit(id, stage, {
    type: 'result',
    is_error: false,
    total_cost_usd: run.spent,
    num_turns: run.turns,
    session_id: `session-${id}`,
    usage: { input_tokens: 100, cache_read_input_tokens: 1000, cache_creation_input_tokens: 200, output_tokens: 50 },
  })
  set(id, { cost_usd: run.spent })
  emit(id, stage, { type: 'actor', level: 'report', text: TITLES[stage], sections: run.sections ?? [] })
}

/** Every stage done: the task waits for the operator's review. */
function arrived(id: string, minute: number): void {
  at(minute)
  set(id, { status: 'review', stage: null })
  emit(id, null, { type: 'actor', level: 'info', text: { ja: '確認待ちです', en: 'Waiting for review' } })
}

/** A checks section of a report, with how each check went. */
const checks = (...results: ('passed' | 'failed' | 'skipped')[]): Filled => ({
  title: { ja: '検査', en: 'Checks' },
  type: 'checks',
  value: results.map((result, index) => ({ command: `npm run check-${index}`, result, detail: '' })),
})

const task = (id: string): Task => getTask(id)!

describe('comparison', () => {
  it('puts the task first and its repeats after it, the oldest first, and answers for the original when asked of a repeat', () => {
    asked('dark', 0)
    cloned('dark', 1)
    ran('dark', 'plan', 2, 12, { spent: 1, turns: 3 })
    arrived('dark', 12)
    asked('dark-sonnet', 20, { repeats: 'dark', model: 'claude-sonnet' })
    asked('dark-low', 30, { repeats: 'dark', effort: 'low' })
    const asOriginal = comparison(task('dark'))
    assert.equal(asOriginal.original, 'dark')
    assert.equal(asOriginal.repeatable, true)
    assert.deepEqual(
      asOriginal.runs.map(run => [run.id, run.repeat, run.status, run.created_at]),
      [
        ['dark', false, 'review', new Date(start).toISOString()],
        ['dark-sonnet', true, 'queued', new Date(start + 20 * MINUTE).toISOString()],
        ['dark-low', true, 'queued', new Date(start + 30 * MINUTE).toISOString()],
      ],
    )
    assert.deepEqual(comparison(task('dark-low')), asOriginal)
  })

  it('cannot be repeated before the original has a commit to start from', () => {
    asked('not-cloned', 0)
    assert.equal(comparison(task('not-cloned')).repeatable, false)
  })

  it('stands for itself when the task it repeats is no longer kept', () => {
    asked('orphan', 0, { repeats: 'removed-long-ago' })
    assert.equal(originalOf(task('orphan')).id, 'orphan')
    const alone = comparison(task('orphan'))
    assert.equal(alone.original, 'orphan')
    assert.deepEqual(
      alone.runs.map(run => [run.id, run.repeat]),
      [['orphan', true]],
    )
  })

  it('takes the model and effort chosen for a run, else what its stages ran with by the journal, each in turn where they differ, else the model of its last answer', () => {
    saveFactoryText(
      [
        'repositories:',
        '  app:',
        '    github: owner/app',
        'agent:',
        '  model: claude-opus',
        'stages:',
        '  - id: plan',
        '    title: { ja: 計画, en: Plan }',
        '    instructions: Plan it.',
        '  - id: verify',
        '    title: { ja: 検証, en: Verify }',
        '    model: claude-sonnet',
        '    effort: high',
        '    instructions: Check it.',
      ].join('\n'),
    )
    asked('chosen', 0, { model: 'claude-haiku', effort: 'low' })
    ran('chosen', 'plan', 1, 10, { spent: 0.5, turns: 2, model: 'claude-haiku' })
    asked('by-journal', 0)
    ran('by-journal', 'plan', 1, 10, { spent: 1, turns: 2 })
    ran('by-journal', 'verify', 10, 20, { spent: 2, turns: 2, model: 'claude-sonnet' })
    // A record from before the journal said what each stage ran with: only the stream names a model.
    asked('by-record', 0)
    at(1)
    addEvent('by-record', 'plan', { type: 'actor', level: 'stage', text: TITLES.plan })
    addEvent('by-record', 'plan', {
      type: 'assistant',
      message: { id: 'r1', model: 'claude-opus-4', content: [{ type: 'text', text: 'Planning.' }] },
      parent_tool_use_id: null,
    })
    assert.deepEqual(
      ['chosen', 'by-journal', 'by-record'].map(id => {
        const [run] = comparison(task(id)).runs
        return [run.model, run.effort]
      }),
      [
        ['claude-haiku', 'low'],
        // The plan ran on the definition's model and Claude Code's own effort, the verification on its own.
        ['claude-opus · claude-sonnet', '— · high'],
        ['claude-opus-4', null],
      ],
    )
  })

  it('reads whether a run came before the operator with every stage done from its pull request, or from the journal', () => {
    asked('done', 0)
    updateTask('done', { status: 'done', pr_url: 'https://github.com/owner/app/pull/7', pr_state: 'merged' })
    // Repeats end discarded whatever they were worth: the journal says whether they got to the review first.
    asked('reviewed-then-dropped', 0, { repeats: 'done' })
    ran('reviewed-then-dropped', 'plan', 1, 10, { spent: 1, turns: 2 })
    arrived('reviewed-then-dropped', 10)
    at(20)
    set('reviewed-then-dropped', { status: 'discarded', stage: null })
    asked('held-then-dropped', 1, { repeats: 'done' })
    ran('held-then-dropped', 'plan', 2, 10, { spent: 1, turns: 2 })
    at(10)
    set('held-then-dropped', { status: 'review', stage: 'plan' })
    at(20)
    set('held-then-dropped', { status: 'discarded', stage: null })
    asked('failed-then-dropped', 2, { repeats: 'done' })
    at(3)
    emit('failed-then-dropped', 'prepare', { type: 'actor', level: 'error', text: 'devcontainer up exited with 1' })
    set('failed-then-dropped', { status: 'failed' })
    at(20)
    set('failed-then-dropped', { status: 'discarded', stage: null })
    const { runs } = comparison(task('done'))
    assert.deepEqual(
      runs.map(run => [run.id, run.reviewed]),
      [
        ['done', true],
        ['reviewed-then-dropped', true],
        ['held-then-dropped', false],
        ['failed-then-dropped', false],
      ],
    )
    assert.deepEqual([runs[0].pr_url, runs[0].pr_state], ['https://github.com/owner/app/pull/7', 'merged'])
  })

  it("adds up its runs' time at work, turns and every token sent and written, and takes its cost from the task", () => {
    asked('sums', 0)
    cloned('sums', 1)
    ran('sums', 'plan', 2, 12, { spent: 0.75, turns: 3 })
    ran('sums', 'implement', 12, 42, { spent: 2.5, turns: 9 })
    const [run] = comparison(task('sums')).runs
    assert.deepEqual([run.seconds, run.turns, run.tokens, run.cost], [40 * 60, 12, 2 * 1350, 2.5])
  })

  it('counts the checks of the last report that listed any, and none of the environment', () => {
    asked('checked', 0)
    at(1)
    emit('checked', 'prepare', { type: 'actor', level: 'report', text: { ja: '環境', en: 'Environment' }, sections: [checks('passed', 'passed')] })
    ran('checked', 'verify', 2, 10, { spent: 1, turns: 2, sections: [checks('passed', 'failed', 'skipped', 'passed')] })
    arrived('checked', 10)
    at(20)
    set('checked', { status: 'queued' })
    emit('checked', null, { type: 'actor', level: 'feedback', text: 'The second check fails.' })
    ran('checked', 'verify', 30, 40, { spent: 2, turns: 2, sections: [checks('passed', 'passed', 'skipped')] })
    // A report with nothing under its checks says nothing of how they went.
    ran('checked', 'implement', 40, 50, { spent: 3, turns: 2, sections: [checks()] })
    asked('unchecked', 0)
    ran('unchecked', 'plan', 1, 10, { spent: 1, turns: 2 })
    assert.deepEqual(comparison(task('checked')).runs[0].checks, { passed: 2, failed: 0, skipped: 1 })
    assert.equal(comparison(task('unchecked')).runs[0].checks, null)
  })

  it("gives the scorers' labels with their titles, and a scorer's own ID where it is no longer there", () => {
    asked('scored', 0)
    asked('scored-again', 1, { repeats: 'scored' })
    at(10)
    saveScore('scored', 'request', 'pass', { ja: '依頼どおりです。', en: 'It does what was asked.' })
    at(11)
    saveScore('scored', 'retired', 'fail', { ja: '古い採点です。', en: 'An old scorer.' })
    at(12)
    saveScore('scored-again', 'request', 'unclear', { ja: '記録が足りません。', en: 'The record is thin.' })
    const [original, repeat] = comparison(task('scored')).runs
    assert.deepEqual(original.scores, [
      { scorer: 'retired', title: 'retired', label: 'fail', reason: { ja: '古い採点です。', en: 'An old scorer.' } },
      { scorer: 'request', title: { ja: '依頼どおり', en: 'As requested' }, label: 'pass', reason: { ja: '依頼どおりです。', en: 'It does what was asked.' } },
    ])
    assert.deepEqual(repeat.scores, [
      { scorer: 'request', title: { ja: '依頼どおり', en: 'As requested' }, label: 'unclear', reason: { ja: '記録が足りません。', en: 'The record is thin.' } },
    ])
  })
})
