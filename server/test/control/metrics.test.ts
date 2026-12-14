import '../support/data.ts'
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import { addEvent, createTask, updateTask } from '../../src/control/db.ts'
import { llmMetrics, median, runsOf } from '../../src/control/metrics.ts'
import type { StageFigures } from '../../src/control/metrics.ts'
import type { Localized } from '../../src/core/i18n.ts'

const HOUR = 3_600_000
const DAY = 86_400_000

/** What `llmMetrics` answers, as far as these tests read it. */
interface Metrics {
  totals: Record<string, number>
  series: { at: string; cost: number; tokens: number; runs: number }[]
  stages: StageFigures[]
  tools: { name: string; calls: number; errors: number; results: number; chars: number; seconds: number; median: number; longest: number }[]
  models: string[]
  byModel: { model: string; input: number; cacheRead: number; cacheWrite: number; output: number; cost: number; runs: number }[]
  tasks: {
    id: string
    title: string
    repo: string
    at: string
    runs: number
    cost: number
    tokens: number
    cacheRead: number
    output: number
    turns: number
    toolCalls: number
    seconds: number
    failed: boolean
  }[]
}

// `llmMetrics` reads every task there is, over a span that ends now. So each test begins in a stretch of time of its
// own, two months after the one before: the other tests' runs are out of its span, and an answer kept from an earlier
// test is too old to be given again.
let start = Date.parse('2026-01-01T00:00:00.000Z')
beforeEach(() => {
  start += 60 * DAY
  mock.timers.enable({ apis: ['Date'], now: start })
})
afterEach(() => mock.timers.reset())

/** Sets the clock `seconds` into the test's stretch of time, and gives that moment as Claude Code's stream writes it. */
function at(seconds: number): string {
  mock.timers.setTime(start + seconds * 1000)
  return new Date(start + seconds * 1000).toISOString()
}

const TITLES: Record<string, Localized> = {
  plan: { ja: '計画', en: 'Plan' },
  implement: { ja: '実装', en: 'Implement' },
}

function asked(id: string, more: { repo?: string; repeats?: string } = {}): void {
  createTask({
    id,
    title: `Request ${id}`,
    prompt: 'Change it.',
    repo: more.repo ?? 'app',
    hold: null,
    model: null,
    effort: null,
    repeats: more.repeats ?? null,
    start_sha: more.repeats ? 'c0ffee0' : null,
  })
}

/** A stage begins: the task is at work on it, actor's note says so, and Claude Code's call starts. */
function began(id: string, stage: string, second: number): void {
  at(second)
  updateTask(id, { status: 'running', stage })
  addEvent(id, stage, { type: 'actor', level: 'stage', text: TITLES[stage] })
  addEvent(id, stage, { type: 'system', subtype: 'init', session_id: `session-${id}`, model: 'claude-opus' })
}

type Sent = { input?: number; cacheRead?: number; cacheWrite?: number; output?: number }

/**
 * One part of an answer of the model, and what the answer was sent and wrote. The stream writes an answer once for
 * each of its parts, under the answer's ID. `parent` is the call that started the subagent that gave it.
 */
function said(id: string, stage: string, second: number, answer: string, part: object, sent: Sent = {}, more: { parent?: string; model?: string } = {}): void {
  const timestamp = at(second)
  addEvent(id, stage, {
    type: 'assistant',
    message: {
      id: answer,
      model: more.model ?? 'claude-opus',
      content: [part],
      usage: {
        input_tokens: sent.input ?? 0,
        cache_read_input_tokens: sent.cacheRead ?? 0,
        cache_creation_input_tokens: sent.cacheWrite ?? 0,
        output_tokens: sent.output ?? 0,
      },
    },
    parent_tool_use_id: more.parent ?? null,
    timestamp,
  })
}

const text = (words: string) => ({ type: 'text', text: words })
const call = (id: string, name: string, input: object = {}) => ({ type: 'tool_use', id, name, input })

/** A tool's result coming back to the model. */
function returned(id: string, stage: string, second: number, callId: string, content: unknown, error = false): void {
  const timestamp = at(second)
  addEvent(id, stage, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: callId, content, is_error: error }] }, timestamp })
}

/** Claude Code's call ends, with what the session has cost and used so far, and the stage reports. */
function ended(id: string, stage: string, second: number, result: { total_cost_usd: number } & Record<string, unknown>): void {
  at(second)
  addEvent(id, stage, { type: 'result', is_error: false, num_turns: 1, session_id: `session-${id}`, ...result })
  updateTask(id, { cost_usd: result.total_cost_usd })
  addEvent(id, stage, { type: 'actor', level: 'report', text: TITLES[stage], sections: [] })
}

/** What Claude Code reports one model used in the session so far. */
const used = (input: number, cacheRead: number, cacheWrite: number, output: number, costUSD: number) => ({
  inputTokens: input,
  cacheReadInputTokens: cacheRead,
  cacheCreationInputTokens: cacheWrite,
  outputTokens: output,
  costUSD,
})

describe('runsOf', () => {
  it("times a run from its first line to its last, and takes its cost and turns from Claude Code's call", () => {
    asked('timed')
    began('timed', 'plan', 0)
    said('timed', 'plan', 30, 'a1', text('Looking at the code.'))
    ended('timed', 'plan', 90, { total_cost_usd: 0.4, num_turns: 5 })
    const [run] = runsOf('timed')
    assert.deepEqual(
      [run.task, run.stage, run.title, run.at, run.seconds, run.cost, run.turns, run.failed],
      ['timed', 'plan', TITLES.plan, start, 90, 0.4, 5, false],
    )
  })

  it('gives every run of a stage, a stage that ran again after the review among them', () => {
    asked('twice')
    began('twice', 'plan', 0)
    ended('twice', 'plan', 60, { total_cost_usd: 1, num_turns: 3 })
    began('twice', 'implement', 60)
    ended('twice', 'implement', 300, { total_cost_usd: 3, num_turns: 8 })
    at(400)
    addEvent('twice', null, { type: 'actor', level: 'feedback', text: 'Also update the docs.' })
    began('twice', 'implement', 500)
    ended('twice', 'implement', 700, { total_cost_usd: 4, num_turns: 4 })
    assert.deepEqual(
      runsOf('twice').map(run => [run.stage, run.seconds, run.cost, run.turns]),
      [
        ['plan', 60, 1, 3],
        ['implement', 240, 2, 8],
        ['implement', 200, 1, 4],
      ],
    )
  })

  it("counts each answer of the model once, though the stream writes it once for each of its parts, and names the run by its first answer's model", () => {
    asked('answers')
    began('answers', 'plan', 0)
    said('answers', 'plan', 1, 'a1', text('Reading the settings.'))
    said('answers', 'plan', 1, 'a1', call('c1', 'Task', { description: 'Find the settings' }))
    said('answers', 'plan', 2, 's1', text('Searching.'), {}, { parent: 'c1', model: 'claude-haiku' })
    returned('answers', 'plan', 3, 'c1', 'In src/settings.ts')
    said('answers', 'plan', 4, 'a2', text('Found them.'))
    ended('answers', 'plan', 5, { total_cost_usd: 0.1 })
    const [run] = runsOf('answers')
    assert.equal(run.answers, 3)
    assert.equal(run.model, 'claude-opus')
  })

  it("takes the tokens from what Claude Code reported for each model, its subagents' models with them", () => {
    asked('by-model')
    began('by-model', 'plan', 0)
    ended('by-model', 'plan', 60, {
      total_cost_usd: 0.32,
      // The stage's own figures, which leave the subagents' model out.
      usage: { input_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300, output_tokens: 50 },
      modelUsage: {
        'claude-opus': used(100, 2000, 300, 50, 0.3),
        'claude-haiku': used(40, 500, 0, 10, 0.02),
        'claude-sonnet': used(0, 0, 0, 0, 0),
      },
    })
    const [run] = runsOf('by-model')
    assert.deepEqual([run.input, run.cacheRead, run.cacheWrite, run.output], [140, 2500, 300, 60])
    // A model that used nothing is left out.
    assert.deepEqual(run.models, {
      'claude-opus': { input: 100, cacheRead: 2000, cacheWrite: 300, output: 50, cost: 0.3 },
      'claude-haiku': { input: 40, cacheRead: 500, cacheWrite: 0, output: 10, cost: 0.02 },
    })
  })

  it("takes the tokens from the call's own figures in a record from before Claude Code reported them by model", () => {
    asked('before-models')
    began('before-models', 'plan', 0)
    ended('before-models', 'plan', 60, {
      total_cost_usd: 0.3,
      usage: { input_tokens: 100, cache_read_input_tokens: 2000, cache_creation_input_tokens: 300, output_tokens: 50 },
    })
    const [run] = runsOf('before-models')
    assert.deepEqual([run.input, run.cacheRead, run.cacheWrite, run.output, run.models], [100, 2000, 300, 50, {}])
  })

  it("counts each tool's calls and failures, how long each took, and the characters of text its results gave the model to read", () => {
    asked('tools')
    began('tools', 'implement', 0)
    said('tools', 'implement', 10, 'a1', call('c1', 'Read', { file_path: 'src/a.ts' }))
    returned('tools', 'implement', 12, 'c1', 'abcd')
    said('tools', 'implement', 20, 'a2', call('c2', 'Bash', { command: 'npm test' }))
    // A picture in a result counts as no text.
    returned(
      'tools',
      'implement',
      50,
      'c2',
      [text('2 failing'), { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } }],
      true,
    )
    said('tools', 'implement', 60, 'a3', call('c3', 'Bash', { command: 'npm test' }))
    returned('tools', 'implement', 61, 'c3', 'ok')
    // The run ended before this one came back.
    said('tools', 'implement', 70, 'a4', call('c4', 'Grep', { pattern: 'TODO' }))
    ended('tools', 'implement', 80, { total_cost_usd: 0.1 })
    assert.deepEqual(runsOf('tools')[0].tools, {
      Read: { calls: 1, errors: 0, seconds: [2], chars: 4 },
      Bash: { calls: 2, errors: 1, seconds: [30, 1], chars: 11 },
      Grep: { calls: 1, errors: 0, seconds: [], chars: 0 },
    })
  })

  it("times a tool call by the stream's own times, not by when its lines reached the server", () => {
    asked('late')
    began('late', 'implement', 0)
    // Both lines reached the server together, long after Claude Code wrote them.
    at(100)
    addEvent('late', 'implement', {
      type: 'assistant',
      message: { id: 'a1', model: 'claude-opus', content: [call('c1', 'Bash')], usage: { input_tokens: 10 } },
      parent_tool_use_id: null,
      timestamp: new Date(start + 10_000).toISOString(),
    })
    addEvent('late', 'implement', {
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'ok', is_error: false }] },
      timestamp: new Date(start + 25_000).toISOString(),
    })
    assert.deepEqual(runsOf('late')[0].tools.Bash.seconds, [15])
  })

  it("follows the context of the stage's own thread from its first answer to its last, and counts what was sent to subagents apart", () => {
    asked('context')
    began('context', 'implement', 0)
    said('context', 'implement', 1, 'a1', text('Reading.'), { input: 10, cacheWrite: 990 })
    said('context', 'implement', 1, 'a1', call('c1', 'Task', { description: 'Find the callers' }), { input: 10, cacheWrite: 990 })
    said('context', 'implement', 2, 's1', text('Searching.'), { input: 700 }, { parent: 'c1', model: 'claude-haiku' })
    said('context', 'implement', 3, 's2', text('Found two.'), { input: 50, cacheRead: 250 }, { parent: 'c1', model: 'claude-haiku' })
    returned('context', 'implement', 4, 'c1', 'Two callers.')
    said('context', 'implement', 5, 'a2', text('Changing both.'), { input: 20, cacheRead: 1000, cacheWrite: 3980 })
    // Smaller again, as after Claude Code compacted the conversation.
    said('context', 'implement', 6, 'a3', text('Done.'), { input: 5, cacheRead: 2900, cacheWrite: 95 })
    // An answer Claude Code wrote itself, in the model's place, was sent nothing: it is no answer of the thread.
    said('context', 'implement', 7, 'a4', text('API Error: overloaded'))
    ended('context', 'implement', 8, { total_cost_usd: 0.5 })
    const [run] = runsOf('context')
    assert.deepEqual(run.context, { start: 1000, end: 3000, peak: 5000 })
    assert.deepEqual(run.sent, { own: 9000, subagents: 1000 })
  })

  it('has no context for a run whose answers said nothing of what they were sent', () => {
    asked('no-usage')
    began('no-usage', 'plan', 0)
    addEvent('no-usage', 'plan', { type: 'assistant', message: { id: 'a1', content: [text('Hello.')] }, parent_tool_use_id: null })
    ended('no-usage', 'plan', 10, { total_cost_usd: 0.1 })
    const [run] = runsOf('no-usage')
    assert.equal(run.context, null)
    assert.deepEqual(run.sent, { own: 0, subagents: 0 })
  })

  it("marks a run failed when actor noted an error in it, or when Claude Code's call ended in an error", () => {
    asked('cut-off')
    began('cut-off', 'implement', 0)
    said('cut-off', 'implement', 10, 'a1', call('c1', 'Bash', { command: 'npm run build' }))
    at(30)
    addEvent('cut-off', 'implement', {
      type: 'actor',
      level: 'error',
      text: { ja: '結果を出さずに終わりました', en: 'Claude Code ended without a result (exit 137).' },
    })
    asked('refused')
    began('refused', 'implement', 0)
    at(10)
    addEvent('refused', 'implement', {
      type: 'result',
      is_error: true,
      subtype: 'error_max_turns',
      total_cost_usd: 0.2,
      num_turns: 30,
      session_id: 'session-refused',
    })
    asked('fine')
    began('fine', 'implement', 0)
    ended('fine', 'implement', 10, { total_cost_usd: 0.2 })
    assert.deepEqual(
      ['cut-off', 'refused', 'fine'].map(id => runsOf(id)[0].failed),
      [true, true, false],
    )
  })
})

describe('median', () => {
  it('gives the middle of an odd count, and the higher of the two in the middle of an even count', () => {
    assert.equal(median([3, 1, 2]), 2)
    assert.equal(median([4, 1, 3, 2]), 3)
  })

  it('gives 0 for no numbers', () => {
    assert.equal(median([]), 0)
  })

  it('orders the numbers by value, not as text, and leaves those it was given as they were', () => {
    const values = [100, 9, 10]
    assert.equal(median(values), 10)
    assert.deepEqual(values, [100, 9, 10])
  })
})

/**
 * Two days of Claude Code's work, read at hour 48 over the last day. Task A of `app` ran its implement stage at hour
 * 25, with a subagent; task B of `web` ran its implement stage at hour 29, and Claude Code ended it in an error; task
 * C, a repeat of A, ran its implement stage at hour 30; task D ran its plan at hour 12, before the day, and was
 * discarded at hour 30. Gives each one's ID.
 */
function twoDays(name: string): (story: string) => string {
  const id = (story: string) => `${name}-${story}`
  const hour = (count: number) => count * 3600

  at(hour(11))
  asked(id('D'))
  began(id('D'), 'plan', hour(12))
  said(id('D'), 'plan', hour(12) + 10, 'd1', text('Planning.'), { input: 500 })
  ended(id('D'), 'plan', hour(12) + 60, { total_cost_usd: 2, num_turns: 1, modelUsage: { 'claude-opus': used(500, 0, 0, 50, 2) } })

  at(hour(25) - 60)
  asked(id('A'))
  began(id('A'), 'implement', hour(25))
  said(id('A'), 'implement', hour(25) + 10, 'a1', call('a-task', 'Task', { description: 'Find the settings' }), { input: 100, cacheWrite: 900 })
  said(
    id('A'),
    'implement',
    hour(25) + 15,
    's1',
    call('a-grep', 'Bash', { command: 'grep -r settings src' }),
    { input: 1000 },
    { parent: 'a-task', model: 'claude-haiku' },
  )
  returned(id('A'), 'implement', hour(25) + 35, 'a-grep', 'x'.repeat(300))
  returned(id('A'), 'implement', hour(25) + 40, 'a-task', 'In src/settings.ts.')
  said(id('A'), 'implement', hour(25) + 50, 'a2', text('Changing it.'), { input: 50, cacheRead: 3500, cacheWrite: 450 })
  ended(id('A'), 'implement', hour(25) + 600, {
    total_cost_usd: 1.5,
    num_turns: 4,
    modelUsage: { 'claude-opus': used(150, 3500, 1350, 300, 1.4), 'claude-haiku': used(1000, 0, 0, 100, 0.1) },
  })

  at(hour(29) - 60)
  asked(id('B'), { repo: 'web' })
  began(id('B'), 'implement', hour(29))
  said(id('B'), 'implement', hour(29) + 10, 'b1', call('b-read', 'Read', { file_path: 'src/missing.ts' }), { input: 2000 }, { model: 'claude-sonnet' })
  returned(id('B'), 'implement', hour(29) + 15, 'b-read', 'no such file', true)
  said(id('B'), 'implement', hour(29) + 20, 'b2', call('b-test', 'Bash', { command: 'npm test' }), { input: 2500 }, { model: 'claude-sonnet' })
  returned(id('B'), 'implement', hour(29) + 80, 'b-test', 'ok')
  at(hour(29) + 1200)
  addEvent(id('B'), 'implement', {
    type: 'result',
    is_error: true,
    subtype: 'error_max_turns',
    total_cost_usd: 0.5,
    num_turns: 2,
    session_id: `session-${id('B')}`,
    modelUsage: { 'claude-sonnet': used(4500, 0, 0, 200, 0.5) },
  })
  updateTask(id('B'), { status: 'failed', cost_usd: 0.5 })

  at(hour(30) - 60)
  asked(id('C'), { repeats: id('A') })
  began(id('C'), 'implement', hour(30))
  said(id('C'), 'implement', hour(30) + 10, 'c1', text('It is done already.'), { cacheRead: 3000 })
  ended(id('C'), 'implement', hour(30) + 300, { total_cost_usd: 1, num_turns: 2, modelUsage: { 'claude-opus': used(10, 3000, 0, 90, 1) } })

  at(hour(30) + 600)
  updateTask(id('D'), { status: 'discarded' })
  return id
}

/** The figures over the last day, at hour 48 of the test's stretch of time, in slots of an hour as the journal page asks. */
function lastDay(): Metrics {
  at(48 * 3600)
  return llmMetrics(DAY, HOUR) as Metrics
}

describe('llmMetrics', () => {
  it("adds up the runs that began in the span, the repeats' among them, and leaves out a run that began before it", () => {
    twoDays('totals')
    assert.deepEqual(lastDay().totals, {
      // A's $1.50, B's $0.50 and C's $1; D's plan began before the day.
      cost: 3,
      // By model, as Claude Code reported them: A's 1,150 (its subagent's 1,000 among them), B's 4,500 and C's 10.
      input: 5660,
      cacheRead: 6500,
      cacheWrite: 1350,
      output: 690,
      turns: 8,
      // A's three answers, its subagent's one among them, B's two and C's one.
      answers: 6,
      // Two each of A and B; B's Read failed.
      toolCalls: 4,
      toolErrors: 1,
      runs: 3,
      failedRuns: 1,
      tasks: 3,
      // 600, 1,200 and 300 seconds.
      seconds: 2100,
    })
  })

  it('puts each run in the slot of time it began in, from the slot the span begins in to the one of now', () => {
    twoDays('series')
    const { series } = lastDay()
    assert.equal(series.length, 25)
    assert.equal(series[0].at, new Date(start + 24 * HOUR).toISOString())
    assert.equal(series[24].at, new Date(start + 48 * HOUR).toISOString())
    assert.deepEqual(
      series.filter(slot => slot.runs > 0),
      [
        { at: new Date(start + 25 * HOUR).toISOString(), cost: 1.5, tokens: 6400, runs: 1 },
        { at: new Date(start + 29 * HOUR).toISOString(), cost: 0.5, tokens: 4700, runs: 1 },
        { at: new Date(start + 30 * HOUR).toISOString(), cost: 1, tokens: 3100, runs: 1 },
      ],
    )
  })

  it("gives each repository's stage its runs, cost and tokens, the middle of its turns and times, its longest run and its failures", () => {
    twoDays('stages')
    const figures = lastDay().stages.map(stage => ({
      id: stage.id,
      title: stage.title,
      repo: stage.repo,
      runs: stage.runs,
      cost: stage.cost,
      tokens: stage.tokens,
      output: stage.output,
      turns: stage.turns,
      seconds: stage.seconds,
      longest: stage.longest,
      failed: stage.failed,
    }))
    assert.deepEqual(figures, [
      // A's run and its repeat's: turns of 4 and 2 and times of 600 and 300 seconds, the higher of each in the middle.
      { id: 'implement', title: TITLES.implement, repo: 'app', runs: 2, cost: 2.5, tokens: 9500, output: 490, turns: 4, seconds: 600, longest: 600, failed: 0 },
      {
        id: 'implement',
        title: TITLES.implement,
        repo: 'web',
        runs: 1,
        cost: 0.5,
        tokens: 4700,
        output: 200,
        turns: 2,
        seconds: 1200,
        longest: 1200,
        failed: 1,
      },
    ])
  })

  it("gives each stage how its context grew, the subagents' share of what was sent, its cost by model and the text its tools gave back", () => {
    twoDays('detail')
    const [app, web] = lastDay().stages
    // A's context grew from 1,000 tokens to 4,000 and its repeat's stayed at 3,000.
    assert.deepEqual(app.context, { start: 3000, end: 4000, peak: 4000 })
    assert.equal(app.subagents, 1000 / 9000)
    assert.deepEqual(app.models, { 'claude-opus': 2.4, 'claude-haiku': 0.1 })
    assert.deepEqual(app.results, { Task: 19, Bash: 300 })
    assert.deepEqual(web.context, { start: 2000, end: 2500, peak: 2500 })
    assert.equal(web.subagents, 0)
    assert.deepEqual(web.results, { Read: 12, Bash: 2 })
  })

  it('gives each tool its calls, failures, results, characters and times, the most called first', () => {
    twoDays('tools')
    assert.deepEqual(lastDay().tools, [
      { name: 'Bash', calls: 2, errors: 0, results: 2, chars: 302, seconds: 80, median: 60, longest: 60 },
      { name: 'Read', calls: 1, errors: 1, results: 1, chars: 12, seconds: 5, median: 5, longest: 5 },
      { name: 'Task', calls: 1, errors: 0, results: 1, chars: 19, seconds: 30, median: 30, longest: 30 },
    ])
  })

  it('names the models the runs began on, and adds up the tokens and cost by model, the most expensive first', () => {
    twoDays('models')
    const { models, byModel } = lastDay()
    assert.deepEqual(models.sort(), ['claude-opus', 'claude-sonnet'])
    assert.deepEqual(byModel, [
      { model: 'claude-opus', input: 160, cacheRead: 6500, cacheWrite: 1350, output: 390, cost: 2.4, runs: 2 },
      { model: 'claude-sonnet', input: 4500, cacheRead: 0, cacheWrite: 0, output: 200, cost: 0.5, runs: 1 },
      { model: 'claude-haiku', input: 1000, cacheRead: 0, cacheWrite: 0, output: 100, cost: 0.1, runs: 1 },
    ])
  })

  it('gives each task its runs in the span, the most expensive first', () => {
    const id = twoDays('tasks')
    const runAt = (hour: number) => new Date(start + hour * HOUR).toISOString()
    assert.deepEqual(lastDay().tasks, [
      {
        id: id('A'),
        title: `Request ${id('A')}`,
        repo: 'app',
        at: runAt(25),
        runs: 1,
        cost: 1.5,
        tokens: 6400,
        cacheRead: 3500,
        output: 400,
        turns: 4,
        toolCalls: 2,
        seconds: 600,
        failed: false,
      },
      {
        id: id('C'),
        title: `Request ${id('C')}`,
        repo: 'app',
        at: runAt(30),
        runs: 1,
        cost: 1,
        tokens: 3100,
        cacheRead: 3000,
        output: 90,
        turns: 2,
        toolCalls: 0,
        seconds: 300,
        failed: false,
      },
      {
        id: id('B'),
        title: `Request ${id('B')}`,
        repo: 'web',
        at: runAt(29),
        runs: 1,
        cost: 0.5,
        tokens: 4700,
        cacheRead: 0,
        output: 200,
        turns: 2,
        toolCalls: 2,
        seconds: 1200,
        failed: true,
      },
    ])
  })

  it('keeps an answer for half a minute', () => {
    asked('kept')
    began('kept', 'plan', 0)
    ended('kept', 'plan', 60, { total_cost_usd: 1 })
    at(120)
    const first = llmMetrics(DAY, HOUR) as Metrics
    asked('kept-too')
    began('kept-too', 'plan', 120)
    ended('kept-too', 'plan', 120, { total_cost_usd: 2 })
    mock.timers.setTime(start + 120_000 + 29_999)
    assert.equal(llmMetrics(DAY, HOUR), first)
    assert.equal(first.totals.runs, 1)
    mock.timers.setTime(start + 120_000 + 30_000)
    assert.equal((llmMetrics(DAY, HOUR) as Metrics).totals.runs, 2)
  })
})
