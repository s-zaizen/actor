import { DATA } from '../support/data.ts'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import type { Upstream } from '../../src/core/protocol.ts'
import type { Recipe } from '../../src/core/recipe.ts'
import type { Filled } from '../../src/core/report.ts'
import type { Task } from '../../src/core/task.ts'
import {
  begin,
  carried,
  conclude,
  current,
  emit,
  filled,
  getTask,
  limits,
  network,
  note,
  pool,
  progress,
  projectName,
  recipeNow,
  saveRecipe,
  serviceOf,
  serviceUnit,
  serviceUnits,
  set,
  workDir,
} from '../../src/node/job.ts'

/** A task as a job brings it. */
const task = (id: string, repo = 'app'): Task => ({
  id,
  title: 'Fix the total',
  prompt: 'The total on the invoice is wrong.',
  repo,
  status: 'running',
  stage: 'plan',
  branch: `actor/${id}`,
  base_sha: null,
  session_id: null,
  summary: null,
  pr_url: null,
  pr_state: null,
  pr_title: null,
  pr_body: null,
  pr_branch: null,
  error: null,
  cost_usd: 0,
  node: 'first',
  attachments: null,
  hold: null,
  model: null,
  effort: null,
  gates: null,
  repeats: null,
  start_sha: null,
  goal: null,
  role: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
})

/** A recipe as a job brings it. */
const recipe = (setup: string[]): Recipe => ({
  services: [],
  env: {},
  install: [],
  setup,
  checks: ['npm test'],
  caches: [],
  secrets: [],
  missing: [],
  known: [],
  notes: '',
  source: 'agent',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

/** Takes up a job, and answers the list its messages to the server arrive in. */
function take(job?: Task, run?: Parameters<typeof begin>[2]): Upstream[] {
  const sent: Upstream[] = []
  begin(message => sent.push(message), job, run)
  return sent
}

const resources = { cpus: 2, memory: 8 }

describe('begin', () => {
  it('sends what the job finds out to the function it is given, and keeps the task the job is about', () => {
    const sent = take(task('t-begin'))
    assert.equal(current?.id, 't-begin')
    note('t-begin', 'prepare', 'Cloning')
    assert.deepEqual(sent, [{ type: 'event', stage: 'prepare', data: { type: 'actor', level: 'info', text: 'Cloning' } }])
  })

  it('keeps no task for a job about none, such as asking how the node is', () => {
    take()
    assert.equal(current, undefined)
    assert.equal(getTask('t-begin'), undefined)
  })

  it('takes for a run what the task may use, the recipe as it stands and the values entered for its repository', () => {
    const kept = recipe(['npm ci'])
    take(task('t-run'), { recipe: kept, resources, env: { API_KEY: 'k1' } })
    assert.equal(recipeNow, kept)
    assert.deepEqual(limits, resources)
    assert.equal(pool, undefined)
    assert.equal(filled(task('t-run'), '${API_KEY}'), 'k1')
  })

  it("takes the node's pool only together with the most one container may hold in it", () => {
    take(task('t-pool'), { resources, pool: 'actor.slice', ceiling: 12, env: {} })
    assert.deepEqual(pool, { parent: 'actor.slice', ceiling: 12 })
    take(task('t-pool-half'), { resources, pool: 'actor.slice', env: {} })
    assert.equal(pool, undefined)
  })
})

describe('set', () => {
  it('changes the task as the job sees it, and sends the change with the diff, which only the server keeps', () => {
    const sent = take(task('t-set'))
    const changed = set('t-set', { status: 'review', stage: 'verify', diff: 'diff --git a/total.ts b/total.ts' })
    assert.deepEqual(changed, { ...task('t-set'), status: 'review', stage: 'verify' })
    assert.equal(current, changed)
    assert.equal(getTask('t-set'), changed)
    assert.deepEqual(sent, [{ type: 'task', patch: { status: 'review', stage: 'verify', diff: 'diff --git a/total.ts b/total.ts' } }])
  })

  it('builds each change on the ones before it', () => {
    take(task('t-set-twice'))
    set('t-set-twice', { status: 'review' })
    set('t-set-twice', { summary: 'Fixed the total.' })
    assert.deepEqual(current, { ...task('t-set-twice'), status: 'review', summary: 'Fixed the total.' })
  })
})

describe('emit, note and conclude', () => {
  it("send what Claude Code did, actor's notes and a step's closing report as events of their stage", () => {
    const sent = take(task('t-events'))
    const sections: Filled[] = [{ title: { ja: '概要', en: 'Summary' }, type: 'text', value: 'Fixed the total.' }]
    emit('t-events', 'plan', { type: 'assistant', message: { content: [] } })
    note('t-events', null, { ja: '止めました。', en: 'Stopped.' }, 'error')
    conclude('t-events', 'plan', { ja: '計画', en: 'Plan' }, sections)
    assert.deepEqual(sent, [
      { type: 'event', stage: 'plan', data: { type: 'assistant', message: { content: [] } } },
      { type: 'event', stage: null, data: { type: 'actor', level: 'error', text: { ja: '止めました。', en: 'Stopped.' } } },
      { type: 'event', stage: 'plan', data: { type: 'actor', level: 'report', text: { ja: '計画', en: 'Plan' }, sections } },
    ])
  })
})

describe('saveRecipe', () => {
  it('makes the recipe the one the job works from, and sends it to the server, which keeps it', () => {
    const sent = take(task('t-recipe'))
    const corrected = recipe(['npm ci', 'npm run build'])
    assert.equal(saveRecipe(corrected), corrected)
    assert.equal(recipeNow, corrected)
    assert.deepEqual(sent, [{ type: 'recipe', recipe: corrected }])
  })
})

describe('carried', () => {
  it("names each of the operator's values apart from the variables the devcontainer CLI itself runs with", () => {
    assert.equal(carried('API_KEY'), 'ACTOR_ENV_API_KEY')
    assert.equal(carried('PATH'), 'ACTOR_ENV_PATH')
  })
})

describe('filled', () => {
  it("fills in the operator's values by name, and leaves a name it has no value for as it is", () => {
    take(task('t-fill'), { resources, env: { DB_PASSWORD: 'hunter2', API_KEY: 'k1' } })
    assert.equal(filled(task('t-fill'), 'postgres://app:${DB_PASSWORD}@db:5432/app?key=${API_KEY}'), 'postgres://app:hunter2@db:5432/app?key=k1')
    assert.equal(filled(task('t-fill'), '${MISSING} and $API_KEY'), '${MISSING} and $API_KEY')
  })

  it('takes the values of its own task only', () => {
    take(task('t-fill-own'), { resources, env: { API_KEY: 'k1' } })
    assert.equal(filled(task('t-fill-other'), '${API_KEY}'), '${API_KEY}')
  })

  it('puts a value in as it is, dollar signs and all', () => {
    take(task('t-fill-dollar'), { resources, env: { PASSWORD: 'a$&b$1' } })
    assert.equal(filled(task('t-fill-dollar'), '${PASSWORD}'), 'a$&b$1')
  })
})

describe('progress', () => {
  // The page is told at most one new line each half second. Each test runs on a clock of its own, a minute after the
  // last one's, so that nothing waits and what one test said does not hold back the next.
  let clock = Date.now()
  beforeEach(() => mock.timers.enable({ apis: ['Date'], now: (clock += 60_000) }))
  afterEach(() => mock.timers.reset())

  /** What the page was told, line by line. */
  const shown = (sent: Upstream[]) => sent.map(message => (message.type === 'progress' ? message.text : message.type))

  it("says the last line of a terminal's output that says something, without its colours and cursor moves", () => {
    const sent = take()
    progress('\x1b[32mStep 1/2\x1b[0m\r\n\x1b[2K\x1b[1GStep 2/2: building   \r\n\x1b[?25h\n')
    assert.deepEqual(shown(sent), ['Step 2/2: building'])
  })

  it('cuts a long line to 240 characters', () => {
    const sent = take()
    progress(`${'x'.repeat(300)}\n`)
    assert.deepEqual(shown(sent), ['x'.repeat(240)])
  })

  it('does not say the same line again, however much later', () => {
    const sent = take()
    progress('Building')
    mock.timers.tick(10_000)
    progress('\x1b[1mBuilding\x1b[0m\n')
    assert.deepEqual(shown(sent), ['Building'])
  })

  it('says at most one new line each half second', () => {
    const sent = take()
    progress('Step 1')
    mock.timers.tick(499)
    progress('Step 2')
    mock.timers.tick(1)
    progress('Step 3')
    assert.deepEqual(shown(sent), ['Step 1', 'Step 3'])
  })

  it('says at once, and once, that nothing is happening any more', () => {
    const sent = take()
    progress('Pulling the image')
    progress('')
    progress('\x1b[0m\r\n')
    assert.deepEqual(shown(sent), ['Pulling the image', ''])
  })
})

describe('workDir', () => {
  it("keeps a task's checkout in a folder of the task's own in the data folder, with its services' checkouts beside it", () => {
    const own = task('tm4x2k')
    assert.equal(workDir(own), join(DATA, 'work', 'tm4x2k', 'app'))
    assert.equal(workDir(serviceUnit(own, { name: 'api', repository: 'owner/api', command: 'npm start' })), join(DATA, 'work', 'tm4x2k', 'svc-api'))
  })
})

describe('network', () => {
  it('is named after the task, in lower case', () => {
    assert.equal(network(task('tm4x2k')), 'actor-tm4x2k')
    assert.equal(network(task('T1')), 'actor-t1')
  })
})

describe('projectName', () => {
  it('names a Compose project the way Compose allows: lower case, with - for anything else', () => {
    assert.equal(projectName(task('t1', 'My.App')), 'actor-t1-my-app')
  })

  it("starts with the task's name, by which every container of the task is found", () => {
    const own = task('tm4x2k')
    for (const unit of [own, serviceUnit(own, { name: 'api', repository: 'owner/api', command: 'npm start' })]) {
      assert.ok(projectName(unit).startsWith(`${network(own)}-`), projectName(unit))
    }
  })
})

describe('serviceUnit, serviceOf and serviceUnits', () => {
  it("handle a service started from a repository as a checkout of the task, and tell it from the task's own", () => {
    const own = task('t-units')
    const unit = serviceUnit(own, { name: 'api', repository: 'owner/api', command: 'npm start' })
    assert.deepEqual(unit, { ...own, repo: 'svc-api' })
    assert.equal(serviceOf(unit), 'api')
    assert.equal(serviceOf(own), undefined)
  })

  it("find the services' checkouts among the folders of a task's work", () => {
    const own = task('t-units')
    const units = serviceUnits(own, ['app', 'svc-db', '.environment-app', 'svc-api', '.environment-svc-api', '.rested'])
    assert.deepEqual(units.map(serviceOf), ['db', 'api'])
    assert.ok(units.every(unit => unit.id === own.id))
  })
})
