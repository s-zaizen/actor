import '../support/data.ts'
import assert from 'node:assert/strict'
import { after, before, describe, it, mock } from 'node:test'
import { createTask, saveScore, updateTask } from '../../src/control/db.ts'
import { emit, set } from '../../src/control/events.ts'
import { scorerTitles, scores, startScoring } from '../../src/control/scorers.ts'
import { claudeToken } from '../../src/core/credentials.ts'

const MINUTE = 60_000
/** A day, in minutes. */
const DAY = 24 * 60

const START = Date.parse('2026-03-01T00:00:00.000Z')

/** Sets the clock to a minute after `START`: what is written next is written then. */
const at = (minute: number) => mock.timers.setTime(START + minute * MINUTE)
const iso = (minute: number) => new Date(START + minute * MINUTE).toISOString()

function asked(id: string, minute: number, repeats: string | null = null): void {
  at(minute)
  createTask({ id, title: `Request ${id}`, prompt: 'Change it.', repo: 'app', hold: null, model: null, effort: null, repeats, start_sha: repeats && 'c0ffee0' })
}

/** The task's stage ran and it came to the review: the journal has the line that says so. */
function reviewed(id: string, minute: number): void {
  at(minute)
  set(id, { status: 'running', stage: 'plan' })
  emit(id, 'plan', { type: 'actor', level: 'stage', text: { ja: '計画', en: 'Plan' } })
  emit(id, 'plan', { type: 'actor', level: 'report', text: { ja: '計画', en: 'Plan' }, sections: [] })
  set(id, { status: 'review', stage: null })
}

/** Approved: its pull request was opened, and GitHub said later what became of it. */
function published(id: string, minute: number, became?: 'merged' | 'closed'): void {
  at(minute)
  set(id, { status: 'publishing', stage: 'publish' })
  emit(id, 'publish', { type: 'actor', level: 'info', text: `Pushing actor/${id}` })
  set(id, { status: 'done', stage: null, pr_url: `https://github.com/owner/app/pull/${id}`, pr_state: 'open' })
  if (became) updateTask(id, { pr_state: became })
}

function failed(id: string, minute: number): void {
  at(minute)
  set(id, { status: 'running', stage: 'plan' })
  emit(id, 'plan', { type: 'actor', level: 'error', text: 'Not logged in · Please run /login' })
  set(id, { status: 'failed' })
}

function discarded(id: string, minute: number): void {
  at(minute)
  set(id, { status: 'discarded', stage: null })
}

const reason = (en: string) => ({ ja: `${en}（日本語）`, en })

function scored(id: string, scorer: string, label: 'pass' | 'fail' | 'unclear', minute: number): void {
  at(minute)
  saveScore(id, scorer, label, reason(`${scorer} says ${label} for ${id}.`))
}

// Scores count over every task there is, so this file has one record, written once and only read by the tests.
before(() => {
  mock.timers.enable({ apis: ['Date'], now: START })

  // From more than 14 days before day 22: no longer waits for a score.
  asked('old', 0)
  reviewed('old', 60)
  published('old', 120)

  asked('merged', 10 * DAY)
  reviewed('merged', 10 * DAY + 60)
  published('merged', 10 * DAY + 90, 'merged')
  scored('merged', 'request', 'pass', 12 * DAY)
  scored('merged', 'evidence', 'fail', 12 * DAY + 1)

  asked('open', 11 * DAY)
  reviewed('open', 11 * DAY + 60)
  published('open', 11 * DAY + 90)
  scored('open', 'request', 'unclear', 13 * DAY)
  scored('open', 'evidence', 'pass', 13 * DAY + 1)

  asked('in-review', 12 * DAY)
  reviewed('in-review', 12 * DAY + 60)
  scored('in-review', 'request', 'fail', 14 * DAY)

  // No result to score.
  asked('failed', 12 * DAY + 120)
  failed('failed', 12 * DAY + 130)

  asked('closed', 13 * DAY)
  reviewed('closed', 13 * DAY + 60)
  published('closed', 13 * DAY + 90, 'closed')

  // A repeat is scored for the comparison of its runs, and counts nowhere else.
  asked('repeat', 14 * DAY, 'merged')
  reviewed('repeat', 14 * DAY + 60)
  discarded('repeat', 14 * DAY + 90)
  scored('repeat', 'request', 'fail', 14 * DAY + 120)

  asked('repeat-failed', 14 * DAY + 100, 'merged')
  failed('repeat-failed', 14 * DAY + 110)
  discarded('repeat-failed', 14 * DAY + 115)

  // A task no longer kept.
  scored('gone', 'request', 'pass', 14 * DAY + 121)

  asked('late', 20 * DAY)
  reviewed('late', 20 * DAY + 60)
  published('late', 20 * DAY + 90, 'merged')
  scored('late', 'request', 'pass', 21 * DAY)
  scored('late', 'evidence', 'pass', 21 * DAY + 1)
})

after(() => mock.timers.reset())

describe('scorerTitles', () => {
  it('names each scorer by its ID, as its file titles it', () => {
    assert.deepEqual(scorerTitles(), {
      evidence: { ja: '確かめてある', en: 'Verified' },
      request: { ja: '依頼どおり', en: 'As requested' },
    })
  })
})

describe('scores', () => {
  it('gives each scorer of the files, in the order of their IDs, with its title and its question in both languages', () => {
    at(22 * DAY)
    const titles = scorerTitles()
    const { scorers } = scores()
    assert.deepEqual(
      scorers.map(scorer => [scorer.id, scorer.title]),
      [
        ['evidence', titles.evidence],
        ['request', titles.request],
      ],
    )
    for (const { question } of scorers) assert.ok(question.ja.trim() && question.en.trim())
  })

  it("counts each scorer's labels over the operator's requests, without the repeats' and those of tasks no longer kept", () => {
    at(22 * DAY)
    assert.deepEqual(
      scores().scorers.map(scorer => [scorer.id, scorer.pass, scorer.fail, scorer.unclear]),
      [
        ['evidence', 2, 1, 0],
        ['request', 2, 1, 1],
      ],
    )
  })

  it("lists each scorer's results that did not pass, the newest first, with the task's title and the reason", () => {
    at(22 * DAY)
    const [evidence, request] = scores().scorers
    assert.deepEqual(evidence.failed, [
      { task: 'merged', title: 'Request merged', label: 'fail', reason: reason('evidence says fail for merged.'), at: iso(12 * DAY + 1) },
    ])
    assert.deepEqual(request.failed, [
      { task: 'in-review', title: 'Request in-review', label: 'fail', reason: reason('request says fail for in-review.'), at: iso(14 * DAY) },
      { task: 'open', title: 'Request open', label: 'unclear', reason: reason('request says unclear for open.'), at: iso(13 * DAY) },
    ])
  })

  it('counts the tasks of the last 14 days with a result that some scorer has not scored, a repeat that came to the review among them', () => {
    // On day 22 the task in review and the repeat lack the evidence scorer's label, and the closed one both. The merged,
    // open and late ones have both, the failed ones have no result, and the old one is from before the 14 days.
    at(22 * DAY)
    assert.equal(scores().waiting, 3)
    // As the 14 days move on, the task in review (asked on day 12), then the closed one (day 13) drop out of them.
    at(26 * DAY + 12 * 60)
    assert.equal(scores().waiting, 2)
    at(27 * DAY + 12 * 60)
    assert.equal(scores().waiting, 1)
  })

  it('says how many tasks one scoring takes at most, and that none has run yet', () => {
    at(22 * DAY)
    const { most, run } = scores()
    assert.deepEqual([most, run], [20, null])
  })
})

describe('startScoring', () => {
  it('answers that there is no task to score when every result of the last 14 days has its scores, and starts nothing', () => {
    // The test's environment has no token: even a scoring that started could not reach a real `claude`.
    assert.equal(claudeToken(), undefined)
    // A week after day 22, only the late task's result is of the last 14 days, and both scorers have scored it.
    at(28 * DAY + 12 * 60)
    assert.equal(scores().waiting, 0)
    assert.deepEqual(startScoring(), { ja: '採点するタスクがありません。', en: 'There is no task to score.' })
    assert.equal(scores().run, null)
  })
})
