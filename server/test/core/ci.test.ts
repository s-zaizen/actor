import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { judge, labelsOf, reader } from '../../src/core/ci.ts'
import type { Job } from '../../src/core/ci.ts'

/** A line as act prints it with `--json`. */
const line = (job: string, at: string, more: Record<string, unknown> = {}) =>
  JSON.stringify({ dryrun: false, job, jobID: job.split('/')[1].toLowerCase(), level: 'info', msg: '', time: `2026-01-01T00:${at}Z`, ...more })

const step = (job: string, at: string, name: string, result: string, stage = 'Main') => line(job, at, { stage, step: name, stepResult: result })

const said = (job: string, at: string, name: string, text: string) => line(job, at, { stage: 'Main', step: name, raw_output: true, msg: text })

/** The jobs a run's lines tell of. */
const read = (lines: string[]) => {
  const run = reader()
  for (const text of lines) run.take(text)
  return run.jobs()
}

describe('reader', () => {
  it('makes the jobs of a run from the lines act prints, each with its steps, its time and how it ended', () => {
    const jobs = read([
      line('CI/Lint', '00:00', { msg: '⭐ Run Main Lint', stage: 'Main', step: 'Lint' }),
      step('CI/Lint', '00:20', 'Lint', 'success'),
      line('CI/Lint', '00:21', { jobResult: 'success', msg: '🏁  Job succeeded' }),
      line('CI/Unit tests', '00:00', { stage: 'Pre', step: 'actions/setup-node@v6', stepResult: 'success' }),
      step('CI/Unit tests', '00:05', 'actions/checkout@v6', 'success'),
      said('CI/Unit tests', '01:40', 'Run unit tests', ' \x1b[31mFAIL\x1b[0m  src/theme.test.js\n'),
      said('CI/Unit tests', '01:41', 'Run unit tests', 'Tests  1 failed | 411 passed\n\n'),
      step('CI/Unit tests', '01:51', 'Run unit tests', 'failure'),
      step('CI/Unit tests', '01:51', 'Upload the report', 'skipped'),
      line('CI/Unit tests', '01:52', { stage: 'Post', step: 'actions/setup-node@v6', stepResult: 'success' }),
      line('CI/Unit tests', '01:52', { jobResult: 'failure', msg: '🏁  Job failed' }),
      "Error: Job 'Unit tests' failed",
    ])
    assert.deepEqual(
      jobs.map(job => [job.name, job.result, job.seconds]),
      [
        ['CI / Lint', 'passed', 21],
        ['CI / Unit tests', 'failed', 112],
      ],
    )
    assert.deepEqual(
      jobs[1].steps.map(entry => [entry.name, entry.result]),
      [
        ['Pre actions/setup-node@v6', 'success'],
        ['actions/checkout@v6', 'success'],
        ['Run unit tests', 'failure'],
        ['Upload the report', 'skipped'],
        ['Post actions/setup-node@v6', 'success'],
      ],
    )
    // What a step printed, without a terminal's colours and without its empty lines.
    assert.deepEqual(jobs[1].steps[2].output, [' FAIL  src/theme.test.js', 'Tests  1 failed | 411 passed'])
  })

  it('keeps the end of what a step printed, tells a job for a runner it has no image for, and one the run ended under', () => {
    const jobs = read([
      ...Array.from({ length: 80 }, (_, index) => said('CI/Build', '00:01', 'Build', `line ${index + 1}\n`)),
      line('CI/E2E (macOS)', '00:00', { msg: '🚧  Skipping unsupported platform -- Try running with `-P macos-latest=...`' }),
    ])
    assert.deepEqual([jobs[0].result, jobs[0].steps[0].output.length, jobs[0].steps[0].output.at(-1)], ['unfinished', 60, 'line 80'])
    assert.deepEqual([jobs[1].name, jobs[1].result], ['CI / E2E (macOS)', 'unsupported'])
  })
})

describe('judge', () => {
  const job = (name: string, result: Job['result'], steps: [string, 'success' | 'failure' | 'skipped', string?][] = []): Job => ({
    name,
    result,
    seconds: 30,
    steps: steps.map(([title, went, output]) => ({ name: title, result: went, output: output ? [output] : [] })),
  })
  const tests = job('CI / Tests', 'failed', [
    ['Checkout', 'success'],
    ['Run tests', 'failure', '1 failed'],
  ])

  it('lays a failure at the change where the job passes without it, or where there is nothing to hold it against', () => {
    const expected = { name: 'CI / Tests', result: 'failed', seconds: 30, step: 'Run tests', output: '1 failed' }
    assert.deepEqual(judge([tests], [job('CI / Tests', 'passed')]).rows, [{ ...expected, there: 'passed' }])
    // Not held against anything, and held against a commit that has no such job: the change brought the job with it.
    assert.deepEqual(judge([tests]).rows, [expected])
    assert.deepEqual(judge([tests], []).rows, [{ ...expected, there: 'absent' }])
  })

  it('lays a failure at the change where the step that fails passed without it, though the job failed there too', () => {
    const there = job('CI / Tests', 'failed', [
      ['Checkout', 'success'],
      ['Run tests', 'success'],
      ['Report', 'failure'],
    ])
    assert.equal(judge([tests], [there]).rows[0].result, 'failed')
  })

  it('does not lay at the change a step that fails without it, nor one nobody saw without it', () => {
    const same = job('CI / Tests', 'failed', [
      ['Checkout', 'success'],
      ['Run tests', 'failure'],
    ])
    assert.deepEqual(judge([tests], [same]).rows, [{ name: 'CI / Tests', result: 'known', seconds: 30, step: 'Run tests', output: '1 failed', there: 'same' }])
    const earlier = job('CI / Tests', 'failed', [['Checkout', 'failure']])
    assert.deepEqual(
      judge([tests], [earlier]).rows.map(row => [row.result, row.there]),
      [['known', 'earlier']],
    )
  })

  it('reports a job that passed as it is, and sets apart the ones act could not run', () => {
    const judged = judge([job('CI / Lint', 'passed'), job('CI / E2E (macOS)', 'unsupported'), tests], [])
    assert.deepEqual(
      judged.rows.map(row => [row.name, row.result]),
      [
        ['CI / Lint', 'passed'],
        ['CI / Tests', 'failed'],
      ],
    )
    assert.deepEqual(judged.unsupported, ['CI / E2E (macOS)'])
  })

  it('takes a job the run ended under for failed, at the step it was in', () => {
    const cut = job('CI / Build', 'unfinished', [
      ['Checkout', 'success'],
      ['Build', 'success'],
    ])
    cut.steps[1].result = undefined
    assert.deepEqual(
      judge([cut], [job('CI / Build', 'passed')]).rows.map(row => [row.result, row.step]),
      [['failed', 'Build']],
    )
  })
})

describe('labelsOf', () => {
  it("finds the runners a workflow names: written outright, in a list, and in an expression's words and variables", () => {
    const workflow = [
      'jobs:',
      '  lint:',
      '    runs-on: ubuntu-latest',
      '  test:',
      "    runs-on: ${{ inputs.runner || vars.TEST_RUNNER || 'big-runner-8' }} # the large ones",
      '  build:',
      '    runs-on: [self-hosted, linux, "arm64"]',
      '  mac:',
      '    runs-on: macos-15',
      '  win:',
      "    runs-on: ${{ matrix.os == 'windows-latest' && 'windows-latest' || 'ubuntu-24.04' }}",
    ].join('\n')
    assert.deepEqual(labelsOf(workflow, { TEST_RUNNER: 'own-runner' }), [
      'ubuntu-latest',
      'big-runner-8',
      'own-runner',
      'self-hosted',
      'linux',
      'arm64',
      'ubuntu-24.04',
    ])
    assert.deepEqual(labelsOf(workflow), ['ubuntu-latest', 'big-runner-8', 'self-hosted', 'linux', 'arm64', 'ubuntu-24.04'])
  })
})
