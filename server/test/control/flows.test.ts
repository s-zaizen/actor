import '../support/data.ts'
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import { createTask, listLogs, updateTask } from '../../src/control/db.ts'
import { loadFactory } from '../../src/control/definition.ts'
import { emit, set } from '../../src/control/events.ts'
import { analyticsOver, estimate, factoryAnalytics, isArrival, reviewedRepeats } from '../../src/control/flows.ts'
import type { TaskFlow } from '../../src/control/flows.ts'
import type { Localized } from '../../src/core/i18n.ts'
import type { TaskPatch } from '../../src/core/task.ts'

const MINUTE = 60_000
const DAY = 86_400_000
const WEEK = 7 * DAY

/** What `factoryAnalytics` answers, as far as these tests read it. */
interface Analytics {
  funnel: { requested: number; reviewed: number; published: number; merged: number }
  standing: { working: number; review: number; open: number; failed: number; discarded: number; closed: number }
  quality: { firstPass: number; published: number; sendBacks: number; sentBack: number }
  time: { worked: number; waited: number; toReview: number; toPull: number; waitPerTask: number }
  cost: { total: number; perPull: number | null; perMerged: number | null; rework: number; lost: number }
  causes: { cause: string; count: number }[]
  versions: {
    stage: string
    repo: string
    version: { instructions: string; model: string | null; effort: string | null }
    runs: number
    seconds: number
    cost: number
  }[]
  tasks: TaskFlow[]
}

// The figures read every task there is, over a span that ends now. So each test begins in a stretch of time of its
// own, two months after the one before: the other tests' tasks are out of its span, and an answer kept from an
// earlier test is too old to be given again.
let start = Date.parse('2026-01-01T00:00:00.000Z')
beforeEach(() => {
  start += 60 * DAY
  mock.timers.enable({ apis: ['Date'], now: start })
})
afterEach(() => mock.timers.reset())

/** Sets the clock to a minute of the test's stretch of time: what is written next is written then. */
const at = (minute: number) => mock.timers.setTime(start + minute * MINUTE)

const TITLES: Record<string, Localized> = {
  plan: { ja: '計画', en: 'Plan' },
  implement: { ja: '実装', en: 'Implement' },
  verify: { ja: '検証', en: 'Verify' },
}

// A task's record and row are written the way the server writes them (`events.ts`), so the journal has its lines too.

function asked(id: string, minute: number, more: { repeats?: string; model?: string } = {}): void {
  at(minute)
  createTask({
    id,
    title: `Request ${id}`,
    prompt: 'Change it.',
    repo: 'app',
    hold: null,
    model: more.model ?? null,
    effort: null,
    repeats: more.repeats ?? null,
    start_sha: more.repeats ? 'c0ffee0' : null,
  })
}

/** The environment made ready: actor's notes and report under `prepare`, which is no stage of the line. */
function prepared(id: string, from: number, to: number, trouble?: Localized): void {
  at(from)
  set(id, { status: 'preparing', stage: 'prepare' })
  emit(id, 'prepare', { type: 'actor', level: 'info', text: { ja: 'owner/app を取得しています', en: 'Fetching owner/app' } })
  if (trouble) emit(id, 'prepare', { type: 'actor', level: 'error', text: trouble })
  at(to)
  emit(id, 'prepare', { type: 'actor', level: 'report', text: { ja: '環境', en: 'Environment' }, sections: [] })
}

function began(id: string, stage: string, minute: number): void {
  at(minute)
  set(id, { status: 'running', stage })
  emit(id, stage, { type: 'actor', level: 'stage', text: TITLES[stage] })
  emit(id, stage, { type: 'system', subtype: 'init', session_id: `session-${id}`, model: 'claude-opus' })
}

/** Claude Code answers in the middle of a stage. */
function answered(id: string, stage: string, minute: number): void {
  at(minute)
  emit(id, stage, {
    type: 'assistant',
    message: { id: `answer-${minute}`, model: 'claude-opus', content: [{ type: 'text', text: 'Reading the code.' }] },
    parent_tool_use_id: null,
    timestamp: new Date(start + minute * MINUTE).toISOString(),
  })
}

/** The stage's call ends, saying what the task's Claude Code session has cost so far, and the stage reports. */
function ended(id: string, stage: string, minute: number, spent: number): void {
  at(minute)
  emit(id, stage, { type: 'result', is_error: false, total_cost_usd: spent, num_turns: 6, session_id: `session-${id}` })
  set(id, { cost_usd: spent })
  emit(id, stage, { type: 'actor', level: 'report', text: TITLES[stage], sections: [] })
}

function ran(id: string, stage: string, from: number, to: number, spent: number): void {
  began(id, stage, from)
  ended(id, stage, to, spent)
}

/** Every stage done: the task waits for the operator's review. */
function arrived(id: string, minute: number): void {
  at(minute)
  set(id, { status: 'review', stage: null })
  emit(id, null, { type: 'actor', level: 'info', text: { ja: '確認待ちです', en: 'Waiting for review' } })
}

/** The operator wrote what to change and sent the task back from the review (`rework` in `scheduler.ts`). */
function sentBack(id: string, minute: number, words: string): void {
  at(minute)
  set(id, { status: 'queued', error: null })
  emit(id, null, { type: 'actor', level: 'feedback', text: words })
}

/** The operator said something while a stage was at work: it waits for the next stage. */
function told(id: string, stage: string, minute: number, words: string): void {
  at(minute)
  emit(id, stage, { type: 'actor', level: 'feedback', text: words, queued: true })
}

/** The operator approved: the branch is pushed, and a minute later the pull request is open. */
function published(id: string, minute: number): void {
  at(minute)
  set(id, { status: 'publishing', stage: 'publish' })
  emit(id, 'publish', { type: 'actor', level: 'info', text: { ja: 'push しています', en: `Pushing actor/${id}` } })
  at(minute + 1)
  set(id, { status: 'done', stage: null, pr_url: `https://github.com/owner/app/pull/${id}`, pr_state: 'open' })
  emit(id, 'publish', { type: 'actor', level: 'report', text: 'PR', sections: [] })
}

/** What GitHub said became of the pull request (`upkeep.ts`). */
function pull(id: string, minute: number, state: 'merged' | 'closed'): void {
  at(minute)
  updateTask(id, { pr_state: state })
  emit(id, 'publish', { type: 'actor', level: 'info', text: { ja: `PR: ${state}`, en: `The pull request was ${state}` } })
}

function failed(id: string, stage: string | null, minute: number, why: Localized): void {
  at(minute)
  emit(id, stage, { type: 'actor', level: 'error', text: why })
  set(id, { status: 'failed', error: typeof why === 'string' ? why : why.en })
}

/** The factory's figures over the week up to `minute`, as the journal page asks for them. */
function week(minute: number): Analytics {
  at(minute)
  return factoryAnalytics(WEEK, []) as Analytics
}

/** One task as the week's figures up to `minute` have it. */
function flowOf(id: string, minute: number): TaskFlow {
  const flow = week(minute).tasks.find(entry => entry.id === id)
  assert.ok(flow, `${id} is among the week's tasks`)
  return flow
}

/** Day 8 of a test's stretch of time, in minutes, and the next day, when a week's figures are read. */
const D = 8 * 24 * 60
const NOW = D + 24 * 60

/**
 * A week of the factory, read at `NOW`: seven requests asked on day 8 (one merged, one sent back once and now open,
 * one waiting for review, one that failed, one discarded while it ran, one whose pull request was closed, one still at
 * work) and two that the figures leave out: a repeat, and a request from day 0, before the week. Gives each one's ID.
 */
function aWeek(name: string): (story: string) => string {
  const id = (story: string) => `${name}-${story}`

  asked(id('before'), 0)
  ran(id('before'), 'plan', 10, 20, 7)
  arrived(id('before'), 20)
  published(id('before'), 30)

  asked(id('merged'), D)
  ran(id('merged'), 'plan', D + 10, D + 20, 1)
  ran(id('merged'), 'implement', D + 20, D + 50, 3)
  ran(id('merged'), 'verify', D + 50, D + 60, 4)
  arrived(id('merged'), D + 60)
  published(id('merged'), D + 90)
  pull(id('merged'), D + 200, 'merged')

  asked(id('sent-back'), D + 100)
  ran(id('sent-back'), 'plan', D + 110, D + 120, 1)
  ran(id('sent-back'), 'implement', D + 120, D + 150, 2.5)
  ran(id('sent-back'), 'verify', D + 150, D + 160, 3)
  arrived(id('sent-back'), D + 160)
  sentBack(id('sent-back'), D + 200, 'Keep the old setting as the default.')
  ran(id('sent-back'), 'implement', D + 210, D + 230, 4.5)
  ran(id('sent-back'), 'verify', D + 230, D + 240, 5)
  arrived(id('sent-back'), D + 240)
  published(id('sent-back'), D + 300)

  asked(id('in-review'), D + 400)
  prepared(id('in-review'), D + 401, D + 409, 'devcontainer up failed: the image could not be pulled')
  ran(id('in-review'), 'plan', D + 410, D + 420, 0.5)
  ran(id('in-review'), 'implement', D + 420, D + 440, 1.5)
  ran(id('in-review'), 'verify', D + 440, D + 450, 2)
  arrived(id('in-review'), D + 450)

  asked(id('failed'), D + 500)
  ran(id('failed'), 'plan', D + 510, D + 520, 1)
  began(id('failed'), 'implement', D + 520)
  failed(id('failed'), 'implement', D + 540, {
    ja: 'Claude Code が結果を出さずに終わりました（exit 137、SIGKILL で止められた）。',
    en: 'Claude Code ended without a result (exit 137, ended by SIGKILL; 20 min after it started).',
  })

  // Discarding a task at work stops its run first, and the run says so.
  asked(id('discarded'), D + 600)
  ran(id('discarded'), 'plan', D + 610, D + 620, 0.5)
  began(id('discarded'), 'implement', D + 620)
  failed(id('discarded'), 'implement', D + 630, { ja: '止めました。', en: 'Stopped.' })
  set(id('discarded'), { status: 'discarded', stage: null })

  asked(id('closed'), D + 700)
  ran(id('closed'), 'plan', D + 710, D + 720, 1)
  ran(id('closed'), 'implement', D + 720, D + 740, 2)
  ran(id('closed'), 'verify', D + 740, D + 750, 3)
  arrived(id('closed'), D + 750)
  published(id('closed'), D + 780)
  pull(id('closed'), D + 900, 'closed')

  asked(id('at-work'), D + 800)
  prepared(id('at-work'), D + 801, D + 809, 'The service db did not start: docker says the port is taken')
  ran(id('at-work'), 'plan', D + 810, D + 820, 0.5)
  began(id('at-work'), 'implement', D + 820)
  answered(id('at-work'), 'implement', D + 830)

  asked(id('repeat'), D + 1000, { repeats: id('merged'), model: 'claude-sonnet' })
  ran(id('repeat'), 'plan', D + 1010, D + 1020, 2)
  arrived(id('repeat'), D + 1020)
  return id
}

describe('factoryAnalytics', () => {
  it("counts each stage's run as work, and the time from the last report to the operator's answer as waiting", () => {
    asked('work', 0)
    prepared('work', 1, 9)
    ran('work', 'plan', 10, 20, 1)
    ran('work', 'implement', 20, 50, 3)
    ran('work', 'verify', 50, 60, 4)
    arrived('work', 60)
    published('work', 90)
    const flow = flowOf('work', 120)
    // The stages' 50 minutes; the 8 minutes of the environment are no stage's.
    assert.equal(flow.worked, 50 * 60)
    // From the last stage's report to the approval. A report the next stage follows at once is no wait.
    assert.equal(flow.waited, 30 * 60)
    assert.equal(flow.toReview, 60 * 60)
    // To the pull request itself, which is open a minute after the approval.
    assert.equal(flow.toPull, 91 * 60)
    assert.deepEqual([flow.reviewed, flow.published, flow.sendBacks, flow.rework, flow.cost, flow.outcome], [true, true, 0, 0, 4, 'open'])
  })

  it('counts words written while the task waited as a send-back, and words said while a stage was at work as a message', () => {
    asked('words', 0)
    ran('words', 'plan', 10, 20, 1)
    began('words', 'implement', 20)
    told('words', 'implement', 30, 'Use the new date library.')
    ended('words', 'implement', 50, 2.5)
    ran('words', 'verify', 50, 60, 3)
    arrived('words', 60)
    sentBack('words', 100, 'Also handle an empty list.')
    ran('words', 'implement', 110, 130, 4.5)
    ran('words', 'verify', 130, 140, 5)
    arrived('words', 140)
    published('words', 200)
    const flow = flowOf('words', 240)
    assert.equal(flow.sendBacks, 1)
    // Both waits, 40 and 60 minutes; the first review came an hour after the request.
    assert.equal(flow.waited, 100 * 60)
    assert.equal(flow.toReview, 60 * 60)
    assert.equal(flow.worked, 80 * 60)
  })

  it('counts what the stages after the first review cost as rework', () => {
    asked('again', 0)
    ran('again', 'plan', 10, 20, 1)
    ran('again', 'implement', 20, 50, 2.5)
    arrived('again', 50)
    sentBack('again', 60, 'The button is in the wrong place.')
    ran('again', 'implement', 70, 80, 4)
    arrived('again', 80)
    const flow = flowOf('again', 90)
    // The session had cost $2.50 at the first review and $4 at the second: $1.50 of it was doing it again.
    assert.equal(flow.rework, 1.5)
    assert.equal(flow.cost, 4)
  })

  it('counts the wait of a task still in review up to now', () => {
    asked('pending', 0)
    ran('pending', 'plan', 10, 20, 0.5)
    arrived('pending', 20)
    assert.equal(flowOf('pending', 80).waited, 60 * 60)
    assert.equal(flowOf('pending', 140).waited, 120 * 60)
    const flow = flowOf('pending', 140)
    assert.deepEqual([flow.outcome, flow.reviewed, flow.toReview, flow.published, flow.toPull], ['review', true, 20 * 60, false, null])
  })

  it('tells where a task stands by its status and what became of its pull request', () => {
    const cases: [string, TaskPatch, TaskFlow['outcome']][] = [
      ['queued', { status: 'queued' }, 'working'],
      ['preparing', { status: 'preparing' }, 'working'],
      ['running', { status: 'running' }, 'working'],
      ['publishing', { status: 'publishing' }, 'working'],
      ['review', { status: 'review' }, 'review'],
      ['failed', { status: 'failed' }, 'failed'],
      ['discarded', { status: 'discarded' }, 'discarded'],
      ['merged', { status: 'done', pr_state: 'merged' }, 'merged'],
      ['closed', { status: 'done', pr_state: 'closed' }, 'closed'],
      ['open', { status: 'done', pr_state: 'open' }, 'open'],
      // GitHub not asked yet: a pull request that is there is open.
      ['unknown', { status: 'done', pr_state: null }, 'open'],
    ]
    for (const [name, patch] of cases) {
      asked(`stands-${name}`, 0)
      set(`stands-${name}`, patch)
    }
    const { tasks } = week(10)
    for (const [name, patch, outcome] of cases) {
      const flow = tasks.find(entry => entry.id === `stands-${name}`)
      assert.equal(flow?.outcome, outcome, name)
      // A task that is done has its pull request, whatever its record says.
      assert.equal(flow?.published, patch.status === 'done', name)
    }
  })

  it('names the causes of the errors a task met, each once, by the English of a note that has it', () => {
    asked('causes', 0)
    began('causes', 'plan', 10)
    const errors: Localized[] = [
      'Not logged in · Please run /login',
      { ja: 'Claude Code が結果を出さずに終わりました（exit 137）。', en: 'Claude Code ended without a result (exit 137, ended by SIGKILL).' },
      { ja: 'メモリの上限に達しました。', en: 'A setup command ran out of memory.' },
      'devcontainer up exited with 1',
      { ja: '止めました。', en: 'Stopped.' },
      'サーバーが再起動しました。',
      { ja: 'このワークフローは決められた形式の報告を返しませんでした。', en: 'This workflow did not report in the form it was given.' },
      { ja: '終了コード 137', en: 'Claude Code ended without a result (exit 137).' },
    ]
    errors.forEach((text, index) => {
      at(11 + index)
      emit('causes', 'plan', { type: 'actor', level: 'error', text })
    })
    assert.deepEqual(flowOf('causes', 30).causes.sort(), ['environment', 'killed', 'login', 'memory', 'other', 'restart', 'stopped'])
  })

  it('leaves out the repeats and the requests asked for before the span, and lists the others newest first', () => {
    const id = aWeek('left-out')
    const { tasks } = week(NOW)
    assert.deepEqual(
      tasks.map(flow => flow.id),
      ['at-work', 'closed', 'discarded', 'failed', 'in-review', 'sent-back', 'merged'].map(id),
    )
  })

  it('counts how far the requests got, and where they stand now', () => {
    aWeek('funnel')
    const { funnel, standing } = week(NOW)
    assert.deepEqual(funnel, { requested: 7, reviewed: 4, published: 3, merged: 1 })
    assert.deepEqual(standing, { working: 1, review: 1, open: 1, failed: 1, discarded: 1, closed: 1 })
  })

  it('counts the pull requests that were never sent back, and the send-backs', () => {
    aWeek('quality')
    assert.deepEqual(week(NOW).quality, { firstPass: 2, published: 3, sendBacks: 1, sentBack: 1 })
  })

  it('adds up the time at work and waiting, and takes the middle of the times to the review, to the pull request and of the waits', () => {
    aWeek('time')
    assert.deepEqual(week(NOW).time, {
      // 50 + 80 + 40 + 30 + 20 + 40 + 20 minutes at work.
      worked: 280 * 60,
      // 30 + 100 + 30 minutes until the operator answered, and the 990 minutes the task in review has waited so far.
      waited: 1150 * 60,
      // Of 60, 60, 50 and 50 minutes, and of 91, 201 and 81: an even count gives the higher of the two in the middle.
      toReview: 60 * 60,
      toPull: 91 * 60,
      // Of the waits of the tasks that came to the review: 30, 100, 990 and 30 minutes.
      waitPerTask: 100 * 60,
    })
  })

  it('adds up the cost, the cost of rework and the cost of what came to nothing', () => {
    aWeek('cost')
    const { cost } = week(NOW)
    assert.equal(cost.total, 16)
    assert.equal(cost.rework, 2)
    // The failed, the discarded and the closed one.
    assert.equal(cost.lost, 4.5)
  })

  it("gives the published tasks' own cost per pull request, and everything spent in the span per merged one", () => {
    aWeek('per-pull')
    const { cost } = week(NOW)
    assert.equal(cost.perPull, (4 + 5 + 3) / 3)
    assert.equal(cost.perMerged, 16 / 1)
  })

  it('has no cost per pull request while there is none', () => {
    asked('no-pull', 0)
    ran('no-pull', 'plan', 10, 20, 1)
    const { cost } = week(30)
    assert.deepEqual([cost.perPull, cost.perMerged], [null, null])
  })

  it('counts the tasks each cause of failure was met in, the most common first', () => {
    aWeek('causes')
    const { causes } = week(NOW)
    assert.deepEqual(causes[0], { cause: 'environment', count: 2 })
    assert.deepEqual(
      causes.slice(1).sort((a, b) => a.cause.localeCompare(b.cause)),
      [
        { cause: 'killed', count: 1 },
        { cause: 'stopped', count: 1 },
      ],
    )
  })

  it('groups the runs of a stage by repository, instructions, model and effort, with the middle of their times and their average cost', () => {
    const run = (repo: string, instructions: string, model: string, effort: string | null, seconds: number, cost: number) => ({
      stage: 'plan',
      repo,
      title: TITLES.plan,
      version: { instructions, model, effort },
      seconds,
      cost,
    })
    at(0)
    const { versions } = factoryAnalytics(WEEK, [
      run('app', 'a1b2c3', 'opus', null, 300, 1),
      run('app', 'a1b2c3', 'opus', null, 900, 2),
      run('app', 'a1b2c3', 'opus', null, 600, 3),
      run('app', 'd4e5f6', 'opus', null, 400, 1),
      run('app', 'a1b2c3', 'opus', 'high', 200, 0.5),
      run('app', 'a1b2c3', 'sonnet', null, 100, 0.25),
      run('api', 'a1b2c3', 'opus', null, 700, 4),
    ]) as Analytics
    assert.deepEqual(
      versions.map(entry => [entry.repo, entry.version.instructions, entry.version.model, entry.version.effort, entry.runs, entry.seconds, entry.cost]),
      [
        ['app', 'a1b2c3', 'opus', null, 3, 600, 2],
        ['app', 'd4e5f6', 'opus', null, 1, 400, 1],
        ['app', 'a1b2c3', 'opus', 'high', 1, 200, 0.5],
        ['app', 'a1b2c3', 'sonnet', null, 1, 100, 0.25],
        ['api', 'a1b2c3', 'opus', null, 1, 700, 4],
      ],
    )
  })

  it('keeps an answer for half a minute', () => {
    asked('kept', 0)
    const first = week(10)
    asked('kept-too', 10)
    assert.equal(factoryAnalytics(WEEK, []), first)
    mock.timers.setTime(start + 10 * MINUTE + 29_999)
    assert.equal(factoryAnalytics(WEEK, []), first)
    mock.timers.setTime(start + 10 * MINUTE + 30_000)
    const fresh = factoryAnalytics(WEEK, []) as Analytics
    assert.deepEqual(fresh.tasks.map(flow => flow.id).sort(), ['kept', 'kept-too'])
  })

  it('counts the wait at a stage the task was held after, also once the operator let it go on, and what follows is no rework', () => {
    asked('held-at-plan', 0)
    ran('held-at-plan', 'plan', 10, 20, 1)
    // Held after its plan: in review, with the stage kept.
    set('held-at-plan', { status: 'review', stage: 'plan' })
    emit('held-at-plan', 'plan', { type: 'actor', level: 'info', text: { ja: '計画 の確認待ちです', en: 'Plan is waiting for review' } })
    // An hour later the operator lets it go on (`proceed` in `scheduler.ts`).
    at(80)
    set('held-at-plan', { status: 'queued', error: null })
    emit('held-at-plan', 'plan', {
      type: 'actor',
      level: 'info',
      text: { ja: '確認しました。続きを進めます', en: 'Reviewed. Going on with the rest' },
      after: 'plan',
    })
    ran('held-at-plan', 'implement', 85, 100, 3)
    const flow = flowOf('held-at-plan', 110)
    assert.deepEqual(
      { reviewed: flow.reviewed, waited: flow.waited, toReview: flow.toReview, sendBacks: flow.sendBacks, rework: flow.rework },
      { reviewed: true, waited: 3600, toReview: 1200, sendBacks: 0, rework: 0 },
    )
  })

  it('counts a task discarded at the review as reviewed, with its wait up to when it was discarded', () => {
    asked('dropped', 0)
    ran('dropped', 'plan', 10, 20, 1)
    arrived('dropped', 20)
    at(80)
    set('dropped', { status: 'discarded', stage: null })
    const flow = flowOf('dropped', 500)
    assert.deepEqual([flow.outcome, flow.reviewed, flow.waited, flow.toReview], ['discarded', true, 3600, 1200])
  })

  it('does not count a pull request that could not be opened, and counts the wait that follows it', () => {
    asked('unopened', 0)
    ran('unopened', 'plan', 10, 20, 1)
    arrived('unopened', 20)
    // Approved after half an hour; the pull request cannot be opened, and the task is back at the review (`publish` in `scheduler.ts`).
    at(50)
    set('unopened', { status: 'publishing', stage: 'publish' })
    emit('unopened', 'publish', { type: 'actor', level: 'info', text: { ja: 'push しています', en: 'Pushing actor/unopened' } })
    emit('unopened', 'publish', { type: 'actor', level: 'error', text: 'gh pr exited with 1' })
    set('unopened', { status: 'review', stage: null, error: 'gh pr exited with 1' })
    const flow = flowOf('unopened', 110)
    assert.deepEqual([flow.outcome, flow.published, flow.toPull, flow.waited], ['review', false, null, 1800 + 3600])
  })

  it("names a stage that was ended at a memory limit 'memory', whatever the end of Claude Code looked like", () => {
    const ended =
      'Claude Code ended without a result (exit 137, ended by SIGKILL; 3 min after it started).\nMemory: the containers peaked at 7.9 GiB of a 8.0 GiB limit.'
    asked('out-of-memory', 0)
    began('out-of-memory', 'plan', 10)
    failed(
      'out-of-memory',
      'plan',
      13,
      `A process was ended at the memory limit (8 GiB). Give this repository more memory in the factory's settings, then "Run again".\n${ended}`,
    )
    asked('killed', 20)
    began('killed', 'plan', 30)
    failed('killed', 'plan', 33, ended)
    assert.deepEqual([flowOf('out-of-memory', 40).causes, flowOf('killed', 41).causes], [['memory'], ['killed']])
  })
})

describe('analyticsOver', () => {
  it("reads the versions of the stages from the journal: each stage's runs in the span by the instructions, model and effort they ran with", () => {
    const factory = loadFactory()
    const model = factory.agent.model ?? null
    // Each stage's own effort, else the definition's.
    const effort = (stage: string) => factory.stages.find(entry => entry.id === stage)?.effort ?? factory.agent.effort ?? null
    asked('versions', 0)
    prepared('versions', 1, 9)
    ran('versions', 'plan', 10, 20, 1)
    ran('versions', 'implement', 20, 50, 3)
    arrived('versions', 50)
    // A repeat under another model makes versions of its own.
    asked('versions-again', 100, { repeats: 'versions', model: 'claude-sonnet' })
    ran('versions-again', 'plan', 110, 125, 0.4)
    ran('versions-again', 'implement', 125, 145, 1)
    arrived('versions-again', 145)
    at(200)
    const { versions } = analyticsOver(WEEK) as Analytics
    // The environment's report is no stage's run, and is not among them.
    assert.deepEqual(
      versions.map(entry => [entry.stage, entry.repo, entry.version.model, entry.version.effort, entry.runs, entry.seconds, entry.cost]),
      [
        ['plan', 'app', model, effort('plan'), 1, 600, 1],
        ['implement', 'app', model, effort('implement'), 1, 1800, 2],
        ['plan', 'app', 'claude-sonnet', effort('plan'), 1, 900, 0.4],
        ['implement', 'app', 'claude-sonnet', effort('implement'), 1, 1200, 0.6],
      ],
    )
    // The instructions are named by what they say: the same stage's are the same in both tasks.
    assert.equal(versions[0].version.instructions, versions[2].version.instructions)
    assert.notEqual(versions[0].version.instructions, versions[1].version.instructions)
  })
})

describe('estimate', () => {
  it("adds up the middle of each stage's runs of the last thirty days on the model and effort a task would run with, and names the stages with none", () => {
    const factory = loadFactory()
    // Older than thirty days, and so out of it.
    asked('estimate-long-ago', 0)
    ran('estimate-long-ago', 'plan', 1, 100, 50)
    at(31 * 24 * 60)
    asked('estimate-first', 31 * 24 * 60 + 1)
    ran('estimate-first', 'plan', 31 * 24 * 60 + 10, 31 * 24 * 60 + 20, 1)
    ran('estimate-first', 'implement', 31 * 24 * 60 + 20, 31 * 24 * 60 + 50, 3)
    arrived('estimate-first', 31 * 24 * 60 + 50)
    asked('estimate-second', 31 * 24 * 60 + 100)
    ran('estimate-second', 'plan', 31 * 24 * 60 + 110, 31 * 24 * 60 + 130, 1.5)
    ran('estimate-second', 'implement', 31 * 24 * 60 + 130, 31 * 24 * 60 + 150, 4)
    arrived('estimate-second', 31 * 24 * 60 + 150)
    // A model of the task's own: its runs count for that model alone.
    asked('estimate-other', 31 * 24 * 60 + 200, { model: 'claude-sonnet' })
    ran('estimate-other', 'plan', 31 * 24 * 60 + 210, 31 * 24 * 60 + 215, 0.2)
    at(31 * 24 * 60 + 300)
    // The plan took 10 and 20 minutes for $1 and $1.5, the implementation 30 and 20 for $2 and $2.5; verifying never ran.
    // The shipped line has a triage before the plan and a code review after verifying, which never ran here either.
    const never = factory.stages.filter(stage => !['plan', 'implement'].includes(stage.id)).map(stage => stage.title)
    assert.deepEqual(estimate(factory, 'app', { model: null, effort: null }), { cost: 4, seconds: 3000, runs: 4, missing: never })
    assert.deepEqual(estimate(factory, 'app', { model: 'claude-sonnet', effort: null }), {
      cost: 0.2,
      seconds: 300,
      runs: 1,
      missing: factory.stages.filter(stage => stage.id !== 'plan').map(stage => stage.title),
    })
    // An effort of the task's own replaces the stages' own, and none ran with it.
    assert.deepEqual(estimate(factory, 'app', { model: null, effort: 'max' }), {
      cost: 0,
      seconds: 0,
      runs: 0,
      missing: factory.stages.map(stage => stage.title),
    })
  })
})

describe('reviewedRepeats', () => {
  it('gives the repeats that came to the review and are there still or were discarded after it, each as it stood in review', () => {
    // The operator's own request, in review: no repeat.
    asked('original', 0)
    ran('original', 'plan', 1, 10, 1)
    arrived('original', 10)
    asked('repeat-waiting', 20, { repeats: 'original' })
    ran('repeat-waiting', 'plan', 21, 30, 1)
    arrived('repeat-waiting', 30)
    asked('repeat-dropped', 40, { repeats: 'original' })
    ran('repeat-dropped', 'plan', 41, 50, 1)
    arrived('repeat-dropped', 50)
    at(60)
    set('repeat-dropped', { status: 'discarded', stage: null })
    // Failed before the review, then discarded: no result.
    asked('repeat-failed', 70, { repeats: 'original' })
    began('repeat-failed', 'plan', 71)
    failed('repeat-failed', 'plan', 80, 'Not logged in · Please run /login')
    set('repeat-failed', { status: 'discarded', stage: null })
    // Sent back from the review, and at work again.
    asked('repeat-redone', 90, { repeats: 'original' })
    ran('repeat-redone', 'plan', 91, 100, 1)
    arrived('repeat-redone', 100)
    sentBack('repeat-redone', 110, 'Try the other approach.')
    began('repeat-redone', 'plan', 111)
    at(200)
    assert.deepEqual(
      reviewedRepeats(WEEK).map(flow => [flow.id, flow.outcome]),
      [
        ['repeat-dropped', 'review'],
        ['repeat-waiting', 'review'],
      ],
    )
  })

  it('leaves out a repeat held after a stage, which never came to the review with every stage done', () => {
    asked('held', 0)
    asked('held-again', 10, { repeats: 'held' })
    ran('held-again', 'plan', 11, 20, 1)
    at(20)
    set('held-again', { status: 'review', stage: 'plan' })
    at(30)
    set('held-again', { status: 'discarded', stage: null })
    at(40)
    assert.deepEqual(reviewedRepeats(WEEK), [])
  })

  it('leaves out the repeats asked for before the span', () => {
    asked('long-ago', 0)
    asked('long-ago-again', 10, { repeats: 'long-ago' })
    ran('long-ago-again', 'plan', 11, 20, 1)
    arrived('long-ago-again', 20)
    at(20 + 8 * 24 * 60)
    assert.deepEqual(reviewedRepeats(WEEK), [])
    assert.deepEqual(
      reviewedRepeats(2 * WEEK).map(flow => flow.id),
      ['long-ago-again'],
    )
  })
})

describe('isArrival', () => {
  /** The journal's status lines of a task, oldest first, as `set` wrote them. */
  const statusLines = (id: string) =>
    listLogs({ task: id })
      .filter(entry => entry.kind === 'status')
      .reverse()

  it('is true of the line that says a task came to the review with every stage done, and of no other', () => {
    asked('arrives', 0)
    ran('arrives', 'plan', 1, 10, 1)
    at(10)
    set('arrives', { status: 'review', stage: 'plan' })
    ran('arrives', 'implement', 20, 30, 2)
    arrived('arrives', 30)
    published('arrives', 40)
    assert.deepEqual(
      statusLines('arrives').map(entry => [(entry.data as { to: string }).to, isArrival(entry)]),
      [
        ['running', false],
        // Held after the plan: the line names the stage.
        ['review', false],
        ['running', false],
        ['review', true],
        ['publishing', false],
        ['done', false],
      ],
    )
  })

  it('is false of a line of another kind', () => {
    asked('other-line', 0)
    ran('other-line', 'plan', 1, 10, 1)
    const stage = listLogs({ task: 'other-line' }).find(entry => entry.kind === 'stage')
    assert.ok(stage)
    assert.equal(isArrival(stage), false)
  })
})
