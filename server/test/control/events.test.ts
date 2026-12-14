import '../support/data.ts'
import assert from 'node:assert/strict'
import { before, describe, it } from 'node:test'
import { createTask, eventsAfter, getTask, listLogs, updateTask } from '../../src/control/db.ts'
import { saveFactoryText } from '../../src/control/definition.ts'
import { bus, emit, note, set } from '../../src/control/events.ts'
import type { Localized } from '../../src/core/i18n.ts'
import type { Task, TaskEvent } from '../../src/core/task.ts'

/**
 * The definition the tasks here run on: a model and an effort for the factory, stages with one of their own each,
 * and a repository whose plan is its own.
 */
const DEFINITION = `
repositories:
  app:
    github: owner/app
  docs:
    github: owner/docs
    stages:
      - id: plan
        title: { ja: 計画, en: Plan }
        instructions: Plan the pages.
agent:
  model: opus
  effort: high
stages:
  - id: plan
    title: { ja: 計画, en: Plan }
    instructions: Plan the change.
    model: sonnet
  - id: implement
    title: { ja: 実装, en: Implement }
    instructions: Make the change.
    effort: low
`

before(() => saveFactoryText(DEFINITION))

const T = Date.parse('2026-03-01T09:00:00.000Z')

/** What the journal keeps of a stage's end. */
interface StageEnd {
  stage: string
  title: Localized
  seconds: number | null
  cost: number | null
  repo?: string
  version: { instructions: string; model: string | null; effort: string | null } | null
}

let tasks = 0

/** A new task of the definition's, with an id of its own. */
const newTask = (repo = 'app', more: Partial<Parameters<typeof createTask>[0]> = {}) => {
  tasks++
  return createTask({ id: `t-events-${tasks}`, title: `Request ${tasks}`, prompt: 'Fix the login.', repo, hold: null, model: null, effort: null, ...more })
}

/** The task's lines in the journal, oldest first, without their numbers and times. */
const journal = (task: Task) =>
  listLogs({ task: task.id })
    .reverse()
    .map(({ level, source, kind, text, data }) => ({ level, source, kind, text, data }))

/** What the bus says under a name while `act` runs. */
function hear<Heard>(name: string, act: () => void): Heard[] {
  const heard: Heard[] = []
  const listener = (said: Heard) => heard.push(said)
  bus.on(name, listener)
  try {
    act()
  } finally {
    bus.off(name, listener)
  }
  return heard
}

/** The notes a node's worker makes when a stage begins and when it reports. */
const begins = (task: Task, stage: string, title: Localized) => emit(task.id, stage, { type: 'actor', level: 'stage', text: title })
const reports = (task: Task, stage: string, title: Localized) => emit(task.id, stage, { type: 'actor', level: 'report', text: title, sections: [] })

/** Run a stage of a task from its beginning to its report, and give what the journal says it ran with. */
function ran(task: Task, stage: string) {
  begins(task, stage, stage)
  reports(task, stage, stage)
  const [end] = listLogs({ task: task.id }).filter(line => line.kind === 'stage')
  return (end.data as StageEnd).version!
}

describe('emit', () => {
  it("adds an event to the task's record, and tells whoever listens to that task", () => {
    const task = newTask()
    const said = { type: 'assistant', message: { content: [{ type: 'text', text: 'Looking at the login.' }] } }
    const heard = hear<TaskEvent>(task.id, () => emit(task.id, 'plan', said))
    assert.deepEqual(heard, eventsAfter(task.id, 0))
    assert.deepEqual(
      heard.map(event => [event.stage, event.data]),
      [['plan', said]],
    )
    assert.deepEqual(
      hear<TaskEvent>(newTask().id, () => emit(task.id, 'plan', said)),
      [],
    )
  })

  it("leaves what Claude Code did, and actor's notes that are no error, out of the journal", () => {
    const task = newTask()
    emit(task.id, 'plan', { type: 'assistant', message: { content: [{ type: 'text', text: 'Done.' }] } })
    emit(task.id, 'plan', { type: 'result', is_error: true, total_cost_usd: 0.3 })
    emit(task.id, 'plan', { type: 'actor', level: 'feedback', text: 'Also the docs.', queued: true })
    note(task.id, 'prepare', { ja: 'クローンしています', en: 'Cloning' })
    assert.equal(eventsAfter(task.id, 0).length, 4)
    assert.deepEqual(journal(task), [])
  })

  it("puts actor's notes of errors in the journal, under the task's title, said by its node once it has one", () => {
    const task = newTask()
    note(task.id, 'implement', { ja: 'ビルドが失敗しました', en: 'The build failed' }, 'error')
    updateTask(task.id, { node: 'second' })
    note(task.id, null, 'Stopped.', 'error')
    assert.deepEqual(journal(task), [
      {
        level: 'error',
        source: 'server',
        kind: 'error',
        text: { ja: `${task.title}: ビルドが失敗しました`, en: `${task.title}: The build failed` },
        data: { stage: 'implement' },
      },
      { level: 'error', source: 'second', kind: 'error', text: { ja: `${task.title}: Stopped.`, en: `${task.title}: Stopped.` }, data: { stage: null } },
    ])
  })
})

describe('note', () => {
  it("adds a note of actor's own to the record, as information unless it is an error", () => {
    const task = newTask()
    note(task.id, 'prepare', { ja: 'クローンしています', en: 'Cloning' })
    note(task.id, null, 'Stopped.', 'error')
    assert.deepEqual(
      eventsAfter(task.id, 0).map(event => [event.stage, event.data]),
      [
        ['prepare', { type: 'actor', level: 'info', text: { ja: 'クローンしています', en: 'Cloning' } }],
        [null, { type: 'actor', level: 'error', text: 'Stopped.' }],
      ],
    )
  })
})

describe("a stage's end in the journal", () => {
  it('says how long the stage took and what it cost, and what it ran with', t => {
    t.mock.timers.enable({ apis: ['Date'], now: T })
    const task = newTask()
    set(task.id, { cost_usd: 1.25 })
    begins(task, 'plan', { ja: '計画', en: 'Plan' })
    t.mock.timers.tick(125_000)
    set(task.id, { cost_usd: 2 })
    reports(task, 'plan', { ja: '計画', en: 'Plan' })
    // Its beginning is no line of its own.
    const [line, ...more] = journal(task)
    assert.deepEqual(more, [])
    const { version, ...rest } = line.data as StageEnd
    assert.deepEqual(
      { ...line, data: rest },
      {
        level: 'info',
        source: 'server',
        kind: 'stage',
        text: { ja: `${task.title}: 計画が終わりました（2:05、$0.75）`, en: `${task.title}: Plan ended (2:05, $0.75)` },
        data: { stage: 'plan', title: { ja: '計画', en: 'Plan' }, seconds: 125, cost: 0.75, repo: 'app' },
      },
    )
    assert.deepEqual(version, { instructions: ran(newTask(), 'plan').instructions, model: 'sonnet', effort: 'high' })
  })

  it('says no time, cost or version for a stage whose beginning this server did not see', () => {
    const task = newTask()
    // Preparing the environment ends in a report, but begins with no note of a stage.
    reports(task, 'prepare', { ja: '環境', en: 'Environment' })
    assert.deepEqual(journal(task), [
      {
        level: 'info',
        source: 'server',
        kind: 'stage',
        text: { ja: `${task.title}: 環境が終わりました`, en: `${task.title}: Environment ended` },
        data: { stage: 'prepare', title: { ja: '環境', en: 'Environment' }, seconds: null, cost: null, repo: 'app', version: null },
      },
    ])
  })

  it("takes the model and the effort the task chose, else the stage's, else the definition's", () => {
    const pick = ({ model, effort }: { model: string | null; effort: string | null }) => ({ model, effort })
    assert.deepEqual(pick(ran(newTask(), 'plan')), { model: 'sonnet', effort: 'high' })
    assert.deepEqual(pick(ran(newTask(), 'implement')), { model: 'opus', effort: 'low' })
    assert.deepEqual(pick(ran(newTask('app', { model: 'haiku', effort: 'max' }), 'plan')), { model: 'haiku', effort: 'max' })
  })

  it('tells the instructions a stage ran with apart from any others, and the same ones as the same', () => {
    const plan = ran(newTask(), 'plan').instructions
    assert.equal(ran(newTask(), 'plan').instructions, plan)
    assert.notEqual(ran(newTask(), 'implement').instructions, plan)
    // The repository's own plan.
    assert.notEqual(ran(newTask('docs'), 'plan').instructions, plan)
    saveFactoryText(DEFINITION.replace('Plan the change.', 'Plan the change, and its tests.'))
    try {
      assert.notEqual(ran(newTask(), 'plan').instructions, plan)
    } finally {
      saveFactoryText(DEFINITION)
    }
  })

  it('keeps the version a stage began with when the definition changes while it runs', () => {
    const before = ran(newTask(), 'plan')
    const task = newTask()
    begins(task, 'plan', 'Plan')
    saveFactoryText(DEFINITION.replace('Plan the change.', 'Plan the change, and its tests.').replace('model: sonnet', 'model: haiku'))
    try {
      reports(task, 'plan', 'Plan')
    } finally {
      saveFactoryText(DEFINITION)
    }
    assert.deepEqual((journal(task)[0].data as StageEnd).version, before)
  })
})

describe('set', () => {
  it('changes the task and tells whoever listens to tasks', () => {
    const task = newTask()
    const heard = hear<Task>('task', () => set(task.id, { stage: 'plan', branch: 'actor/login' }))
    assert.deepEqual(heard, [getTask(task.id)])
    assert.deepEqual([heard[0].stage, heard[0].branch], ['plan', 'actor/login'])
  })

  it('puts a change of status in the journal, from what it was to what it is', () => {
    const task = newTask()
    set(task.id, { status: 'running', stage: 'plan', cost_usd: 0.4 })
    assert.deepEqual(journal(task), [
      {
        level: 'info',
        source: 'server',
        kind: 'status',
        text: { ja: `${task.title}: 実行中`, en: `${task.title}: running` },
        data: { from: 'queued', to: 'running', stage: 'plan', repo: 'app', cost: 0.4 },
      },
    ])
  })

  it('puts a failure in the journal as an error, said by the node the task is on', () => {
    const task = newTask()
    set(task.id, { node: 'second', status: 'running' })
    set(task.id, { status: 'failed', error: 'The build failed.' })
    const failed = journal(task)[1]
    assert.deepEqual(
      [failed.level, failed.source, failed.text, failed.data],
      ['error', 'second', { ja: `${task.title}: 失敗`, en: `${task.title}: failed` }, { from: 'running', to: 'failed', stage: null, repo: 'app', cost: 0 }],
    )
  })

  it('puts nothing in the journal for a change that leaves the status as it was', () => {
    const task = newTask()
    set(task.id, { status: 'running' })
    set(task.id, { status: 'running', stage: 'implement' })
    set(task.id, { cost_usd: 1.5 })
    assert.deepEqual(
      journal(task).map(line => (line.data as { to: string }).to),
      ['running'],
    )
  })
})
