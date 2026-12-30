import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { parse, stringify } from 'yaml'
import { Factory, shippedFor } from '../support/factory.ts'
import type { CheckEntry, Filled } from '../../src/core/report.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * A stage actor runs itself: the recipe's checks, on the work as it stands, with no agent. Here the line is
 * implement, the check, and verify after it; the one check is whether `state.txt` says `ok`, so that
 * what a stand-in writes there decides how the check goes.
 */
describe('a check stage', () => {
  let factory: Factory

  const CHECK = '[ "$(cat state.txt)" = ok ]'
  const greet = (text: string) => `export const greet = name => \`${text}\`\n`

  /** The shipped implement and verify stages, with the check between them. */
  const line = (repositories: Record<string, string>, check: object | true = true) => {
    const definition = parse(shippedFor(repositories, ['implement', 'verify'])) as { stages: object[] }
    definition.stages.splice(1, 0, { id: 'check', title: { ja: '検査', en: 'Check' }, check })
    return stringify(definition, { lineWidth: 0 })
  }

  const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
  const kinds = (id: string) => factory.stages(id).map(call => String(call.kind))
  const reviewed = async (repo: string, request: string) =>
    factory.until((await factory.request(repo, request)).id, task => task.status === 'review' || task.status === 'failed')

  /** The reports of the check stage in a task's record, oldest first: each as its result's words and its rows. */
  const reports = (task: Task) =>
    factory
      .record(task.id)
      .filter(event => event.stage === 'check' && (event.data as { level?: string }).level === 'report')
      .map(event => {
        const [result, checks] = (event.data as { sections: Filled[] }).sections
        return { said: (result.value as { en: string }).en, rows: checks.value as CheckEntry[] }
      })

  before(async () => {
    factory = await Factory.start({
      repositories: {
        'acme/app': { 'greet.js': greet('Hello, ${name}'), 'state.txt': 'ok\n' },
        // A repository whose check fails as it is, before any task has touched it.
        'acme/old': { 'greet.js': greet('Hello, ${name}'), 'state.txt': 'broken\n' },
        'acme/bare': { 'greet.js': greet('Hello, ${name}') },
      },
      definition: line({ app: 'acme/app', old: 'acme/old', bare: 'acme/bare' }, { retries: 1 }),
    })
    for (const repo of ['app', 'old']) assert.equal((await post(`/api/recipes/${repo}`, { checks: [CHECK, 'true'] })).status, 200)
    assert.equal((await post('/api/recipes/bare', { checks: [] })).status, 200)
  })

  after(() => factory.stop())

  it('runs the checks itself, with no call of an agent, and tells the stage after it how they went', async () => {
    factory.claude([{ stage: 'implement', write: { 'greet.js': greet('Hello, ${name}!') } }])
    const task = await reviewed('app', 'End the greeting with a mark.')
    assert.equal(task.status, 'review')
    assert.deepEqual(kinds(task.id), ['implement', 'verify'])
    const [report] = reports(task)
    assert.match(report.said, /^All 2 checks passed/)
    assert.deepEqual(
      report.rows.map(row => [row.command, row.result]),
      [
        [CHECK, 'passed'],
        ['true', 'passed'],
      ],
    )
    assert.ok(report.rows.every(row => typeof row.seconds === 'number'))
    const verify = factory.stages(task.id).at(-1)!
    assert.match(String(verify.prompt), /# The checks actor ran/)
    assert.ok(String(verify.prompt).includes(`- \`${CHECK}\`: passed`))
  })

  it('sends the work back to the agent before it when a check fails because of the change, and checks again', async () => {
    factory.claude([
      { stage: 'implement', prompt: '# The checks failed', write: { 'state.txt': 'ok\n' } },
      { stage: 'implement', write: { 'greet.js': greet('Hi, ${name}'), 'state.txt': 'broken\n', 'notes.txt': 'A new file.\n' } },
    ])
    const task = await reviewed('app', 'Greet with Hi.')
    assert.equal(task.status, 'review')
    assert.deepEqual(kinds(task.id), ['implement', 'implement', 'verify'])
    const [first, second] = reports(task)
    assert.match(first.said, /^Checks that fail because of the change: 1\. The task goes back/)
    assert.deepEqual(
      first.rows.map(row => row.result),
      ['failed', 'passed'],
    )
    assert.match((first.rows[0].detail as { en: string }).en, /It failed with exit code 1\. It passes on the commit the task started from/)
    assert.match(second.said, /^All 2 checks passed/)
    const again = factory.stages(task.id)[1]
    assert.ok(String(again.prompt).includes(`## \`${CHECK}\``))
    assert.ok(factory.notes(task.id).includes('info check: A check failed: back to "Implement"'))
    // The work was put aside while the check ran without it, and is all there again: the change, and the file git did not know.
    const diff = JSON.stringify((await factory.api(`/api/tasks/${task.id}/diff`)).body)
    assert.match(diff, /Hi, \$\{name\}/)
    assert.match(diff, /notes\.txt/)
  })

  it('gives the task to the operator as it is once it has sent the work back as often as it may', async () => {
    factory.claude([{ stage: 'implement', write: { 'state.txt': 'broken\n' } }])
    const task = await reviewed('app', 'Break the state.')
    assert.equal(task.status, 'review')
    // Sent back once, as the stage allows; no agent's stage comes after a check that still fails.
    assert.deepEqual(kinds(task.id), ['implement', 'implement'])
    assert.match(reports(task).at(-1)!.said, /The task is not sent back again/)
    assert.ok(factory.notes(task.id).some(note => note.startsWith('error check: A check still fails because of the change.')))
  })

  it("starts a task sent back from its review at the agent's stage before the check: the operator's words are for an agent", async () => {
    factory.claude([{ stage: 'implement', write: { 'greet.js': greet('Good day, ${name}') } }])
    const task = await reviewed('app', 'Greet with Good day.')
    assert.deepEqual(kinds(task.id), ['implement', 'verify'])
    // Sent back from the review the line is not planned again: it starts at its second stage, which here is the check.
    assert.equal((await factory.act(task, 'message', { text: 'Add a full stop.' })).status, 200)
    await factory.until(task.id, found => found.status === 'review' && factory.stages(found.id).length === 4)
    assert.deepEqual(kinds(task.id), ['implement', 'verify', 'implement', 'verify'])
    const again = String(factory.stages(task.id)[2].prompt)
    assert.match(again, /## Comments from the operator's review\n\nAdd a full stop\./)
    // The check ran once before the words and once after the agent had heard them.
    assert.equal(reports(task).length, 2)
  })

  it('does not lay at the change what fails on the commit the task started from', async () => {
    factory.claude([{ stage: 'implement', write: { 'greet.js': greet('Hello, ${name}.') } }])
    const task = await reviewed('old', 'End the greeting with a full stop.')
    assert.equal(task.status, 'review')
    assert.deepEqual(kinds(task.id), ['implement', 'verify'])
    const [report] = reports(task)
    assert.match(report.said, /^No check fails because of the change/)
    assert.deepEqual(
      report.rows.map(row => row.result),
      ['known', 'passed'],
    )
    assert.match(String(factory.stages(task.id).at(-1)!.prompt), /fails without the change too/)
  })

  it('goes on where the recipe names no check', async () => {
    factory.claude([{ stage: 'implement', write: { 'greet.js': greet('Hello, ${name}?') } }])
    const task = await reviewed('bare', 'End the greeting with a question mark.')
    assert.equal(task.status, 'review')
    assert.deepEqual(kinds(task.id), ['implement', 'verify'])
    assert.match(reports(task)[0].said, /names no check to run/)
  })

  it('is kept in the definition as it was written, and refused where it cannot stand', async () => {
    const yaml = String((await factory.api('/api/factory/yaml')).body.text)
    assert.match(yaml, /- id: check\n\s+title:[\s\S]*?\n\s+check:\n\s+retries: 1\n/)
    const config = (await factory.api('/api/config')).body
    const save = (stages: unknown[]) =>
      factory.api('/api/factory', {
        body: {
          repositories: config.repositories.map((repo: { name: string; github: string; base: string }) => ({
            name: repo.name,
            github: repo.github,
            base: repo.base,
          })),
          stages,
          model: config.model,
        },
      })
    const [implement, check, verify] = config.stages
    assert.deepEqual(check.check, { retries: 1 })
    const first = await save([check, implement, verify])
    assert.deepEqual(
      [first.status, first.body.error.en],
      [400, '"Check" is a check actor runs itself and cannot come first: it needs a workflow of an agent before it.'],
    )
    const many = await save([implement, { ...check, check: { retries: 99 } }, verify])
    assert.deepEqual([many.status, many.body.error.en], [400, '"Check" sends a task back a whole number of times, from 0 to 20.'])
    const passed = await save([implement, check, { ...verify, skip: 'Nothing changed.' }])
    assert.deepEqual([passed.status, passed.body.error.en], [400, 'Nobody judges the `skip` of "Verify": the stage before it, "Check", is a check.'])
    assert.equal((await save([implement, { ...check, check: {} }, verify])).status, 200)
    assert.match(String((await factory.api('/api/factory/yaml')).body.text), /- id: check\n\s+title:[\s\S]*?\n\s+check: true\n/)
  })
})
