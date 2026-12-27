import '../support/data.ts'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readRun, runTitle } from '../../src/control/goals.ts'
import type { Filled } from '../../src/core/report.ts'

const FORM = [{ key: 'goal' }, { key: 'conditions' }, { key: 'tasks' }, { key: 'blocked' }]

const report = (conditions: [string, 'passed' | 'failed' | 'skipped'][], tasks: string[]): Filled[] => [
  { title: 'Goal', type: 'text', value: 'A page.' },
  { title: 'Conditions', type: 'checks', value: conditions.map(([command, result]) => ({ command, result, detail: '' })) },
  { title: 'Tasks', type: 'list', value: tasks },
  { title: 'Blocked', type: 'list', value: [] },
]

describe("what a goal's run says", () => {
  it('is read as conditions with their numbers and how each stands, and as tasks with what each comes after', () => {
    const read = readRun(
      report(
        [
          ['C1: The page opens | check: npm run dev, open /', 'passed'],
          ['C2: Ten samples match | check: node score.js prints 10/10', 'failed'],
          ['C7: It runs offline | check: unplug', 'skipped'],
        ],
        [
          'T1 | Lay the ground | after: none\nSet the project up.\n\nWith a README.',
          'T2 | The score | after: T1\nAdd score.js.',
          'T3 | The page | after: T1, T2\nAdd the page.',
        ],
      ),
      FORM,
    )
    assert.deepEqual(read.conditions, [
      { id: 'C1', text: 'The page opens | check: npm run dev, open /', result: 'passed' },
      { id: 'C2', text: 'Ten samples match | check: node score.js prints 10/10', result: 'failed' },
      { id: 'C7', text: 'It runs offline | check: unplug', result: 'skipped' },
    ])
    assert.deepEqual(read.tasks, [
      { key: 'T1', title: 'Lay the ground', request: 'Set the project up.\n\nWith a README.', after: [] },
      { key: 'T2', title: 'The score', request: 'Add score.js.', after: ['T1'] },
      { key: 'T3', title: 'The page', request: 'Add the page.', after: ['T1', 'T2'] },
    ])
  })

  it('is read as well as it can be when it does not keep to the shapes', () => {
    const read = readRun(
      report(
        [
          ['The page opens', 'failed'],
          ['**C5**： Ten samples match', 'failed'],
          ['  ', 'passed'],
        ],
        ['Lay the ground\nSet the project up.', '- t2｜The score｜after：T1', 'A title alone', ''],
      ),
      FORM,
    )
    // Written in Japanese, a condition and a task keep their words: only the name in front is taken off.
    const japanese = readRun(
      report(
        [
          ['C3: ページが開く | check: 開いて確かめる', 'passed'],
          ['条件 C9 のあとで動く', 'failed'],
        ],
        ['T4 | 土台を作る | after: なし\n土台 T9 を作る。'],
      ),
      FORM,
    )
    assert.deepEqual(
      japanese.conditions.map(condition => [condition.id, condition.text]),
      [
        ['C3', 'ページが開く | check: 開いて確かめる'],
        ['C2', '条件 C9 のあとで動く'],
      ],
    )
    assert.deepEqual(japanese.tasks, [{ key: 'T4', title: '土台を作る', request: '土台 T9 を作る。', after: [] }])
    // Without a number, a condition is numbered by where it stands; an empty one is none.
    assert.deepEqual(
      read.conditions.map(condition => [condition.id, condition.text]),
      [
        ['C1', 'The page opens'],
        ['C5', 'Ten samples match'],
      ],
    )
    assert.deepEqual(read.tasks, [
      { key: 'T1', title: 'Lay the ground', request: 'Set the project up.', after: [] },
      { key: 'T2', title: 'The score', request: 'The score', after: ['T1'] },
      { key: 'T3', title: 'A title alone', request: 'A title alone', after: [] },
    ])
  })

  it('has nothing to read where the form was changed under it', () => {
    assert.deepEqual(readRun(report([['C1: x', 'passed']], ['T1 | y | after: none\nz']), [{ key: 'conditions' }, { key: 'tasks' }]), {
      conditions: [],
      tasks: [],
    })
  })

  it('is named after its goal and its round', () => {
    assert.equal(runTitle('Greet in two languages.', 3), 'Greet in two languages. #3')
    assert.equal(runTitle('x'.repeat(100), 12).length, 94)
  })
  it('gives a name that was given already once more only as the next free one', () => {
    const read = readRun(
      report(
        [
          ['C1: The page opens', 'failed'],
          ['C1: Ten samples match', 'passed'],
          // Without a name it would be the third, which is free.
          ['It runs offline', 'failed'],
        ],
        ['T1 | Lay the ground | after: none', 'T1 | The score | after: none', 'The page'],
      ),
      FORM,
    )
    // Looked up by its name, the second of two of one name would take the first one's result.
    assert.deepEqual(
      read.conditions.map(condition => [condition.id, condition.result]),
      [
        ['C1', 'failed'],
        ['C2', 'passed'],
        ['C3', 'failed'],
      ],
    )
    assert.deepEqual(
      read.tasks.map(task => [task.key, task.title]),
      [
        ['T1', 'Lay the ground'],
        ['T2', 'The score'],
        ['T3', 'The page'],
      ],
    )
  })

  it('leaves out what would have a task come after itself, straight or by way of others', () => {
    const read = readRun(
      report(
        [['C1: The page opens', 'failed']],
        ['T1 | One | after: T3', 'T2 | Two | after: T1, T2', 'T3 | Three | after: T2, T9', 'T4 | Four | after: T1, T1'],
      ),
      FORM,
    )
    // T1 after T3 after T2 after T1 is a circle: the entry that closes it goes, and the rest of the order stays.
    assert.deepEqual(
      read.tasks.map(task => [task.key, task.after]),
      [
        ['T1', []],
        ['T2', ['T1']],
        ['T3', ['T2', 'T9']],
        ['T4', ['T1']],
      ],
    )
  })
})
