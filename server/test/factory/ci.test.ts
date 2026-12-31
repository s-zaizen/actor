import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { parse, stringify } from 'yaml'
import { Factory, shippedFor } from '../support/factory.ts'
import type { CheckEntry, Filled } from '../../src/core/report.ts'
import type { Task } from '../../src/core/task.ts'

/** A line as act prints it with `--json`. */
const line = (job: string, more: Record<string, unknown>) =>
  JSON.stringify({ job: `CI/${job}`, jobID: job.toLowerCase(), level: 'info', msg: '', time: '2026-01-01T00:00:00Z', ...more })

/** A job as act tells of it: its steps, each with how it went and what it printed, and how the job ended. */
const job = (name: string, steps: [string, 'success' | 'failure', string?][]) => [
  ...steps.flatMap(([step, result, output]) => [
    ...(output ? [line(name, { stage: 'Main', step, raw_output: true, msg: `${output}\n` })] : []),
    line(name, { stage: 'Main', step, stepResult: result }),
  ]),
  line(name, { jobResult: steps.some(([, result]) => result === 'failure') ? 'failure' : 'success' }),
]

const greet = (text: string) => `export const greet = name => \`${text}\`\n`

/** The shipped implement and verify stages, with a check between them. */
const line_ = (repositories: Record<string, string>) => {
  const definition = parse(shippedFor(repositories, ['implement', 'verify'])) as { stages: object[] }
  definition.stages.splice(1, 0, { id: 'check', title: { ja: '検査', en: 'Check' }, check: true })
  return stringify(definition, { lineWidth: 0 })
}

const FILES = {
  'greet.js': greet('Hello, ${name}'),
  '.github/workflows/ci.yml':
    "name: CI\non: pull_request\njobs:\n  lint:\n    runs-on: ubuntu-latest\n  tests:\n    runs-on: ${{ vars.RUNNER || 'big-runner-8' }}\n  mac:\n    runs-on: macos-15\n",
}

const CI = { workflows: ['.github/workflows/ci.yml'], runners: { 'big-runner-8': 'ghcr.io/acme/runner:22.04' }, vars: { NODE_ENV: 'test' } }

/**
 * A check stage that runs the repository's own CI: its workflows under act, in a container with a Docker of its
 * own, on a node that has a runtime for that. The stand-in for Docker starts nothing; what act would print is
 * what each test says.
 */
describe("a check stage that runs the repository's CI", () => {
  let factory: Factory

  const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
  const kinds = (id: string) => factory.stages(id).map(call => String(call.kind))
  const reviewed = async (request: string) =>
    factory.until((await factory.request('app', request)).id, task => task.status === 'review' || task.status === 'failed')
  const reports = (task: Task) =>
    factory
      .record(task.id)
      .filter(event => event.stage === 'check' && (event.data as { level?: string }).level === 'report')
      .map(event => {
        const [result, checks, elsewhere] = (event.data as { sections: Filled[] }).sections
        return {
          said: (result.value as { en: string }).en,
          rows: checks.value as CheckEntry[],
          elsewhere: (elsewhere.value as { en: string }[]).map(entry => entry.en),
        }
      })
  /** The calls of Docker that had to do with the container the CI runs in, each as its words. */
  const runs = (task: Task) =>
    factory
      .calls('docker')
      .map(call => call.args as string[])
      .filter(args => args.some(arg => arg.includes(`actor-${task.id}`.toLowerCase()) && arg.endsWith('-check')))

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': FILES },
      definition: line_({ app: 'acme/app' }),
      env: { ACTOR_TASK_RUNTIME: 'sysbox-runc' },
    })
    // The commands would fail: that they are not run is seen by the task going on.
    assert.equal((await post('/api/recipes/app', { checks: ['false'], ci: CI })).status, 200)
  })

  after(() => factory.stop())

  it('runs the workflows under act in a container of its own, with a Docker of its own and nothing to sign in with, and removes it', async () => {
    factory.claude([{ stage: 'implement', write: { 'greet.js': greet('Hello, ${name}!') } }])
    factory.ci({
      head: [
        [
          ...job('Lint', [['Lint', 'success']]),
          ...job('Tests', [['Run tests', 'success']]),
          line('Mac', { msg: '🚧  Skipping unsupported platform -- Try running with `-P macos-15=...`' }),
        ],
      ],
    })
    const task = await reviewed('End the greeting with a mark.')
    assert.equal(task.status, 'review')
    assert.deepEqual(kinds(task.id), ['implement', 'verify'])
    const [report] = reports(task)
    assert.match(report.said, /^All 2 checks passed/)
    assert.deepEqual(
      report.rows.map(row => [row.command, row.result]),
      [
        ['CI / Lint', 'passed'],
        ['CI / Tests', 'passed'],
      ],
    )
    assert.deepEqual(report.elsewhere, ['`CI / Mac`: a job for a runner this node cannot stand in for (macOS, Windows).'])
    const calls = runs(task)
    const started = calls.find(args => args[0] === 'run')!
    assert.ok(started.includes('--runtime=sysbox-runc') && started.includes(`actor.task=${task.id}`) && started.at(-1) === 'docker:29.10.1-dind')
    // Nothing of the node's is handed in but the copies made for the run, to read, and what is kept between runs.
    const mounts = started.flatMap((arg, at) => (arg === '-v' ? [started[at + 1]] : []))
    assert.equal(mounts.length, 3)
    assert.match(mounts[0], new RegExp(`/work/${task.id}/\\.check:.*/work/${task.id}/\\.check:ro$`))
    assert.deepEqual(mounts.slice(1), ['actor-check-acme-app-docker:/var/lib/docker', 'actor-check-acme-app-act:/actor-cache'])
    assert.ok(!started.some(arg => /TOKEN|SECRET|docker\.sock/i.test(arg)))
    const act = calls.find(args => args[0] === 'exec' && args.some(arg => arg.endsWith('/act')))!
    const after_ = (flag: string) => act.flatMap((arg, at) => (arg === flag ? [act[at + 1]] : []))
    assert.deepEqual(after_('-W'), ['.github/workflows/ci.yml'])
    // Every runner the workflow names has an image: the recipe's, or the usual one; a macOS runner has none.
    assert.deepEqual(after_('-P').sort(), ['big-runner-8=ghcr.io/acme/runner:22.04', 'ubuntu-latest=catthehacker/ubuntu:act-latest'])
    assert.ok(act.includes('pull_request') && act.includes('--json'))
    assert.ok(after_('--env').includes('GIT_CONFIG_VALUE_1=https://github.com/acme/app'))
    assert.equal(calls.at(-1)![0], 'rm')
    assert.ok(!factory.docker().containers.some(container => container.name.endsWith('-check')))
    // The copies made for the run are gone, and the work is where it was.
    assert.match(JSON.stringify((await factory.api(`/api/tasks/${task.id}/diff`)).body), /Hello, \$\{name\}!/)
  })

  it('sends the work back for a job that fails with the change and passes on the commit before it, and checks again', async () => {
    const broken = [
      ...job('Lint', [['Lint', 'success']]),
      ...job('Tests', [
        ['Checkout', 'success'],
        ['Run tests', 'failure', 'FAIL greet.test.js\n1 failed | 3 passed'],
      ]),
    ]
    const sound = [
      ...job('Lint', [['Lint', 'success']]),
      ...job('Tests', [
        ['Checkout', 'success'],
        ['Run tests', 'success'],
      ]),
    ]
    factory.ci({ head: [broken, sound], base: [sound] })
    factory.claude([
      { stage: 'implement', prompt: '# The checks failed', write: { 'greet.js': greet('Hi, ${name}') } },
      { stage: 'implement', write: { 'greet.js': greet('Hi ${name}') } },
    ])
    const task = await reviewed('Greet with Hi.')
    assert.equal(task.status, 'review')
    assert.deepEqual(kinds(task.id), ['implement', 'implement', 'verify'])
    const [first, second] = reports(task)
    assert.match(first.said, /^Checks that fail because of the change: 1\./)
    assert.deepEqual(
      first.rows.map(row => row.result),
      ['passed', 'failed'],
    )
    assert.match(
      (first.rows[1].detail as { en: string }).en,
      /^Its step "Run tests" failed\. It passes on the commit the task started from \(`[0-9a-f]{7}`\)\.\n\n```\nFAIL greet\.test\.js\n1 failed \| 3 passed\n```$/,
    )
    assert.match(second.said, /^All 2 checks passed/)
    const again = String(factory.stages(task.id)[1].prompt)
    assert.ok(again.includes('## `CI / Tests`\n\nIts step "Run tests" failed'))
    assert.ok(again.includes('1 failed | 3 passed'))
    // The commit before the work was run once, in a copy of its own.
    const copies = runs(task)
      .filter(args => args.some(arg => arg.endsWith('/act')))
      .map(args => args[args.indexOf('-w') + 1].split('/').at(-1))
    assert.deepEqual(copies, ['head', 'base', 'head'])
  })

  it('takes a workflow act cannot start for a failure of the change where the commit before it could be run, and has it mended', async () => {
    const sound = [...job('Lint', [['Lint', 'success']]), ...job('Tests', [['Run tests', 'success']])]
    factory.ci({
      head: [
        ['time="2026-01-01T00:00:00Z" level=info msg="Using docker host"', 'Error: workflow is not valid. `ci.yml`: Line: 4 Column 3: Unknown Property jbs'],
        sound,
      ],
      base: [sound],
    })
    factory.remote('acme/app').commit({ 'NOTES.md': 'Notes.\n' }, 'Add notes')
    factory.claude([
      { stage: 'implement', prompt: '# The checks failed', write: { '.github/workflows/ci.yml': FILES['.github/workflows/ci.yml'] } },
      { stage: 'implement', write: { '.github/workflows/ci.yml': FILES['.github/workflows/ci.yml'].replace('jobs:', 'jbs:') } },
    ])
    const task = await reviewed('Rename the jobs.')
    assert.equal(task.status, 'review')
    assert.deepEqual(kinds(task.id), ['implement', 'implement', 'verify'])
    const [first, second] = reports(task)
    assert.deepEqual(
      first.rows.map(row => [row.command, row.result]),
      [['.github/workflows/ci.yml', 'failed']],
    )
    assert.match(
      (first.rows[0].detail as { en: string }).en,
      /^It could not be started, or ended before it was through\. Nothing fails this way on the commit the task started from[\s\S]*Unknown Property jbs/,
    )
    assert.ok(String(factory.stages(task.id)[1].prompt).includes('Unknown Property jbs'))
    assert.match(second.said, /^All 2 checks passed/)
  })

  it('does not send the work back for a job that fails on the commit before it too, and does not run that commit twice', async () => {
    const broken = [...job('Lint', [['Lint', 'failure', 'greet.js: 1 problem']]), ...job('Tests', [['Run tests', 'success']])]
    factory.ci({ head: [broken], base: [broken] })
    // The repository has gone on since the tasks above: this one starts from a commit nothing is known of yet.
    factory.remote('acme/app').commit({ 'README.md': '# app\n' }, 'Add a README')
    factory.claude([{ stage: 'implement', write: { 'greet.js': greet('Hey, ${name}') } }])
    const first = await reviewed('Greet with Hey.')
    assert.deepEqual(kinds(first.id), ['implement', 'verify'])
    const [report] = reports(first)
    assert.match(report.said, /^No check fails because of the change/)
    assert.deepEqual(
      report.rows.map(row => row.result),
      ['known', 'passed'],
    )
    assert.match((report.rows[0].detail as { en: string }).en, /The same step fails on the commit the task started from/)
    // Another task from the same commit: what that commit comes to is known on the node.
    factory.claude([{ stage: 'implement', write: { 'greet.js': greet('Yo, ${name}') } }])
    const second = await reviewed('Greet with Yo.')
    assert.deepEqual(
      reports(second)[0].rows.map(row => row.result),
      ['known', 'passed'],
    )
    const copies = runs(second)
      .filter(args => args.some(arg => arg.endsWith('/act')))
      .map(args => args[args.indexOf('-w') + 1].split('/').at(-1))
    assert.deepEqual(copies, ['head'])
  })

  it('finds nothing to run in a repository that has no workflow, and goes on', async () => {
    factory.remote('acme/app').commit({ '.github/workflows/ci.yml': null }, 'Remove the CI')
    factory.claude([{ stage: 'implement', write: { 'greet.js': greet('Hello there, ${name}') } }])
    assert.equal((await post('/api/recipes/app', { checks: ['false'], ci: { workflows: [], runners: {}, vars: {} } })).status, 200)
    const task = await reviewed('Greet at more length.')
    assert.equal(task.status, 'review')
    assert.match(reports(task)[0].said, /has no check to run/)
    assert.ok(!runs(task).some(args => args.some(arg => arg.endsWith('/act'))))
  })
})

describe("a check stage on a node that cannot run a repository's CI", () => {
  let factory: Factory

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/app': FILES }, definition: line_({ app: 'acme/app' }) })
    assert.equal((await factory.api('/api/recipes/app', { method: 'POST', body: { checks: ['true'], ci: CI } })).status, 200)
  })

  after(() => factory.stop())

  it("runs the recipe's commands in its place, and says so", async () => {
    factory.claude([{ stage: 'implement', write: { 'greet.js': greet('Hello, ${name}!') } }])
    const task = await factory.until((await factory.request('app', 'End the greeting with a mark.')).id, 'review')
    assert.ok(factory.notes(task.id).some(note => note.startsWith("info check: This node cannot run the repository's CI")))
    const report = factory.record(task.id).find(event => event.stage === 'check' && (event.data as { level?: string }).level === 'report')!
    const [, checks] = (report.data as { sections: Filled[] }).sections
    assert.deepEqual(
      (checks.value as CheckEntry[]).map(row => [row.command, row.result]),
      [['true', 'passed']],
    )
    assert.ok(!factory.calls('docker').some(call => (call.args as string[]).some(arg => arg.endsWith('-check'))))
  })
})
