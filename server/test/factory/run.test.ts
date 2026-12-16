import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory, MODEL } from '../support/factory.ts'
import type { Call } from '../support/standins/state.ts'
import { PR_LABEL } from '../../src/core/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * One task, followed all the way: the request, the environment, the stages, the review, the pull request, and
 * what the repository's next task finds ready. Everything of actor's own runs; see `support/factory.ts` for what
 * stands in for Docker, the devcontainer CLI, Claude Code and GitHub.
 */
describe('a task, from the request to the pull request', () => {
  let factory: Factory
  let task: Task

  /** The calls of the stand-in for Claude Code that belong to a task, oldest first. */
  const asked = (id: string): Call[] => factory.calls('claude').filter(call => call.cwd.includes(`/work/${id}/`))

  before(async () => {
    factory = await Factory.start({
      repositories: { 'acme/app': { 'README.md': '# app\n', 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } },
    })
    factory.claude([
      { stage: 'recipe', cost: 0.02, recipe: { checks: ['node --test'], notes: 'A plain Node.js module.' } },
      { stage: 'plan', cost: 0.1, say: ['[step] Read greet.js', '[found] The greeting has no exclamation mark.'] },
      { stage: 'implement', cost: 0.25, write: { 'greet.js': 'export const greet = name => `Hello, ${name}!`\n' } },
      {
        stage: 'verify',
        cost: 0.05,
        answer: {
          verify: { summary: 'The greeting ends with an exclamation mark.', checks: [{ command: 'node --test', result: 'passed', detail: '1 test' }] },
          pull_request: { title: 'Add an exclamation mark to the greeting', blank_1: 'The greeting ends with an exclamation mark.' },
        },
      },
    ])
    task = await factory.request('app', 'Add an exclamation mark to the greeting.\n\nOnly in greet.js.')
    task = await factory.until(task.id, 'review')
  })

  after(() => factory.stop())

  describe('on its way to the review', () => {
    it("says in the environment's report what the work runs in, beside what runs beside it", () => {
      const report = factory.record(task.id).find(event => event.stage === 'prepare' && (event.data as { level?: string }).level === 'report')
      const sections = (report!.data as { sections: { title: { en: string } | string; value: unknown }[] }).sections
      const environment = sections.find(section => typeof section.title === 'object' && section.title.en === 'Environment')
      assert.deepEqual(environment?.value, { ja: '標準イメージ', en: 'the standard image' })
    })

    it('is named by the first line of the request, and placed on a node', () => {
      assert.equal(task.title, 'Add an exclamation mark to the greeting.')
      assert.equal(task.node, 'local')
    })

    it('gets a clone of the repository on a branch of its own, started from the base branch', () => {
      assert.equal(task.branch, `actor/${task.id}`)
      assert.equal(task.base_sha, factory.remote('acme/app').head('main'))
      assert.ok(existsSync(join(factory.data, 'work', task.id, 'app', 'greet.js')))
    })

    it('starts the environment from a configuration that holds the task to its own name and limits, and names no secret', () => {
      const [up] = factory.calls('devcontainer').filter(call => call.args[0] === 'up')
      const config = up.config as { image: string; runArgs: string[]; remoteEnv: Record<string, string> }
      // No devcontainer, Compose file or Dockerfile in the repository: the standard image.
      assert.equal(config.image, 'mcr.microsoft.com/devcontainers/base:ubuntu')
      assert.deepEqual(config.runArgs.slice(0, 2), ['--name', `actor-${task.id}-app`])
      assert.ok(config.runArgs.includes('--memory=8192m'), config.runArgs.join(' '))
      // The Claude login reaches the container from the CLI's own environment; the file only says where from.
      assert.equal(config.remoteEnv.CLAUDE_CODE_OAUTH_TOKEN, '${localEnv:CLAUDE_CODE_OAUTH_TOKEN}')
      const written = readFileSync(join(factory.data, 'work', task.id, 'app', '.devcontainer', '.actor.devcontainer.json'), 'utf8')
      assert.ok(!written.includes('sk-ant-oat01-standin'))
    })

    it('has Claude Code write the recipe of a repository it sees for the first time, and keeps it', async () => {
      const [first] = asked(task.id)
      assert.equal(first.kind, 'recipe')
      assert.equal(first.resumed, null)
      const { body } = await factory.api('/api/config')
      const { recipe } = body.repositories[0]
      assert.equal(recipe.source, 'agent')
      assert.deepEqual(recipe.checks, ['node --test'])
      assert.equal(recipe.notes, 'A plain Node.js module.')
    })

    it('saves the finished environment as an image for the next task', () => {
      const [image] = factory.docker().images
      assert.match(image.name, /^actor-env-acme-app:[0-9a-f]{12}$/)
      assert.equal(image.labels['actor.snapshot'], 'acme/app')
    })

    it('runs the stages in order, in one Claude Code session', () => {
      const stages = asked(task.id).filter(call => call.kind !== 'recipe')
      assert.deepEqual(
        stages.map(call => call.kind),
        ['plan', 'implement', 'verify'],
      )
      const [plan, implement, verify] = stages
      assert.equal(plan.resumed, null)
      assert.equal(implement.resumed, plan.session)
      assert.equal(verify.resumed, plan.session)
      assert.equal(task.session_id, plan.session)
    })

    it('tells each stage its instructions, the request, and which parts of the report form are its own', () => {
      const [plan, implement, verify] = asked(task.id).filter(call => call.kind !== 'recipe')
      assert.match(plan.prompt as string, /# This stage: plan/)
      assert.match(plan.prompt as string, /Add an exclamation mark to the greeting\.\n\nOnly in greet\.js\./)
      // The shipped plan has a gate; the last stage writes the pull request.
      assert.deepEqual(plan.parts, ['plan', 'gate'])
      assert.deepEqual(implement.parts, ['implement'])
      assert.deepEqual(verify.parts, ['verify', 'pull_request'])
    })

    it('tells each stage to start its subagents in the foreground, to wait for what it put in the background, and to report once', () => {
      for (const call of asked(task.id).filter(call => call.kind !== 'recipe')) {
        assert.match(call.prompt as string, /start every subagent in the foreground, where its answer comes back as the result of the call that started it/)
        assert.match(call.prompt as string, /wait in the foreground for every command you put in the background/)
        assert.match(call.prompt as string, /report once, when each has ended\./)
      }
    })

    it('runs Claude Code with the model of the definition, signed in, and told what the environment holds', () => {
      for (const call of asked(task.id)) {
        assert.equal(call.model, MODEL)
        assert.equal((call.env as Record<string, string>).CLAUDE_CODE_OAUTH_TOKEN, 'sk-ant-oat01-standin')
        assert.ok(call.args.includes('--dangerously-skip-permissions'))
      }
      const [plan] = asked(task.id).filter(call => call.kind === 'plan')
      assert.match(plan.system as string, /^About this environment \(from actor\)/)
      assert.match(plan.system as string, /- node --test/)
      assert.match(plan.system as string, /A plain Node\.js module\./)
    })

    it("keeps each stage's report in the record, after what Claude Code said and did", () => {
      const notes = factory.notes(task.id)
      const order = ['report prepare: Environment', 'stage plan: Plan', 'report plan: Plan', 'stage implement: Implement', 'report implement: Implement']
      assert.deepEqual(
        notes.filter(note => order.includes(note)),
        order,
      )
      assert.equal(notes.at(-1), 'info -: Waiting for review')
      const said = factory
        .record(task.id)
        .filter(event => event.stage === 'plan')
        .flatMap(event => (event.data as { message?: { content?: { text?: string }[] } }).message?.content ?? [])
        .map(block => block.text)
      assert.ok(said.includes('[step] Read greet.js'))
    })

    it('adds up what the calls cost, though a continued session reports its total each time', () => {
      assert.equal(Math.round(task.cost_usd * 100), 42)
    })

    it('waits for the operator with the changes and the pull request written', async () => {
      assert.equal(task.status, 'review')
      assert.equal(task.stage, null)
      const { body } = await factory.api(`/api/tasks/${task.id}/diff`)
      assert.equal(body.live, false)
      assert.match(body.diff, /^-export const greet = name => `Hello, \$\{name\}`$/m)
      assert.match(body.diff, /^\+export const greet = name => `Hello, \$\{name\}!`$/m)
      assert.equal(task.pr_title, 'Add an exclamation mark to the greeting')
      assert.match(task.pr_body!, /^## Summary\n\nThe greeting ends with an exclamation mark\.\n\n## Changes\n/)
      assert.match(task.summary!, /^## Summary\n\nThe greeting ends with an exclamation mark\./)
      assert.match(task.summary!, /\| `node --test` \| ✅ passed \| 1 test \|/)
    })

    it('asked nothing of Docker, the devcontainer CLI or gh that their stand-ins do not know', () => {
      assert.deepEqual(factory.notUnderstood(), [])
    })
  })

  describe('once the operator approves', () => {
    before(async () => {
      assert.equal((await factory.api(`/api/tasks/${task.id}/approve`, { method: 'POST' })).status, 200)
      task = await factory.until(task.id, 'done')
    })

    it('commits what was reviewed under the name actor is given, and pushes the branch', () => {
      const remote = factory.remote('acme/app')
      assert.ok(remote.branches().includes(`actor/${task.id}`))
      assert.equal(remote.read(`actor/${task.id}`, 'greet.js'), 'export const greet = name => `Hello, ${name}!`\n')
      const [author, subject, trailer] = remote.git('log', '-1', '--format=%an <%ae>%n%s%n%(trailers:key=Co-Authored-By)', `actor/${task.id}`).split('\n')
      assert.equal(author, 'actor <actor@example.test>')
      assert.equal(subject, 'Add an exclamation mark to the greeting')
      assert.equal(trailer, 'Co-Authored-By: Claude <noreply@anthropic.com>')
      // What actor put into the clone for its own use is not part of the change.
      assert.deepEqual(remote.git('diff', '--name-only', 'main', `actor/${task.id}`).trim().split('\n'), ['greet.js'])
    })

    it('opens a draft pull request against the base branch, with the template filled in and signed', () => {
      const [pull] = factory.pulls()
      assert.equal(task.pr_url, 'https://github.com/acme/app/pull/1')
      assert.equal(task.pr_state, 'open')
      assert.deepEqual(
        { draft: pull.draft, base: pull.base, head: pull.head, title: pull.title },
        { draft: true, base: 'main', head: `actor/${task.id}`, title: 'Add an exclamation mark to the greeting' },
      )
      assert.equal(pull.body, `${task.pr_body}\n\n${PR_LABEL}`)
      const [create] = factory.calls('gh').filter(call => call.args[1] === 'create')
      assert.equal(create.token, 'ghs_standin')
    })

    it('says in the record what it opened', () => {
      const notes = factory.notes(task.id)
      assert.deepEqual(notes.slice(-2), [`info publish: Pushing actor/${task.id}`, 'report publish: PR'])
      // The pull request's address is a link that ends where the address ends.
      const report = factory.record(task.id).findLast(event => event.stage === 'publish' && (event.data as { level?: string }).level === 'report')
      const [pull] = (report!.data as { sections: { value: { en: string } }[] }).sections
      assert.match(pull.value.en, /^\[(https:\/\/\S+\/pull\/\d+)\]\(\1\) \(draft\)$/)
    })

    it("removes the task's clone and container from the node, and keeps the saved environment", async () => {
      await factory.eventually(() => !existsSync(join(factory.data, 'work', task.id)), "the task's folder to be removed")
      const docker = factory.docker()
      assert.deepEqual(docker.containers, [])
      assert.equal(docker.images.length, 1)
    })
  })

  describe("the repository's next task", () => {
    let next: Task

    before(async () => {
      // With nothing scripted the stand-in for Claude Code fills in the forms and changes no file.
      factory.claude([])
      next = await factory.request('app', 'Say goodbye too.')
      next = await factory.until(next.id, 'review')
    })

    it('starts from the recipe the first task left', () => {
      assert.deepEqual(
        asked(next.id).map(call => call.kind),
        ['plan', 'implement', 'verify'],
      )
    })

    it('starts from the saved environment', () => {
      const up = factory
        .calls('devcontainer')
        .filter(call => call.args[0] === 'up')
        .at(-1)!
      assert.match((up.config as { image: string }).image, /^actor-env-acme-app:[0-9a-f]{12}$/)
      assert.ok(factory.notes(next.id).includes('info prepare: Starting the environment: the standard image (from the saved environment)'))
    })

    it('has a session of its own', () => {
      assert.notEqual(next.session_id, task.session_id)
      assert.equal(asked(next.id)[0].resumed, null)
    })

    it('ends without a change when Claude Code changed no file, and says so', async () => {
      assert.equal(factory.notes(next.id).at(-1), 'info -: Ended without a change to any file')
      assert.equal((await factory.api(`/api/tasks/${next.id}/diff`)).body.diff, '')
    })
  })

  describe('what the journal makes of both', () => {
    it("keeps a line for each change of a task's state and each step that ended, the newest first", async () => {
      const { entries } = (await factory.api(`/api/journal?task=${task.id}`)).body
      const lines = entries
        .reverse()
        .map((entry: { kind: string; data: { to?: string; stage?: string } }) => `${entry.kind} ${entry.data.to ?? entry.data.stage}`)
      assert.deepEqual(lines, [
        'status preparing',
        'stage prepare',
        'status running',
        'stage plan',
        'stage implement',
        'stage verify',
        'status review',
        'status publishing',
        'status done',
        'stage publish',
      ])
    })

    it('says of each stage how long it took, what it cost and what it ran with', async () => {
      const { entries } = (await factory.api(`/api/journal?task=${task.id}`)).body
      const implement = entries.find((entry: { kind: string; data: { stage?: string } }) => entry.kind === 'stage' && entry.data.stage === 'implement')
      assert.equal(Math.round(implement.data.cost * 100), 25)
      assert.deepEqual([implement.data.repo, implement.data.version.model, implement.data.version.effort], ['app', MODEL, null])
      assert.match(implement.text.en, /^Add an exclamation mark to the greeting\.: Implement ended \(0:0\d, \$0\.25\)$/)
    })

    it('counts what came of the requests', async () => {
      const { body } = await factory.api('/api/factory-analytics')
      assert.deepEqual(body.funnel, { requested: 2, reviewed: 2, published: 1, merged: 0 })
      assert.deepEqual(body.quality, { firstPass: 1, published: 1, sendBacks: 0, sentBack: 0 })
      assert.deepEqual([body.standing.open, body.standing.review], [1, 1])
    })

    it('adds up what Claude Code did in the stages: the runs, their cost, by stage and by model', async () => {
      const { body } = await factory.api('/api/llm')
      assert.deepEqual([body.totals.runs, body.totals.tasks, body.totals.failedRuns], [6, 2, 0])
      // The stages of the first task and, at a cent each, of the second; the writing of the recipe is no stage.
      assert.equal(Math.round(body.totals.cost * 100), 43)
      assert.deepEqual(body.stages.map((stage: { id: string; runs: number }) => [stage.id, stage.runs]).sort(), [
        ['implement', 2],
        ['plan', 2],
        ['verify', 2],
      ])
      assert.deepEqual(
        body.byModel.map((entry: { model: string }) => entry.model),
        [MODEL],
      )
    })

    it("counts the day's tasks: started, come to the review, published", async () => {
      const { totals } = (await factory.api('/api/telemetry')).body
      assert.deepEqual(
        { started: totals.started, review: totals.review, published: totals.published, failed: totals.failed },
        { started: 2, review: 2, published: 1, failed: 0 },
      )
    })
  })
})
