import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Step } from '../support/standins/claude.ts'
import type { Localized } from '../../src/core/i18n.ts'
import type { Task } from '../../src/core/task.ts'

/** A goal as `/api/goals` lists it. */
interface Listed {
  id: string
  title: string
  status: 'active' | 'waiting' | 'done' | 'stopped'
  reason: Localized | null
  conditions: number
  rounds: number[]
  planned: number
  queued: { title: string; after: string[] }[]
}

type Result = 'passed' | 'failed' | 'skipped'

/** One run of a goal as the stand-in hands it in: how each condition stands, and the tasks asked for. */
const round = (conditions: [string, Result][], tasks: string[]): Step => ({
  stage: 'factory',
  times: 1,
  answer: {
    factory: { goal: 'Said by the stand-in.', conditions: conditions.map(([command, result]) => ({ command, result, detail: 'Seen.' })), tasks, blocked: [] },
  },
})

const english = (text: Localized | null) => (text === null ? '' : typeof text === 'string' ? text : text.en)

/**
 * A goal run by the factory itself: its own run settles the conditions and asks for tasks, the tasks are carried
 * out side by side and land one after another, and the goal is looked at again until every condition holds or
 * something stops it.
 */
describe('a goal', () => {
  let factory: Factory

  /** Set where a goal stops as the settings page does, over how that is set now; with `design`, whether the design template is given. */
  async function set(patch: { limits?: Record<string, number>; design?: boolean }): Promise<void> {
    const config = (await factory.api<any>('/api/config')).body
    const automatic = { limits: { ...config.automatic.limits, ...patch.limits } }
    const saved = await factory.api('/api/factory', {
      body: { repositories: config.repositories, model: config.model, stages: config.stages, automatic, design: patch.design },
    })
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
  }

  const goalOf = async (id: string) => (await factory.api<Listed[]>('/api/goals')).body.find(goal => goal.id === id)!

  /** A goal is several tasks one after another: it is given three times as long as one task, and more on the slower machines that run the checks. */
  const LONG = (process.env.CI ? 4 : 1) * 90_000

  const untilGoal = (id: string, reached: Listed['status'] | ((goal: Listed) => boolean)) =>
    factory.eventually(
      async () => {
        const goal = await goalOf(id)
        return (typeof reached === 'function' ? reached(goal) : goal.status === reached) && goal
      },
      `the goal ${id} to be ${typeof reached === 'function' ? 'as expected' : reached}`,
      LONG,
    )

  /** A goal's tasks, its own runs among them, oldest first. */
  const parts = async (id: string) =>
    (await factory.api<Task[]>('/api/tasks')).body.filter(task => task.goal === id).sort((one, other) => (one.id < other.id ? -1 : 1))

  /** Wait for a goal to have its `count`th task, and for that task to be as `reached` says. */
  const part = async (id: string, count: number, reached: Parameters<Factory['until']>[1]) => {
    const task = await factory.eventually(async () => (await parts(id))[count - 1], `the goal ${id} to have ${count} tasks`)
    return factory.until(task.id, reached)
  }

  const start = async (repo: string, prompt: string) => (await factory.request(repo, prompt, { goal: 'new' })).goal!

  before(async () => {
    factory = await Factory.start({
      repositories: {
        'acme/loop': { 'README.md': '# loop\n' },
        'acme/moved': { 'greet.js': "export const greet = () => 'Hello'\n" },
        'acme/apart': { 'greet.js': "export const greet = () => 'Hello'\n" },
        'acme/overtaken': { 'greet.js': "export const greet = () => 'Hello'\n" },
        'acme/checks': { 'README.md': '# checks\n' },
        'acme/modes': { 'README.md': '# modes\n' },
        'acme/limits': { 'README.md': '# limits\n' },
        'acme/halt': { 'README.md': '# halt\n' },
        'acme/again': { 'README.md': '# again\n' },
        'acme/halted': { 'README.md': '# halted\n' },
        'acme/stuck': { 'README.md': '# stuck\n' },
        'acme/odd': { 'README.md': '# odd\n' },
      },
      // A pull request without checks is merged at once here; a real one is given a minute to show that it has some.
      // What failed is tried again at once; a real factory waits half a minute for what stood in the way to pass.
      env: { ACTOR_MERGE_SETTLE_SECONDS: '0', ACTOR_RETRY_SECONDS: '0' },
    })
    await set({ limits: { parallel: 2 } })
  })

  after(() => factory.stop())

  it('is carried through by the factory: conditions, tasks side by side and in their order, merges one on another, and a second look that ends it', async () => {
    const remote = factory.remote('acme/loop')
    factory.claude([
      round(
        [
          ['C1: greet.js greets in English | check: node -e "import(\'./greet.js\')"', 'failed'],
          ['C2: hola.js greets in Spanish | check: node -e "import(\'./hola.js\')"', 'failed'],
        ],
        [
          'T1 | Greet in English | after: none\nAdd greet.js that exports greet.',
          'T2 | Greet in Spanish | after: none\nAdd hola.js that exports hola.',
          'T3 | One index | after: T1, T2\nAdd index.js that exports both.',
        ],
      ),
      // Only a task's first stage is told its request: the two that work side by side each take one of the two files, whichever asks first.
      { stage: 'implement', times: 1, write: { 'greet.js': "export const greet = () => 'Hello'\n" } },
      { stage: 'implement', times: 1, write: { 'hola.js': "export const hola = () => 'Hola'\n" } },
      { stage: 'implement', write: { 'index.js': "export * from './greet.js'\nexport * from './hola.js'\n" } },
      round(
        [
          ['C1: greet.js greets in English', 'passed'],
          ['C2: hola.js greets in Spanish', 'passed'],
        ],
        [],
      ),
    ])
    // The design template is given once it is turned on.
    await set({ design: true })
    const id = await start('loop', 'Greet in two languages.\n\nEnglish and Spanish.')
    const goal = await untilGoal(id, 'done')
    assert.deepEqual([goal.conditions, goal.rounds, goal.reason], [2, [0, 2], null])

    const [first, english1, spanish, index, second, ...more] = await parts(id)
    assert.deepEqual(more, [])
    // Its own runs change nothing and open no pull request; they are named after the goal.
    assert.deepEqual(
      [first, second].map(run => [run.role, run.title, run.status, run.pr_url]),
      [
        ['factory', 'Greet in two languages. #1', 'done', null],
        ['factory', 'Greet in two languages. #2', 'done', null],
      ],
    )
    assert.deepEqual(
      [english1, spanish, index].map(task => [task.title, task.role, task.status, task.pr_state, task.gates, task.hold]),
      [
        ['Greet in English', null, 'done', 'merged', 'off', null],
        ['Greet in Spanish', null, 'done', 'merged', 'off', null],
        ['One index', null, 'done', 'merged', 'off', null],
      ],
    )
    // What the tasks made is on the base branch, and their pull requests were made ready and merged.
    assert.equal(remote.read('main', 'index.js'), "export * from './greet.js'\nexport * from './hola.js'\n")
    assert.equal(remote.read('main', 'greet.js'), "export const greet = () => 'Hello'\n")
    assert.equal(remote.read('main', 'hola.js'), "export const hola = () => 'Hola'\n")
    assert.deepEqual(
      factory.pulls().map(pull => [pull.state, pull.draft]),
      [
        ['MERGED', false],
        ['MERGED', false],
        ['MERGED', false],
      ],
    )
    assert.deepEqual(remote.branches(), ['main'])
    // The two without an order started from the same commit; the one after them, from what both had made.
    assert.equal(english1.base_sha, spanish.base_sha)
    assert.equal(index.base_sha, remote.head('main~1'))
    // The second of the two to land took the first's change in before its pull request was opened.
    const tookIn = [english1, spanish].filter(task => factory.notes(task.id).some(note => note.includes('Merged what main got in the meantime')))
    assert.equal(tookIn.length, 1)
    for (const task of [english1, spanish, index]) {
      const notes = factory.notes(task.id).join('\n')
      assert.match(notes, /The factory approved it/)
      assert.match(notes, /The factory merged the pull request/)
    }
    // A task is told what it is a part of, and the second run what was settled and what has happened since.
    assert.match(
      index.prompt,
      /^Add index\.js that exports both\.\n\n---\n\nThis task is one part of a larger goal: Greet in two languages\.\n[^]*- C1: greet\.js greets in English \| check: /,
    )
    // Each task is given the factory's design template after its request; the goal's own run, before the goal in its instructions.
    assert.match(index.prompt, /\n\n---\n\nThe factory's design template is below\. [^\n]+\n\n````markdown\n# Design\n[^]*\n## Check\n[^]*\n````$/)
    const told = String(factory.stages(first.id).find(call => call.kind === 'factory')!.prompt)
    assert.match(
      told,
      /\n# The factory's design template\n\nFor a goal with screens a person uses, and only for such a goal\. [^\n]+\n\n````markdown\n# Design\n[^]*\n````\n\n# The goal\n\n/,
    )
    // The instructions still end with the goal: the template stands before it.
    assert.ok(told.indexOf('# The goal') > told.indexOf("# The factory's design template"))
    assert.match(told.slice(told.indexOf('# The goal')), /Greet in two languages\./)
    assert.doesNotMatch(told.slice(told.indexOf('# The goal')), /# Design/)
    assert.doesNotMatch(first.prompt, /design template/)
    await set({ design: false })
    assert.match(second.prompt, /^Greet in two languages\.\n\nEnglish and Spanish\.\n\n## Round 2\n/)
    assert.match(second.prompt, /- C2: hola\.js greets in Spanish \| check: [^\n]+\n\n### How they stood in the last round\n\n- C1: failed\n- C2: failed\n/)
    assert.match(second.prompt, /- Greet in English: merged \(https:\/\/github\.com\/acme\/loop\/pull\/\d\)\n/)
  })

  it('has a task whose changes no longer merge with the base branch mend that itself, and then merges it', async () => {
    const remote = factory.remote('acme/moved')
    factory.claude([
      round([['C1: greet says hey | check: read greet.js', 'failed']], ['T1 | Say hey | after: none\nChange the greeting to Hey.']),
      { stage: 'implement', times: 1, write: { 'greet.js': "export const greet = () => 'Hey'\n" }, hold: 'moved' },
    ])
    const id = await start('moved', 'Say hey.')
    const task = await part(id, 2, found => found.base_sha !== null)
    await factory.eventually(() => factory.stages(task.id).some(call => call.kind === 'implement'), 'the task to be at work')
    // The design template is off unless it is turned on: this task was given none.
    assert.doesNotMatch(task.prompt, /design template/)
    // Somebody changes the same line on the base branch while the task works.
    const theirs = remote.commit({ 'greet.js': "export const greet = () => 'Hi'\n" }, 'Say hi')
    factory.claude([
      // Sent back, the task puts its change on top of theirs, as a rebase would.
      {
        stage: 'implement',
        prompt: 'has moved',
        write: { 'greet.js': "export const greet = () => 'Hey, hi'\n", [`.git/refs/heads/${task.branch}`]: `${theirs}\n` },
      },
      round([['C1: greet says hey', 'passed']], []),
    ])
    factory.release('moved')
    await untilGoal(id, 'done')
    assert.equal(remote.read('main', 'greet.js'), "export const greet = () => 'Hey, hi'\n")
    assert.deepEqual(remote.git('log', '--format=%s', 'main').trim().split('\n').slice(1), ['Say hi', 'First commit'])
    const notes = factory.notes(task.id)
    // That the base moved is said as what happened, not as an error: the factory deals with it.
    assert.ok(notes.some(note => note.startsWith('info publish: The base branch has moved')))
    assert.ok(!notes.some(note => note.startsWith('error ')))
    assert.ok(notes.some(note => note.includes('The factory sends it back: The base branch moved, and the changes do not merge as they are.')))
    // What it was sent back with says how to mend it.
    const sentBack = notes.filter(note => note.startsWith('feedback '))
    assert.equal(sentBack.length, 1)
    assert.match(sentBack[0], /git merge origin\/main[^]*\n\nCONFLICT: greet\.js$/)
    assert.equal(factory.pulls().filter(pull => pull.repo === 'acme/moved').length, 1)
  })

  it('does not hold a base that moved against how often a task may be sent back to do its work again', async () => {
    await set({ limits: { task_reworks: 1 } })
    const remote = factory.remote('acme/apart')
    factory.claude([
      round([['C1: greet says hey | check: read greet.js', 'failed']], ['T1 | Say hey | after: none\nChange the greeting to Hey.']),
      { stage: 'implement', times: 1, write: { 'greet.js': "export const greet = () => 'Hey'\n" }, hold: 'apart' },
    ])
    const id = await start('apart', 'Say hey.')
    const task = await part(id, 2, found => found.base_sha !== null)
    await factory.eventually(() => factory.stages(task.id).some(call => call.kind === 'implement'), 'the task to be at work')
    const theirs = remote.commit({ 'greet.js': "export const greet = () => 'Hi'\n" }, 'Say hi')
    // What the task meets from here on, in place of what was said before: a check of its own that fails once, and the base that has moved.
    factory.claude([
      { stage: 'verify', times: 1, answer: { verify: { checks: [{ command: 'npm test', result: 'failed', detail: 'One test fails.' }] } } },
      // Sent back for its check, it does its work again; sent back for the base, it puts its change on top of theirs.
      { stage: 'implement', times: 1, prompt: 'These checks failed', write: { 'greet.js': "export const greet = () => 'Hey!'\n" } },
      {
        stage: 'implement',
        prompt: 'has moved',
        write: { 'greet.js': "export const greet = () => 'Hey, hi'\n", [`.git/refs/heads/${task.branch}`]: `${theirs}\n` },
      },
      round([['C1: greet says hey', 'passed']], []),
    ])
    factory.release('apart')
    await untilGoal(id, 'done')
    const notes = factory.notes(task.id)
    // Once for its check, which is all the settings allow, and once more for the base, which is counted apart.
    assert.equal(notes.filter(note => note.startsWith('feedback ')).length, 2)
    assert.ok(notes.some(note => note.includes('The factory sends it back: Checks failed (npm test).')))
    assert.ok(notes.some(note => note.includes('The factory sends it back: The base branch moved, and the changes do not merge as they are.')))
    assert.ok(!notes.some(note => note.includes('left to you')))
    assert.equal(remote.read('main', 'greet.js'), "export const greet = () => 'Hey, hi'\n")
    await set({ limits: { task_reworks: 3 } })
  })

  it('opens no other pull request while a task takes the base in, so that none is sent back for every task that overtook it', async () => {
    await set({ limits: { parallel: 3 } })
    const remote = factory.remote('acme/overtaken')
    factory.claude([
      round(
        [['C1: three changes | check: ls', 'failed']],
        ['T1 | One | after: none\nChange the greeting.', 'T2 | Two | after: none\nChange the greeting too.', 'T3 | Three | after: none\nAdd c.js.'],
      ),
      // The first to ask changes the greeting and goes through. The second changes it as well, and the third adds a file: both wait here.
      { stage: 'implement', times: 1, write: { 'greet.js': "export const greet = () => 'A'\n" } },
      { stage: 'implement', times: 1, write: { 'greet.js': "export const greet = () => 'B'\n", 'b.js': 'export const b = 1\n' }, hold: 'second' },
      { stage: 'implement', times: 1, write: { 'c.js': 'export const c = 1\n' }, hold: 'third' },
      // Sent back for the base, the second takes the greeting as the first left it, and waits here while it does.
      { stage: 'implement', times: 1, prompt: 'has moved', write: { 'greet.js': "export const greet = () => 'A'\n" }, hold: 'mend' },
      round([['C1: three changes', 'passed']], []),
    ])
    const id = await start('overtaken', 'Three changes.')
    const tasks = async () => (await parts(id)).filter(task => !task.role)
    await factory.eventually(async () => (await tasks()).some(task => task.pr_state === 'merged'), 'the first to be merged')
    factory.release('second')
    const second = await factory.eventually(
      async () => (await tasks()).find(task => factory.notes(task.id).some(note => note.startsWith('feedback '))),
      'the second to be sent back for the base',
    )
    factory.release('third')
    const third = await factory.eventually(
      async () => (await tasks()).find(task => task.id !== second.id && task.status === 'review'),
      'the third to wait for its review',
    )
    // A task that changes has its goal looked at: the factory has seen the third in its review by now, and has left it there.
    await new Promise(resolve => setTimeout(resolve, 1500))
    assert.equal((await factory.task(third.id)).status, 'review')
    assert.ok(!factory.notes(third.id).some(note => note.includes('The factory approved it')))
    factory.release('mend')
    await untilGoal(id, 'done')
    // Each was sent back at most once: the second for the first's change, the third not at all.
    assert.equal(factory.notes(second.id).filter(note => note.startsWith('feedback ')).length, 1)
    assert.equal(factory.notes(third.id).filter(note => note.startsWith('feedback ')).length, 0)
    assert.deepEqual(
      [remote.read('main', 'greet.js'), remote.read('main', 'b.js'), remote.read('main', 'c.js')],
      ["export const greet = () => 'A'\n", 'export const b = 1\n', 'export const c = 1\n'],
    )
    await set({ limits: { parallel: 2 } })
  })

  it('sends a task back whose checks failed, lists what waits its turn, and approves whatever a task changed and however much', async () => {
    const large = Array.from({ length: 1500 }, (_, line) => `export const line${line} = ${line}`).join('\n')
    factory.claude([
      round(
        [['C1: a check | check: run it', 'failed']],
        ['T1 | Add a check | after: none\nAdd check.js.', 'T2 | Add a dependency | after: T1\nAdd left-pad to package.json, a migration and the lines.'],
      ),
      { stage: 'implement', times: 1, write: { 'check.js': 'export const ok = true\n' } },
      { stage: 'verify', times: 1, answer: { verify: { checks: [{ command: 'npm test', result: 'failed', detail: 'One test fails.' }] } } },
      // Sent back, it mends the check; it waits here until the goal has been looked at.
      { stage: 'implement', times: 1, prompt: 'These checks failed', write: { 'check.js': 'export const ok = 1 === 1\n' }, hold: 'sent-back' },
      // A change of every kind a person might want to see, and a large one: it goes through like any other.
      {
        stage: 'implement',
        write: {
          'package.json': '{ "dependencies": { "left-pad": "1.3.0" } }\n',
          'db/migrations/0001_add.sql': 'create table greetings (id integer);\n',
          '.github/workflows/ci.yml': 'on: push\n',
          'src/auth/session.js': 'export const session = {}\n',
          'src/lines.js': `${large}\n`,
        },
      },
      round([['C1: a check', 'passed']], []),
    ])
    const id = await start('checks', 'Check it.')
    const check = await part(id, 2, found => found.status === 'running' && factory.notes(found.id).some(note => note.startsWith('feedback ')))
    const sent = factory.notes(check.id)
    assert.ok(sent.some(note => note.includes('The factory sends it back: Checks failed (npm test).')))
    assert.ok(sent.some(note => note.startsWith('feedback ') && note.includes('These checks failed in your last report: npm test.')))
    // What was asked for and has not started is listed with what it waits for.
    const working = await goalOf(id)
    assert.deepEqual([working.status, working.planned, working.queued], ['active', 2, [{ title: 'Add a dependency', after: ['Add a check'] }]])
    assert.equal((await parts(id)).length, 2)
    // The goal's own page has all of it in one place: each condition round by round, every run and task of the
    // rounds in their order with what only its record says, and what the factory did.
    const midway = (await factory.api<any>(`/api/goals/${id}`)).body
    assert.deepEqual([midway.goal.id, midway.goal.queued], [id, working.queued])
    assert.deepEqual(midway.limits, { cost: 20, rounds: 6 })
    // What it cost is what all of its tasks cost, its own runs among them.
    const [run, task] = await parts(id)
    assert.deepEqual(midway.cost, { all: run.cost_usd + task.cost_usd, own: run.cost_usd })
    assert.deepEqual(midway.conditions, [{ id: 'C1', text: 'a check | check: run it', results: ['failed'] }])
    assert.deepEqual(
      midway.rounds.map((looked: any) => [looked.passed, looked.asked]),
      [[0, 2]],
    )
    assert.deepEqual(
      midway.parts.map((entry: any) => [entry.round, entry.title, entry.own, entry.status, entry.after, entry.sentBack, entry.retries]),
      [
        [1, 'Check it. #1', true, 'done', [], 0, 0],
        [1, 'Add a check', false, 'running', [], 1, 0],
        [1, 'Add a dependency', false, null, ['Add a check'], 0, 0],
      ],
    )
    assert.equal(midway.rounds[0].task, midway.parts[0].task)
    assert.deepEqual(
      midway.events.map((event: any) => [event.what, event.task, event.text.en.split(':')[0]]),
      [['send-back', check.id, 'The factory sends it back']],
    )
    factory.release('sent-back')
    const goal = await untilGoal(id, 'done')
    assert.deepEqual([goal.rounds, goal.queued], [[0, 1], []])
    const [, , dependency] = await parts(id)
    assert.deepEqual([(await factory.task(check.id)).pr_state, dependency.pr_state], ['merged', 'merged'])
    const ended = (await factory.api<any>(`/api/goals/${id}`)).body
    assert.deepEqual(ended.conditions[0].results, ['failed', 'passed'])
    assert.deepEqual(
      ended.parts.map((entry: any) => [entry.round, entry.title, entry.task !== null, entry.sentBack]),
      [
        [1, 'Check it. #1', true, 0],
        [1, 'Add a check', true, 1],
        [1, 'Add a dependency', true, 0],
        [2, 'Check it. #2', true, 0],
      ],
    )
    assert.deepEqual(
      ended.events.map((event: any) => [event.what, event.task]),
      [
        ['send-back', check.id],
        ['approve', check.id],
        ['merge', check.id],
        ['approve', dependency.id],
        ['merge', dependency.id],
      ],
    )
    // A task was at work for a while; one that has not been started, for none.
    assert.ok(ended.parts[1].worked > 0)
    assert.equal(midway.parts[2].worked, 0)
    // What each cost is taken apart by stage: the lines of a part come to what the task cost, and the task that was
    // sent back ran stages again. One that has not been started has cost nothing to take apart, and nothing holds any up.
    for (const entry of ended.parts) {
      const lines =
        entry.spent.stages.reduce((sum: number, line: any) => sum + line.cost, 0) +
        entry.spent.tools.reduce((sum: number, line: any) => sum + line.cost, 0) +
        entry.spent.other
      assert.ok(Math.abs(lines - entry.cost) < 0.005, `${entry.title}: ${lines} of ${entry.cost}`)
      assert.equal(entry.held, null)
    }
    assert.ok(
      ended.parts[1].spent.stages.some((line: any) => line.runs > 1 && line.again > 0),
      JSON.stringify(ended.parts[1].spent.stages),
    )
    assert.ok(ended.parts[2].spent.stages.every((line: any) => line.runs === 1 && line.again === 0))
    assert.deepEqual([midway.parts[2].spent, midway.parts[2].held], [null, null])
    assert.equal((await factory.api('/api/goals/gnone')).status, 404)
    // Nothing of it was left for a person: the factory approved it as it was.
    const notes = factory.notes(dependency.id)
    assert.ok(notes.some(note => note.includes('The factory approved it')))
    assert.ok(!notes.some(note => note.includes('left to you') || note.includes('Left to you')))
    const remote = factory.remote('acme/checks')
    assert.equal(remote.read('main', 'src/lines.js')?.split('\n').length, 1501)
    assert.equal(remote.read('main', 'db/migrations/0001_add.sql'), 'create table greetings (id integer);\n')
  })

  it('leaves a task to the operator once it was sent back as often as allowed, and takes it up again when that is raised', async () => {
    await set({ limits: { task_reworks: 1 } })
    const failing = { stage: 'verify', times: 1, answer: { verify: { checks: [{ command: 'npm test', result: 'failed', detail: 'One test fails.' }] } } }
    factory.claude([
      round([['C1: e.txt is there | check: ls e.txt', 'failed']], ['T1 | Add e | after: none\nAdd e.txt.']),
      { stage: 'implement', write: { 'e.txt': 'e\n' } },
      failing,
      failing,
      round([['C1: e.txt is there', 'passed']], []),
    ])
    const id = await start('halt', 'Add e.')
    const waiting = await untilGoal(id, 'waiting')
    assert.equal(english(waiting.reason), 'waiting for review: Add e')
    const [, task] = await parts(id)
    assert.ok(factory.notes(task.id).some(note => note.includes('Checks failed (npm test). It was sent back 1 times already, so it is left to you here.')))
    assert.equal(factory.notes(task.id).filter(note => note.startsWith('feedback ')).length, 1)
    // Saving the settings has the goals looked at again at once: with one more allowed, the factory sends it back itself.
    await set({ limits: { task_reworks: 2 } })
    await untilGoal(id, 'done')
    assert.equal(factory.notes(task.id).filter(note => note.startsWith('feedback ')).length, 2)
    assert.equal((await factory.task(task.id)).pr_state, 'merged')
    await set({ limits: { task_reworks: 3 } })
  })

  it('leaves to the operator a run it cannot read after sending it back, and a pull request it cannot merge', async () => {
    await set({ limits: { task_reworks: 1 } })
    const unread: Step = { stage: 'factory', times: 1, answer: { factory: { conditions: [], tasks: [] } } }
    factory.claude([
      unread,
      unread,
      round([['C1: a.txt is there | check: ls a.txt', 'failed']], ['T1 | Add a file | after: none\nAdd a.txt.']),
      { stage: 'implement', write: { 'a.txt': 'a\n' } },
    ])
    factory.standins.break('gh pr merge', { times: 1 })
    const id = await start('modes', 'Add a file.')
    let goal = await untilGoal(id, 'waiting')
    assert.equal(english(goal.reason), 'No conditions could be read from the report. Send Add a file. #1 back with what to change.')
    const [run, ...tasks] = await parts(id)
    assert.deepEqual([run.status, goal.conditions, tasks.length], ['review', 0, 0])
    // A run is not something to approve: the factory takes its report by itself, or it is sent back.
    const approved = await factory.act(run, 'approve')
    assert.equal(approved.status, 409)
    assert.match(approved.body.error.en, /^A factory's own run is not something to approve\./)
    await factory.act(run, 'message', { text: 'Write the conditions as the form says.' })
    // Its task passes and is approved, and GitHub refuses the merge: that is the operator's to see to.
    goal = await untilGoal(id, found => found.status === 'waiting' && found.rounds.length === 1)
    assert.equal(english(goal.reason), 'pull requests that could not be merged: Add a file')
    const [, task] = await parts(id)
    assert.deepEqual([task.status, task.pr_state], ['done', 'open'])
    assert.ok(factory.notes(task.id).some(note => note.startsWith('error -: The pull request could not be merged.')))
    assert.deepEqual(
      factory
        .pulls()
        .filter(pull => pull.repo === 'acme/modes')
        .map(pull => [pull.state, pull.draft]),
      [['OPEN', false]],
    )
    // Stopped, so that it is not taken up again when the settings change under the tests that follow.
    assert.equal((await factory.api(`/api/goals/${id}/stop`, { method: 'POST', body: {} })).status, 200)
    await set({ limits: { task_reworks: 3 } })
    assert.equal((await goalOf(id)).status, 'stopped')
  })

  it('has its run done again when its report cannot be read, stops when rounds bring nothing, and goes on when told to', async () => {
    await set({ limits: { stall_rounds: 1 } })
    const conditions = (first: Result, second: Result): [string, Result][] => [
      ['C1: a.txt is there | check: ls a.txt', first],
      ['C2: b.txt is there | check: ls b.txt', second],
    ]
    factory.claude([
      // A report without conditions is no report.
      { stage: 'factory', times: 1, answer: { factory: { conditions: [], tasks: ['T1 | Something | after: none\nDo something.'] } } },
      round(conditions('failed', 'failed'), ['T1 | Add a | after: none\nAdd a.txt.']),
      // The second look finds no more than the first, and renames what it was given: the names it was given count.
      round(conditions('failed', 'failed'), ['T1 | Add b | after: none\nAdd b.txt.']),
      { stage: 'implement', times: 1, write: { 'a.txt': 'a\n' } },
      { stage: 'implement', write: { 'b.txt': 'b\n' } },
      round(conditions('passed', 'passed'), []),
    ])
    const id = await start('limits', 'Add two files.')
    let goal = await untilGoal(id, 'stopped')
    assert.equal(english(goal.reason), 'No more conditions held for 1 rounds in a row (0 / 2).')
    assert.deepEqual([goal.rounds, goal.planned], [[0, 0], 1])
    let tasks = await parts(id)
    assert.deepEqual(
      tasks.map(task => [task.title, task.status]),
      [
        ['Add two files. #1', 'done'],
        ['Add a', 'done'],
        ['Add two files. #2', 'done'],
      ],
    )
    const first = factory.notes(tasks[0].id)
    assert.ok(first.some(note => note.includes('No conditions could be read from the report. It is done again, with how to write them.')))
    assert.ok(first.some(note => note.startsWith('feedback ') && note.includes('`C<number>: <the condition> | check: <how it is checked>`')))
    // Told to go on, it carries out what the round asked for and looks again.
    assert.equal((await factory.api(`/api/goals/${id}/resume`, { method: 'POST', body: {} })).status, 200)
    goal = await untilGoal(id, 'done')
    assert.deepEqual(goal.rounds, [0, 0, 2])
    tasks = await parts(id)
    assert.deepEqual(
      tasks.slice(3).map(task => [task.title, task.pr_state]),
      [
        ['Add b', 'merged'],
        ['Add two files. #3', null],
      ],
    )
    assert.equal((await factory.api(`/api/goals/${id}/resume`, { method: 'POST', body: {} })).status, 409)
    await set({ limits: { stall_rounds: 2 } })
  })

  it('starts nothing more once it has cost what a goal may cost', async () => {
    await set({ limits: { goal_cost: 0.01 } })
    factory.claude([
      round([['C1: c.txt is there | check: ls c.txt', 'failed']], ['T1 | Add c | after: none\nAdd c.txt.']),
      { stage: 'implement', write: { 'c.txt': 'c\n' } },
    ])
    const id = await start('limits', 'Add one more file.')
    let goal = await untilGoal(id, 'stopped')
    assert.match(english(goal.reason), /^The cost limit of \$0\.01 was reached \(\$0\.\d\d\)\.$/)
    assert.equal((await parts(id)).length, 1)
    // Told to go on, it goes on past the limit: the task the round asked for is carried out and merged. What that
    // costs is held against the limit anew, and stops it again before its next look.
    assert.equal((await factory.api(`/api/goals/${id}/resume`, { method: 'POST', body: {} })).status, 200)
    goal = await untilGoal(id, found => found.status === 'stopped' && english(found.reason) !== english(goal.reason))
    assert.match(english(goal.reason), /^The cost limit of \$0\.01 was reached again since it was let go on \(\$0\.\d\d since then, \$0\.\d\d in all\)\.$/)
    const [, carried, ...more] = await parts(id)
    assert.deepEqual([carried.title, carried.pr_state, more.length], ['Add c', 'merged', 0])
    // Stopped, it can be ended as it is: it is then no longer one that is worked on, and cannot be gone on with.
    assert.equal((await factory.api(`/api/goals/${id}/close`, { method: 'POST', body: {} })).status, 200)
    const ended = await goalOf(id)
    assert.deepEqual([ended.status, english(ended.reason)], ['done', 'Ended before every condition held.'])
    assert.equal((await factory.api(`/api/goals/${id}/resume`, { method: 'POST', body: {} })).status, 409)
    await set({ limits: { goal_cost: 20 } })
  })

  it('tries again by itself to publish a task that GitHub would not take the first time', async () => {
    factory.claude([
      round([['C1: f.txt is there | check: ls f.txt', 'failed']], ['T1 | Add f | after: none\nAdd f.txt.']),
      { stage: 'implement', write: { 'f.txt': 'f\n' } },
      round([['C1: f.txt is there', 'passed']], []),
    ])
    factory.standins.break('gh pr create', { times: 1 })
    const id = await start('limits', 'Add f.')
    await untilGoal(id, 'done')
    const [, task] = await parts(id)
    const notes = factory.notes(task.id)
    assert.equal(notes.filter(note => note.includes('The factory approved it')).length, 2)
    assert.equal(notes.filter(note => note.startsWith('error publish:')).length, 1)
    assert.equal(task.pr_state, 'merged')
    assert.equal(factory.remote('acme/limits').read('main', 'f.txt'), 'f\n')
  })

  it("asks again for a pull request's checks when they could not be asked for, and takes only a check that failed for one", async () => {
    factory.claude([
      round([['C1: h.txt is there | check: ls h.txt', 'failed']], ['T1 | Add h | after: none\nAdd h.txt.']),
      { stage: 'implement', write: { 'h.txt': 'h\n' } },
      round([['C1: h.txt is there', 'passed']], []),
    ])
    // GitHub does not answer twice: that says nothing about the checks.
    factory.standins.break('gh pr checks', { times: 2, message: 'error connecting to api.github.com' })
    const id = await start('limits', 'Add h.')
    await untilGoal(id, 'done')
    const [, task] = await parts(id)
    assert.equal(task.pr_state, 'merged')
    assert.ok(!factory.notes(task.id).some(note => note.includes('checks did not pass')))
    assert.equal(factory.remote('acme/limits').read('main', 'h.txt'), 'h\n')
  })

  it('runs a failed task again twice where it failed, and twice again where it fails later', async () => {
    factory.claude([
      round([['C1: g.txt is there | check: ls g.txt', 'failed']], ['T1 | Add g | after: none\nAdd g.txt.']),
      // The plan fails three times: the first run, and both of the factory's tries.
      { stage: 'plan', times: 3, error: 'The model fell over.' },
      { stage: 'implement', write: { 'g.txt': 'g\n' } },
      { stage: 'verify', times: 1, error: 'The model fell over again.' },
      round([['C1: g.txt is there', 'passed']], []),
    ])
    const id = await start('again', 'Add g.')
    const waiting = await untilGoal(id, 'waiting')
    assert.equal(english(waiting.reason), 'failed: Add g')
    const [, task] = await parts(id)
    const tries = () => factory.notes(task.id).filter(note => note.includes('It failed, so the factory runs it again')).length
    assert.equal(tries(), 2)
    // Helped on by the operator, it gets past the plan; where it fails after that, the factory has its tries again.
    await factory.act(task, 'retry')
    await untilGoal(id, 'done')
    assert.equal(tries(), 3)
    assert.equal((await factory.task(task.id)).pr_state, 'merged')
    assert.equal(factory.remote('acme/again').read('main', 'g.txt'), 'g\n')
  })

  it('can be stopped with its tasks, and goes on with them when told to', async () => {
    factory.claude([
      round([['C1: d.txt is there | check: ls d.txt', 'failed']], ['T1 | Add d | after: none\nAdd d.txt.']),
      { stage: 'implement', times: 1, hold: 'never' },
      { stage: 'implement', write: { 'd.txt': 'd\n' } },
      round([['C1: d.txt is there', 'passed']], []),
    ])
    const id = await start('halt', 'Add a file.')
    const task = await part(id, 2, 'running')
    await factory.eventually(() => factory.stages(task.id).some(call => call.kind === 'implement'), 'the task to be at work')
    assert.equal((await factory.api(`/api/goals/${id}/stop`, { method: 'POST', body: {} })).status, 200)
    const stopped = await factory.until(task.id, found => found.status === 'failed')
    assert.match(stopped.error ?? '', /Stopped\./)
    const goal = await goalOf(id)
    assert.deepEqual([goal.status, english(goal.reason)], ['stopped', 'Stopped. It goes on when you say so.'])
    // Nothing is run again by itself while it is stopped.
    assert.ok(!factory.notes(task.id).some(note => note.includes('the factory runs it again')))
    assert.equal((await factory.api(`/api/goals/${id}/resume`, { method: 'POST', body: {} })).status, 200)
    await untilGoal(id, 'done')
    assert.equal(factory.remote('acme/halt').read('main', 'd.txt'), 'd\n')
  })

  it('runs a task again that it stopped with the goal, however late the stop reaches the task', async () => {
    factory.claude([
      round([['C1: d.txt is there | check: ls d.txt', 'failed']], ['T1 | Add d | after: none\nAdd d.txt.']),
      { stage: 'implement', times: 1, hold: 'never' },
      { stage: 'implement', write: { 'd.txt': 'd\n' } },
      round([['C1: d.txt is there', 'passed']], []),
    ])
    const id = await start('halted', 'Add a file.')
    const task = await part(id, 2, 'running')
    await factory.eventually(() => factory.stages(task.id).some(call => call.kind === 'implement'), 'the task to be at work')
    // Told to go on at once: the task has not ended yet, and fails as stopped only after the goal is at work again.
    assert.equal((await factory.api(`/api/goals/${id}/stop`, { method: 'POST', body: {} })).status, 200)
    assert.equal((await factory.api(`/api/goals/${id}/resume`, { method: 'POST', body: {} })).status, 200)
    await untilGoal(id, 'done')
    const notes = factory.notes(task.id)
    assert.ok(notes.some(note => note.includes('The factory was stopped, and this task with it')))
    assert.equal(notes.filter(note => note.includes('The factory goes on, so it is run again')).length, 1)
    // A stop is no failure: none of the tries a failed task has was spent on it.
    assert.ok(!notes.some(note => note.includes('It failed, so the factory runs it again')))
    assert.equal(factory.remote('acme/halted').read('main', 'd.txt'), 'd\n')
  })

  it('runs a task again twice and no more where it fails after its last stage has reported', async () => {
    factory.claude([
      round([['C1: a.txt is there | check: ls a.txt', 'failed']], ['T1 | Add a | after: none\nAdd a.txt.']),
      // A folder with a repository of its own that has no commit: the changes cannot be taken for the review.
      {
        stage: 'implement',
        times: 1,
        write: { 'a.txt': 'a\n', 'sub/.git/HEAD': 'ref: refs/heads/main\n', 'sub/.git/objects/keep': '', 'sub/.git/refs/keep': '' },
      },
    ])
    const id = await start('stuck', 'Add a file.')
    const goal = await untilGoal(id, 'waiting')
    assert.equal(english(goal.reason), 'failed: Add a')
    const [, task] = await parts(id)
    // The last stage reported again each time it was run again: that is no getting further, and gives no new tries.
    assert.equal(factory.notes(task.id).filter(note => note.includes('It failed, so the factory runs it again')).length, 2)
    assert.equal((await factory.api(`/api/goals/${id}/stop`, { method: 'POST', body: {} })).status, 200)
  })

  it('reads a run that names two tasks alike, has tasks come after each other, or writes a result in another word', async () => {
    factory.claude([
      round(
        [
          // Neither of the three words: read as what they plainly say, and never as "could not be checked".
          ['C1: a.txt is there | check: ls a.txt', 'fail' as Result],
          ['C1: b.txt is there | check: ls b.txt', 'FAILED' as Result],
        ],
        // Two under one name, each after the other: both are made, and neither waits for the other for good.
        ['T1 | Add a | after: T2\nAdd a.txt.', 'T1 | Add b | after: T1\nAdd b.txt.'],
      ),
      { stage: 'implement', times: 1, write: { 'a.txt': 'a\n' } },
      { stage: 'implement', times: 1, write: { 'b.txt': 'b\n' } },
      round(
        [
          ['C1: a.txt is there', 'passed'],
          ['C2: b.txt is there', 'Pass' as Result],
        ],
        [],
      ),
    ])
    const id = await start('odd', 'Add two files.')
    const goal = await untilGoal(id, 'done')
    // Two conditions, none of which held at first; a goal that read "fail" as not checked would have ended there.
    assert.deepEqual([goal.conditions, goal.rounds], [2, [0, 2]])
    const full = (await factory.api<any>(`/api/goals/${id}`)).body
    assert.deepEqual(
      full.conditions.map((condition: any) => [condition.id, condition.results]),
      [
        ['C1', ['failed', 'passed']],
        ['C2', ['failed', 'passed']],
      ],
    )
    const made = full.parts.filter((entry: any) => !entry.own)
    assert.deepEqual(
      made.map((entry: any) => [entry.round, entry.title, entry.barred]),
      [
        [1, 'Add a', false],
        [1, 'Add b', false],
      ],
    )
    assert.equal(new Set(made.map((entry: any) => entry.task)).size, 2)
    assert.deepEqual([factory.remote('acme/odd').read('main', 'a.txt'), factory.remote('acme/odd').read('main', 'b.txt')], ['a\n', 'b\n'])
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
