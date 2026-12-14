import '../support/data.ts'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  addEvent,
  addImprovement,
  addLog,
  addSample,
  createTask,
  decideImprovement,
  eventsAfter,
  getDiff,
  getEvent,
  getImprovement,
  getTask,
  lastAgentSuccess,
  listImprovements,
  listLogs,
  listScores,
  listTasks,
  logsSince,
  prune,
  repeatsOf,
  samplesSince,
  saveScore,
  scoresOf,
  updateTask,
} from '../../src/control/db.ts'
import type { LogEntry, Sample } from '../../src/control/db.ts'

/** A time the tests set the clock to, so that what is kept can be told apart by when it was kept. */
const T = Date.parse('2026-03-01T09:00:00.000Z')
const DAY = 86_400_000
const iso = (ms: number) => new Date(ms).toISOString()

/** A task as the page asks for one: a request for a repository, nothing chosen for it. */
const newTask = (id: string, more: Partial<Parameters<typeof createTask>[0]> = {}) =>
  createTask({ id, title: `Task ${id}`, prompt: 'Fix the login.', repo: 'app', hold: null, model: null, effort: null, ...more })

/** A line of the journal, about a task or about none. */
const log = (task: string | null, text: string, more: { level?: LogEntry['level']; kind?: string } = {}) =>
  addLog({ level: more.level ?? 'info', source: 'server', task_id: task, kind: more.kind ?? 'status', text, data: undefined })

/** What a node held, with the figures that do not matter here filled in. */
const sample = (node: string, more: Partial<Sample> = {}) =>
  addSample({ node, memory_total: 64, memory_used: 20, memory_tasks: 16, cpus_total: 16, cpus_tasks: 8, working: 2, load: 3.5, disk_free: 120, ...more })

describe('createTask', () => {
  it('keeps a new task as queued, with what the request chose, when it was asked for, and nothing done yet', t => {
    t.mock.timers.enable({ apis: ['Date'], now: T })
    const task = newTask('create-1', { hold: 'plan', model: 'opus', effort: 'high' })
    assert.deepEqual(
      { status: task.status, cost: task.cost_usd, hold: task.hold, model: task.model, effort: task.effort },
      { status: 'queued', cost: 0, hold: 'plan', model: 'opus', effort: 'high' },
    )
    assert.deepEqual([task.created_at, task.updated_at], [iso(T), iso(T)])
    for (const field of ['stage', 'branch', 'base_sha', 'session_id', 'node', 'pr_url', 'error', 'attachments'] as const) assert.equal(task[field], null, field)
    assert.deepEqual(getTask('create-1'), task)
  })

  it('is no repeat unless it names the task it repeats and the commit to start from', () => {
    assert.deepEqual([newTask('create-2').repeats, getTask('create-2')?.start_sha], [null, null])
    const repeat = newTask('create-2-again', { repeats: 'create-2', start_sha: '4b825dc' })
    assert.deepEqual([repeat.repeats, repeat.start_sha], ['create-2', '4b825dc'])
  })
})

describe('getTask', () => {
  it('answers nothing for a task it does not have', () => {
    assert.equal(getTask('no-such-task'), undefined)
  })
})

describe('getDiff', () => {
  it("gives the diff kept with a task, which the task's row leaves out", () => {
    newTask('diff-1')
    assert.equal(getDiff('diff-1'), null)
    updateTask('diff-1', { diff: 'diff --git a/login.ts b/login.ts' })
    assert.equal(getDiff('diff-1'), 'diff --git a/login.ts b/login.ts')
    assert.equal('diff' in getTask('diff-1')!, false)
    assert.equal(getDiff('no-such-task'), null)
  })
})

describe('listTasks', () => {
  it('lists the newest first', t => {
    t.mock.timers.enable({ apis: ['Date'], now: T })
    newTask('list-older')
    t.mock.timers.tick(1000)
    newTask('list-newer')
    assert.deepEqual(
      listTasks()
        .map(task => task.id)
        .filter(id => id.startsWith('list-')),
      ['list-newer', 'list-older'],
    )
  })

  it("gives each task as getTask does, but without the pull request's body", () => {
    newTask('list-body')
    updateTask('list-body', { pr_title: 'Fix the login', pr_body: '## Summary\n\nA long description.', diff: 'diff --git' })
    const { pr_body, ...rest } = getTask('list-body')!
    assert.equal(pr_body, '## Summary\n\nA long description.')
    assert.deepEqual({ ...listTasks().find(task => task.id === 'list-body') }, rest)
  })
})

describe('repeatsOf', () => {
  it('gives the tasks that repeat a task, oldest first, and no other', t => {
    t.mock.timers.enable({ apis: ['Date'], now: T })
    newTask('original-1')
    newTask('original-2')
    for (const [id, repeats] of [
      ['original-1-first', 'original-1'],
      ['original-2-first', 'original-2'],
      ['original-1-second', 'original-1'],
    ]) {
      t.mock.timers.tick(1000)
      newTask(id, { repeats, start_sha: 'abc' })
    }
    assert.deepEqual(
      repeatsOf('original-1').map(task => task.id),
      ['original-1-first', 'original-1-second'],
    )
    assert.deepEqual(repeatsOf('original-1-first'), [])
  })
})

describe('updateTask', () => {
  it('changes what the patch names, keeps the rest, and marks the time of the change', t => {
    t.mock.timers.enable({ apis: ['Date'], now: T })
    newTask('update-1', { model: 'opus' })
    updateTask('update-1', { error: 'The clone failed.' })
    t.mock.timers.tick(60_000)
    const task = updateTask('update-1', { status: 'running', stage: 'plan', cost_usd: 0.5, error: null })
    assert.deepEqual(
      { status: task.status, stage: task.stage, cost: task.cost_usd, error: task.error, model: task.model, title: task.title },
      { status: 'running', stage: 'plan', cost: 0.5, error: null, model: 'opus', title: 'Task update-1' },
    )
    assert.deepEqual([task.created_at, task.updated_at], [iso(T), iso(T + 60_000)])
    assert.deepEqual(getTask('update-1'), task)
  })

  it('leaves the time of the last change as it was when quiet', t => {
    t.mock.timers.enable({ apis: ['Date'], now: T })
    newTask('update-2')
    t.mock.timers.tick(60_000)
    const task = updateTask('update-2', { pr_state: 'open' }, true)
    assert.equal(task.pr_state, 'open')
    assert.equal(task.updated_at, iso(T))
  })
})

describe('addEvent and eventsAfter', () => {
  it("keep a task's record in order, numbered, and give back what came after a number", () => {
    const first = addEvent('events-1', 'plan', { type: 'assistant', message: { content: [{ type: 'text', text: 'Looking.' }] } })
    addEvent('events-2', 'plan', { type: 'assistant', message: { content: [] } })
    const second = addEvent('events-1', null, { type: 'actor', level: 'info', text: { ja: 'レビュー待ち', en: 'Waiting for review' } })
    assert.deepEqual([first.task_id, first.stage, second.stage], ['events-1', 'plan', null])
    assert.ok(second.seq > first.seq)
    assert.deepEqual(eventsAfter('events-1', 0), [first, second])
    assert.deepEqual(eventsAfter('events-1', first.seq), [second])
    assert.deepEqual(eventsAfter('events-1', second.seq), [])
    assert.deepEqual(eventsAfter('no-such-task', 0), [])
  })
})

describe('getEvent', () => {
  it('gives one event whole, and only to the task it belongs to', () => {
    const event = addEvent('event-1', 'implement', { type: 'user', message: { content: [{ type: 'tool_result', content: 'x'.repeat(20_000) }] } })
    assert.deepEqual(getEvent('event-1', event.seq), event)
    assert.equal(getEvent('event-2', event.seq), undefined)
    assert.equal(getEvent('event-1', event.seq + 1000), undefined)
  })
})

describe('lastAgentSuccess', () => {
  it('is when the newest Claude Code call that ended well ended, in whichever task', t => {
    t.mock.timers.enable({ apis: ['Date'], now: T })
    const good = addEvent('success-1', 'plan', { type: 'result', is_error: false, total_cost_usd: 1 })
    assert.equal(lastAgentSuccess(), good.at)
    t.mock.timers.tick(1000)
    addEvent('success-2', 'plan', { type: 'result', is_error: true })
    addEvent('success-2', 'plan', { type: 'assistant', message: { content: [] } })
    assert.equal(lastAgentSuccess(), good.at)
    t.mock.timers.tick(1000)
    // A result that does not say it failed did not fail.
    const unmarked = addEvent('success-3', 'verify', { type: 'result' })
    assert.equal(lastAgentSuccess(), unmarked.at)
  })
})

describe('addLog and listLogs', () => {
  it('keep a line as it was said: its text in each language, and its figures', () => {
    addLog({
      level: 'warn',
      source: 'node-1',
      task_id: 'journal-1',
      kind: 'traces',
      text: { ja: '送れませんでした', en: 'Could not send' },
      data: { tries: 2 },
    })
    log('journal-1', 'Started')
    const [plain, said] = listLogs({ task: 'journal-1' })
    assert.deepEqual(
      { ...said, seq: 0, at: '' },
      {
        seq: 0,
        at: '',
        level: 'warn',
        source: 'node-1',
        task_id: 'journal-1',
        kind: 'traces',
        text: { ja: '送れませんでした', en: 'Could not send' },
        data: { tries: 2 },
      },
    )
    assert.deepEqual([plain.text, plain.data], ['Started', null])
  })

  it('list the newest first, and page back from a line', () => {
    for (const text of ['one', 'two', 'three']) log('journal-2', text)
    const lines = listLogs({ task: 'journal-2' })
    assert.deepEqual(
      lines.map(line => line.text),
      ['three', 'two', 'one'],
    )
    assert.deepEqual(
      listLogs({ task: 'journal-2', before: lines[1].seq }).map(line => line.text),
      ['one'],
    )
  })

  it('narrow the journal to one level, to one task, or to both', () => {
    log('journal-3', 'Cloning')
    log('journal-3', 'The clone failed', { level: 'error' })
    log('journal-4', 'The node went away', { level: 'error' })
    log(null, 'The server started')
    assert.deepEqual(
      listLogs({ task: 'journal-3' }).map(line => line.text),
      ['The clone failed', 'Cloning'],
    )
    assert.deepEqual(
      listLogs({ task: 'journal-3', level: 'error' }).map(line => line.text),
      ['The clone failed'],
    )
    const errors = listLogs({ level: 'error' })
    assert.ok(errors.every(line => line.level === 'error'))
    assert.deepEqual(
      errors.slice(0, 2).map(line => line.text),
      ['The node went away', 'The clone failed'],
    )
    // A line that belongs to no task is in the whole journal.
    assert.equal(listLogs()[0].text, 'The server started')
  })

  it('give two hundred lines unless asked for another number, and never more than a thousand', () => {
    for (let line = 0; line < 1001; line++) log('journal-many', `Line ${line}`)
    assert.equal(listLogs({ task: 'journal-many' }).length, 200)
    assert.equal(listLogs({ task: 'journal-many', limit: 10 }).length, 10)
    assert.equal(listLogs({ task: 'journal-many', limit: 5000 }).length, 1000)
  })
})

describe('logsSince', () => {
  it('gives the lines of one kind from a time on, oldest first', t => {
    t.mock.timers.enable({ apis: ['Date'], now: T })
    log('since-1', 'Too early', { kind: 'since-test' })
    t.mock.timers.tick(1000)
    log('since-1', 'At that time', { kind: 'since-test' })
    log('since-1', 'Of another kind', { kind: 'since-other' })
    t.mock.timers.tick(1000)
    log('since-2', 'Later', { kind: 'since-test' })
    assert.deepEqual(
      logsSince('since-test', iso(T + 1000)).map(line => line.text),
      ['At that time', 'Later'],
    )
  })
})

describe('addSample and samplesSince', () => {
  it('keep what a node held and when, and give the samples from a time on, oldest first', t => {
    t.mock.timers.enable({ apis: ['Date'], now: T })
    // A node that does not say its load or free disk.
    sample('sample-a', { load: null, disk_free: null })
    t.mock.timers.tick(60_000)
    sample('sample-b')
    const since = (time: number) => samplesSince(iso(time)).filter(kept => kept.node.startsWith('sample-'))
    assert.deepEqual(
      since(T).map(kept => kept.node),
      ['sample-a', 'sample-b'],
    )
    assert.deepEqual(
      since(T + 60_000).map(kept => kept.node),
      ['sample-b'],
    )
    assert.deepEqual(
      { ...since(T)[0] },
      {
        at: iso(T),
        node: 'sample-a',
        memory_total: 64,
        memory_used: 20,
        memory_tasks: 16,
        cpus_total: 16,
        cpus_tasks: 8,
        working: 2,
        load: null,
        disk_free: null,
      },
    )
  })
})

describe('prune', () => {
  it('keeps ninety days of the journal and two weeks of samples', t => {
    const now = Date.now()
    t.mock.timers.enable({ apis: ['Date'], now: now - 91 * DAY })
    log('prune-1', '91 days old')
    t.mock.timers.setTime(now - 89 * DAY)
    log('prune-1', '89 days old')
    t.mock.timers.setTime(now - 15 * DAY)
    log('prune-1', '15 days old')
    sample('prune-15-days')
    t.mock.timers.setTime(now - 13 * DAY)
    sample('prune-13-days')
    t.mock.timers.setTime(now)
    prune()
    assert.deepEqual(
      listLogs({ task: 'prune-1' }).map(line => line.text),
      ['15 days old', '89 days old'],
    )
    assert.deepEqual(
      samplesSince(iso(0))
        .map(kept => kept.node)
        .filter(node => node.startsWith('prune-')),
      ['prune-13-days'],
    )
  })
})

describe('improvements', () => {
  const proposal = { title: { ja: '計画を短く', en: 'Shorter plans' }, edits: [{ old: 'two or three', new: 'two' }], tasks: ['t1'] }

  it('keeps a proposal as proposed, with nothing decided', () => {
    addImprovement('improve-1', proposal)
    const row = getImprovement('improve-1')!
    assert.deepEqual([row.status, row.decided_at, row.note], ['proposed', null, null])
    assert.deepEqual(JSON.parse(row.data), proposal)
    assert.equal(getImprovement('no-such-proposal'), undefined)
  })

  it('keeps what the operator decided, when, and what they wrote when rejecting', t => {
    addImprovement('improve-2', proposal)
    addImprovement('improve-3', proposal)
    t.mock.timers.enable({ apis: ['Date'], now: T })
    decideImprovement('improve-2', 'rejected', 'Plans are short enough.')
    decideImprovement('improve-3', 'approved')
    const decided = (id: string) => {
      const row = getImprovement(id)!
      return [row.status, row.decided_at, row.note]
    }
    assert.deepEqual(decided('improve-2'), ['rejected', iso(T), 'Plans are short enough.'])
    assert.deepEqual(decided('improve-3'), ['approved', iso(T), null])
  })

  it('lists the newest two hundred, newest first', t => {
    // Long before the other proposals of this file, which are all newer.
    t.mock.timers.enable({ apis: ['Date'], now: T - 1000 * DAY })
    for (let index = 0; index < 201; index++) {
      addImprovement(`improve-old-${index}`, proposal)
      t.mock.timers.tick(1000)
    }
    const listed = listImprovements()
    assert.equal(listed.length, 200)
    const old = listed.map(row => row.id).filter(id => id.startsWith('improve-old-'))
    assert.deepEqual(old.slice(0, 3), ['improve-old-200', 'improve-old-199', 'improve-old-198'])
    assert.equal(old.includes('improve-old-0'), false)
  })
})

describe('scores', () => {
  it('keeps one label for each task and scorer: the latest', () => {
    saveScore('score-1', 'evidence', 'fail', { ja: 'テストがない', en: 'No test was run.' })
    saveScore('score-1', 'evidence', 'pass', { ja: 'テスト済み', en: 'The tests ran.' })
    saveScore('score-1', 'request', 'unclear', { ja: '判断できない', en: 'Hard to say.' })
    const rows = scoresOf(['score-1'])
    assert.deepEqual(rows.map(row => [row.scorer, row.label]).sort(), [
      ['evidence', 'pass'],
      ['request', 'unclear'],
    ])
    assert.deepEqual(JSON.parse(rows.find(row => row.scorer === 'evidence')!.reason), { ja: 'テスト済み', en: 'The tests ran.' })
  })

  it('gives the scores of the tasks asked for, or of all, newest first', t => {
    t.mock.timers.enable({ apis: ['Date'], now: T })
    saveScore('score-2', 'evidence', 'pass', 'Tested.')
    t.mock.timers.tick(1000)
    saveScore('score-3', 'evidence', 'fail', 'Not tested.')
    saveScore('score-4', 'evidence', 'pass', 'Not asked about.')
    assert.deepEqual(
      scoresOf(['score-2', 'score-3']).map(row => row.task_id),
      ['score-3', 'score-2'],
    )
    assert.deepEqual(scoresOf([]), [])
    const all = listScores().map(row => row.task_id)
    assert.ok(all.includes('score-4'))
    assert.ok(all.indexOf('score-3') < all.indexOf('score-2'))
  })
})
