import '../support/data.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { parse } from 'yaml'
import { createTask, listTasks, updateTask } from '../../src/control/db.ts'
import { definitionProblem, factoryIsCustom, factoryText, loadFactory, resetFactory, saveFactory, saveFactoryText } from '../../src/control/definition.ts'
import { factoryProblem, parseFactory } from '../../src/core/factory.ts'
import type { Factory } from '../../src/core/factory.ts'
import { ROOT } from '../../src/core/paths.ts'
import type { Status } from '../../src/core/task.ts'

/** The definition a new installation starts from, as shipped. */
const shipped = () => parseFactory(readFileSync(join(ROOT, 'factory.yaml'), 'utf8'))

/** A definition with each part a repository and a stage can have, and instructions of several lines. */
const full: Factory = {
  repositories: {
    app: {
      github: 'owner/app',
      base: 'main',
      pr_title: 'Conventional Commits, in English.',
      pr_branch: 'feature/<what it does>',
      pr_label: false,
      stages: ['plan', { id: 'ready', title: { ja: '準備', en: 'Ready' }, prompt: 'Run the checks.\n\nSay which failed.' }],
    },
    docs: { github: 'owner/docs', pr_template: '## Summary\n\n<!-- What changed, and why. -->\n', pr_label: 'Made with actor' },
  },
  agent: { model: 'opus', effort: 'high', subagents: 'sonnet' },
  stages: [
    {
      id: 'plan',
      title: { ja: '計画', en: 'Plan' },
      prompt: `Read the request and the code it touches.\n\n${'Name every file you will change and why, in one line that runs on. '.repeat(4)}\n`,
      model: 'sonnet',
      effort: 'max',
      gate: 'The plan changes a database schema.',
      report: [{ key: 'approach', title: { ja: '方針', en: 'Approach' }, type: 'text', description: 'How, in two sentences.', attention: true }],
      log: [{ key: 'step', title: { ja: '手順', en: 'Step' }, description: 'One line before each step.' }],
    },
    { id: 'implement', title: 'Implement', prompt: 'Do what the plan says.', skip: 'The plan found nothing to change.' },
  ],
}

/** The definition with one of its repositories taken out. */
const without = (name: string): Factory => ({ ...full, repositories: Object.fromEntries(Object.entries(full.repositories).filter(([key]) => key !== name)) })

/** The stages of a definition's YAML as written in the file, before they are read. */
const writtenStages = (text: string) => (parse(text) as { stages: Record<string, unknown>[] }).stages

beforeEach(() => resetFactory())

describe('loadFactory', () => {
  it('is the shipped factory.yaml until a definition is saved', () => {
    assert.equal(factoryIsCustom(), false)
    assert.deepEqual(loadFactory(), shipped())
  })

  it('is the saved definition once there is one, read again on every use', () => {
    saveFactory(full)
    assert.equal(factoryIsCustom(), true)
    assert.deepEqual(loadFactory(), full)
    saveFactory({ ...full, agent: { model: 'haiku' } })
    assert.deepEqual(loadFactory().agent, { model: 'haiku' })
  })
})

describe('saveFactory', () => {
  it("writes every stage's instructions into the file, and the file reads as the same definition", () => {
    assert.equal(factoryProblem(full), undefined)
    saveFactory(full)
    const text = factoryText()
    assert.match(text, /^# Saved from actor's settings page/)
    assert.deepEqual(parseFactory(text), full)
    assert.deepEqual(
      writtenStages(text).map(stage => [stage.instructions, 'prompt' in stage]),
      full.stages.map(stage => [stage.prompt, false]),
    )
  })

  it('writes each line of the instructions whole, however long, for the operator to edit', () => {
    saveFactory(full)
    const text = factoryText()
    for (const line of full.stages[0].prompt.split('\n')) assert.ok(text.includes(line), line)
  })

  it("writes a repository's own stages the way the factory's are written", () => {
    saveFactory(full)
    const app = (parse(factoryText()) as { repositories: { app: { stages: unknown[] } } }).repositories.app
    assert.deepEqual(app.stages, ['plan', { id: 'ready', title: { ja: '準備', en: 'Ready' }, instructions: 'Run the checks.\n\nSay which failed.' }])
  })
})

describe('factoryText', () => {
  it("gives the shipped definition with each stage's instructions filled in, while none is saved", () => {
    const text = factoryText()
    assert.deepEqual(parseFactory(text), shipped())
    assert.ok(writtenStages(text).every(stage => typeof stage.instructions === 'string' && !('prompt' in stage)))
  })
})

describe('saveFactoryText', () => {
  const text = '# Our factory.\nrepositories:\n  app:\n    github: owner/app # the main one\nstages:\n  - id: plan\n    title: Plan\n    instructions: Plan it.'

  it('keeps a definition as written, comments and all, ending in a line break', () => {
    saveFactoryText(text)
    assert.equal(factoryText(), `${text}\n`)
    assert.equal(loadFactory().stages[0].prompt, 'Plan it.')
  })

  it('adds no second line break to a text that ends in one', () => {
    saveFactoryText(`${text}\n`)
    assert.equal(factoryText(), `${text}\n`)
  })
})

describe('resetFactory', () => {
  it('goes back to the shipped definition', () => {
    saveFactory(full)
    resetFactory()
    assert.equal(factoryIsCustom(), false)
    assert.deepEqual(loadFactory(), shipped())
  })

  it('does nothing when no definition is saved', () => {
    assert.doesNotThrow(() => resetFactory())
    assert.equal(factoryIsCustom(), false)
  })
})

describe('definitionProblem', () => {
  /** A task of a repository, standing where `status` says. */
  const taskOf = (id: string, repo: string, status: Status) => {
    createTask({ id, title: `Task ${id}`, prompt: 'Fix the docs.', repo, hold: null, model: null, effort: null })
    updateTask(id, { status })
  }

  // A task left in progress would hold its repository in every test after it.
  afterEach(() => {
    for (const task of listTasks()) if (task.status !== 'done' && task.status !== 'discarded') updateTask(task.id, { status: 'discarded' })
  })

  it('names what is wrong with the definition itself', () => {
    assert.deepEqual(definitionProblem({ ...full, repositories: {} }), { ja: 'リポジトリが 1 つは要ります。', en: 'At least one repository is needed.' })
    assert.equal(definitionProblem(full), undefined)
  })

  it('refuses to take out a repository that a task in progress uses, naming both', () => {
    taskOf('stranded-1', 'docs', 'running')
    assert.deepEqual(definitionProblem(without('docs')), {
      ja: 'docs は進行中のタスク（Task stranded-1）が使っています。先にそのタスクを終えてください。',
      en: 'docs is in use by a task in progress (Task stranded-1). End that task first.',
    })
    assert.equal(definitionProblem(without('app')), undefined)
  })

  it('tells a repository of the definition from what every object has under such a name', () => {
    taskOf('stranded-2', 'toString', 'running')
    assert.ok(definitionProblem(full))
    assert.equal(definitionProblem({ ...full, repositories: { ...full.repositories, toString: { github: 'owner/to-string' } } }), undefined)
  })

  it('takes a task as in progress until it is done or discarded: a failed one can still be run again', () => {
    for (const status of ['queued', 'preparing', 'running', 'review', 'publishing', 'failed'] as const) {
      taskOf(`held-${status}`, 'docs', status)
      assert.ok(definitionProblem(without('docs')), status)
      updateTask(`held-${status}`, { status: 'discarded' })
    }
    taskOf('ended-1', 'docs', 'done')
    taskOf('ended-2', 'docs', 'discarded')
    assert.equal(definitionProblem(without('docs')), undefined)
  })
})
