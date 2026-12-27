import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Call } from '../support/standins/state.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * What a repository's recipe puts beside its environment: services, the project's setup, variables, and the
 * values only the operator has. A recipe is the operator's own or written by Claude Code; one that turns out
 * wrong is corrected or fails the task, and a stage that finds it wrong proposes a correction.
 */
describe("a repository's recipe", () => {
  let factory: Factory

  const reviewed = async (repo: string, request: string) => factory.until((await factory.request(repo, request)).id, 'review')
  /** The configurations the environment of a task was started from, oldest first. */
  const started = (task: Task) =>
    factory
      .calls('devcontainer')
      .filter(call => call.args[0] === 'up' && call.args[2].includes(`/work/${task.id}/${task.repo}`))
      .map(call => call.config as Record<string, any>)
  const clone = (task: Task) => join(factory.data, 'work', task.id, task.repo)
  /** The home of the task's stand-in container, where its commands leave what they write outside the clone. */
  const home = (task: Task) => join(factory.standins.dir, 'homes', `actor-${task.id}-${task.repo}`)
  const recipeCalls = (task: Task): Call[] => factory.calls('claude').filter(call => call.cwd.includes(`/work/${task.id}/`) && call.kind === 'recipe')
  const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
  const recipeOf = async (name: string) => (await factory.api('/api/config')).body.repositories.find((repo: { name: string }) => repo.name === name).recipe

  before(async () => {
    factory = await Factory.start({
      repositories: {
        'acme/plain': { 'README.md': '# plain\n' },
        'acme/shop': { 'package.json': '{"name":"shop"}\n' },
        'acme/api': { 'package.json': '{"name":"api"}\n' },
        'acme/flaky': { 'README.md': '# flaky\n' },
      },
    })
  })

  after(() => factory.stop())

  describe("the operator's own", () => {
    let task: Task

    before(async () => {
      const recipe = {
        services: [{ name: 'db', image: 'postgres:16', port: 5432, env: { POSTGRES_PASSWORD: '${DB_PASSWORD}' } }],
        env: { DATABASE_URL: 'postgres://db:5432/shop' },
        setup: ['echo installed >> "$HOME/setup"', 'echo "$DATABASE_URL" >> "$HOME/setup"'],
        checks: ['npm test'],
        secrets: [
          { name: 'API_KEY', description: 'The payment provider', required: true },
          { name: 'MAIL_KEY', description: 'Sending mail', required: false },
        ],
        caches: ['node_modules', '/home/dev/.local/share/store'],
        known: [{ command: 'npm run audit', failure: '2 findings', cause: '', commit: 'abc1234' }],
        notes: 'The shop needs its database.',
      }
      assert.equal((await post('/api/recipes/shop', recipe)).status, 200)
      await post('/api/repositories/shop/env', { name: 'API_KEY', value: 'the-payment-secret' })
      await post('/api/repositories/shop/env', { name: 'DB_PASSWORD', value: 'the-database-secret' })
      task = await reviewed('shop', 'Add a cart.')
    })

    it('has no recipe written by Claude Code', () => {
      assert.deepEqual(recipeCalls(task), [])
    })

    it('starts each service on a network of the task, under its name, and waits until it listens', () => {
      const docker = factory.calls('docker')
      assert.ok(docker.some(call => call.args.join(' ') === `network create actor-${task.id}`))
      const run = docker.find(call => call.args[0] === 'run' && call.args.includes(`actor-${task.id}-db`))!
      assert.deepEqual(run.args.slice(0, 10), [
        'run',
        '-d',
        '--name',
        `actor-${task.id}-db`,
        '--label',
        `actor.task=${task.id}`,
        '--network',
        `actor-${task.id}`,
        '--network-alias',
        'db',
      ])
      assert.equal(run.args.at(-1), 'postgres:16')
      const notes = factory.notes(task.id)
      assert.ok(notes.includes('info prepare: Bringing up db (postgres:16)'))
      assert.ok(notes.includes('info prepare: db is listening on :5432'))
    })

    it("runs the project's setup in the environment, with the recipe's variables", () => {
      assert.equal(readFileSync(join(home(task), 'setup'), 'utf8'), 'installed\npostgres://db:5432/shop\n')
      assert.ok(factory.notes(task.id).includes('info prepare: Setup: echo installed >> "$HOME/setup"'))
    })

    it("gives the stages the recipe's variables and the operator's values", () => {
      const [plan] = factory.stages(task.id)
      const env = plan.env as Record<string, string>
      assert.equal(env.DATABASE_URL, 'postgres://db:5432/shop')
      assert.equal(env.API_KEY, 'the-payment-secret')
      assert.equal(env.DB_PASSWORD, 'the-database-secret')
    })

    it("writes none of the operator's values into the clone, and names them to Docker without their value", () => {
      const config = readFileSync(join(clone(task), '.devcontainer', '.actor.devcontainer.json'), 'utf8')
      assert.match(config, /"API_KEY": "\$\{localEnv:ACTOR_ENV_API_KEY\}"/)
      for (const call of factory.calls('docker')) assert.ok(!call.args.join(' ').includes('the-database-secret'), call.args.join(' '))
      assert.ok(!config.includes('the-payment-secret') && !config.includes('the-database-secret'))
    })

    it('tells Claude Code what runs beside it, what was set up, how the project is checked and what is lacking', () => {
      const [plan] = factory.stages(task.id)
      const briefing = plan.system as string
      assert.match(briefing, /Connect to each with its name as the host name, not with localhost\.\n- db:5432 \(postgres:16\)\n/)
      assert.match(briefing, /This environment has 8 GiB per container of memory, and a process that goes past it is ended\./)
      assert.match(
        briefing,
        /Its CPU is a share and no limit: about 4 cores while other tasks keep the node busy, and every core of the node while they do not\./,
      )
      assert.match(briefing, /\nGive a command a time limit that fits it, a few times what it should take: /)
      assert.match(briefing, /The project's setup has been run:\n- echo installed >> "\$HOME\/setup"\n/)
      assert.match(briefing, /run the ones the change touches and report how they went:\n- npm test\n/)
      assert.match(briefing, /These values are not set, so what depends on them cannot be checked:\n- MAIL_KEY: Sending mail\n/)
      assert.match(
        briefing,
        /These folders are caches shared with the other tasks of this repository\. Do not delete them: node_modules \/home\/dev\/\.local\/share\/store\n/,
      )
      assert.match(briefing, /\nThe shop needs its database\.(\n|$)/)
      assert.ok(!briefing.includes('the-payment-secret'))
    })

    it('tells Claude Code which checks failed before, and to take any other failure for its own until it has seen it without the change', () => {
      const briefing = factory.stages(task.id)[0].system as string
      assert.match(
        briefing,
        /report it as a failure from before\.\n- `npm run audit`: 2 findings \(seen on commit abc1234\)\nAny other failure counts as the change's doing until you have seen the same check fail the same way without the change: /,
      )
    })

    it('reports the environment as it stands, and says which values are not set', () => {
      const report = factory.record(task.id).find(event => event.stage === 'prepare' && (event.data as { level?: string }).level === 'report')!
      const sections = Object.fromEntries(
        (report.data as { sections: { title: { en: string }; value: unknown }[] }).sections.map(section => [section.title.en, section.value]),
      )
      assert.deepEqual(sections['Running beside it'], [{ ja: 'db:5432（postgres:16）', en: 'db:5432 (postgres:16)' }])
      assert.deepEqual(sections.Setup, [
        { command: 'echo installed >> "$HOME/setup"', result: 'passed', detail: '' },
        { command: 'echo "$DATABASE_URL" >> "$HOME/setup"', result: 'passed', detail: '' },
      ])
      assert.deepEqual(sections['Values that are not set'], ['MAIL_KEY: Sending mail'])
      assert.ok(factory.notes(task.id).includes("info prepare: Values that are not set: MAIL_KEY (they can be entered in the factory's settings)"))
    })

    it('keeps the cache and notes how the start went, for the next task', async () => {
      const [volume, home] = factory.docker().volumes
      assert.deepEqual([volume.labels['actor.repository'], volume.labels['actor.path']], ['acme/shop', 'node_modules'])
      const [config] = started(task)
      assert.ok(config.mounts.includes(`source=${volume.name},target=/workspaces/shop/node_modules,type=volume`))
      assert.ok(config.mounts.includes(`source=${home.name},target=/home/dev/.local/share/store,type=volume`))
      // Docker makes the folders above a mount point as root's: those under the user's home are handed to the user,
      // or nothing could be installed there afterwards. The cache inside the clone needs none of that.
      const handed = factory.calls('docker').filter(call => call.args[0] === 'exec' && call.args.some(arg => arg.includes('chown "$uid:$gid"')))
      assert.equal(handed.length, 1)
      assert.deepEqual([handed[0].args.slice(1, 3), handed[0].args.at(-1)], [['-u', '0'], '/home/dev/.local/share/store'])
      const recipe = await recipeOf('shop')
      assert.deepEqual([recipe.lastStart.ok, recipe.source], [true, 'operator'])
    })

    it('does not run the setup again when the task is sent back', async () => {
      await factory.act(task, 'message', { text: 'And a wishlist.' })
      task = await factory.until(task.id, 'review')
      assert.equal(readFileSync(join(home(task), 'setup'), 'utf8'), 'installed\npostgres://db:5432/shop\n')
    })

    it('takes the services and the network away with the task', async () => {
      await factory.act(task, 'discard')
      await factory.until(task.id, 'discarded')
      await factory.eventually(() => !existsSync(join(factory.data, 'work', task.id)), "the task's folder to be removed")
      const docker = factory.docker()
      assert.deepEqual(
        docker.containers.filter(container => container.name.includes(task.id)),
        [],
      )
      assert.ok(!docker.networks.includes(`actor-${task.id}`))
      // The caches are the repository's, not the task's.
      assert.equal(docker.volumes.length, 2)
    })

    it('fails the task without asking Claude Code when their recipe does not start', async () => {
      await post('/api/recipes/shop', { setup: ['echo broken >&2; exit 3'] })
      const failed = await factory.until((await factory.request('shop', 'Add a checkout.')).id, 'failed')
      assert.equal(
        JSON.parse(failed.error!).en,
        'The environment could not be prepared.\nThe setup command "echo broken >&2; exit 3" failed (exit code 3).\nbroken',
      )
      assert.deepEqual(recipeCalls(failed), [])
      assert.equal((await recipeOf('shop')).lastStart.ok, false)
    })
  })

  describe('one that Claude Code wrote', () => {
    it('has Claude Code correct the recipe when it does not start, and goes on with the corrected one', async () => {
      factory.claude([
        { stage: 'recipe', prompt: 'What went wrong with the last recipe', recipe: { setup: ['echo fixed >> "$HOME/setup"'] } },
        { stage: 'recipe', recipe: { setup: ['echo first >> "$HOME/setup"; exit 2'] } },
      ])
      const task = await reviewed('flaky', 'Add a retry.')
      const [first, second] = recipeCalls(task)
      assert.equal(recipeCalls(task).length, 2)
      assert.doesNotMatch(first.prompt as string, /What went wrong with the last recipe/)
      // The recipe that failed, and how it failed.
      assert.match(
        second.prompt as string,
        /## What went wrong with the last recipe\n[\s\S]*\n {2}"setup": \[\n[\s\S]*\nThe setup command "echo first >> "\$HOME\/setup"; exit 2" failed \(exit code 2\)\./,
      )
      assert.equal(readFileSync(join(home(task), 'setup'), 'utf8'), 'first\nfixed\n')
      const recipe = await recipeOf('flaky')
      assert.deepEqual([recipe.setup, recipe.source, recipe.lastStart.ok], [['echo fixed >> "$HOME/setup"'], 'agent', true])
    })

    it('gives up after Claude Code has corrected it twice', async () => {
      await post('/api/recipes/flaky/reset')
      factory.claude([{ stage: 'recipe', recipe: { setup: ['echo no luck; exit 2'] } }])
      const failed = await factory.until((await factory.request('flaky', 'Add a timeout.')).id, 'failed')
      assert.equal(recipeCalls(failed).length, 3)
      assert.equal(
        JSON.parse(failed.error!).en,
        'The environment could not be prepared.\nThe setup command "echo no luck; exit 2" failed (exit code 2).\nno luck',
      )
    })

    it('says so when Claude Code wrote none, or one that cannot be read', async () => {
      await post('/api/recipes/flaky/reset')
      factory.claude([{ stage: 'recipe', recipe: null }])
      const none = await factory.until((await factory.request('flaky', 'Add a log.')).id, 'failed')
      assert.match(JSON.parse(none.error!).en, /^The environment could not be prepared\.\n`\.actor\/environment\.json` was not written\.$/)
      factory.claude([{ stage: 'recipe', recipe: { services: [{ name: 'Not A Name', image: 'x' }] } }])
      const unreadable = await factory.until((await factory.request('flaky', 'Add a metric.')).id, 'failed')
      assert.match(JSON.parse(unreadable.error!).en, /The service name "Not A Name" cannot be used/)
    })
  })

  describe('one that a stage finds wrong', () => {
    let task: Task

    before(async () => {
      await post('/api/recipes/plain', { checks: ['echo tested'] })
      // A stage that writes a recipe of its own into the clone: nothing reads it.
      const other = { services: [], env: {}, setup: ['echo built'], checks: ['echo tested'], secrets: [], caches: [], missing: [], known: [], notes: '' }
      factory.claude([{ stage: 'verify', write: { '.actor/environment.json': JSON.stringify(other) } }])
      task = await reviewed('plain', 'Add a target.')
    })

    it('is told to the stages as it is, and not to be corrected by them', () => {
      const briefing = factory.stages(task.id)[0].system as string
      assert.match(briefing, /\nNo check is known to fail on the unchanged code\. A failure counts as the change's doing until you have seen /)
      assert.doesNotMatch(briefing, /environment\.json|correct that file/)
      assert.doesNotMatch(factory.stages(task.id)[0].prompt as string, /recipe/)
    })

    it('stays as the operator has it: a recipe changes on the settings page, and no task proposes another', async () => {
      assert.deepEqual((await recipeOf('plain')).setup, [])
      assert.ok(!factory.notes(task.id).some(note => /recipe/i.test(note)), factory.notes(task.id).join('\n'))
      assert.equal((await post('/api/recipes/plain/proposal', { accept: true })).status, 404)
      assert.deepEqual(Object.keys((await factory.api('/api/improvements')).body).sort(), ['auto', 'look', 'proposals', 'signedIn'])
    })
  })

  describe('a service started from another repository of the definition', () => {
    let task: Task

    before(async () => {
      factory.claude([])
      const recipe = { services: [{ name: 'api', repository: 'acme/api', command: 'npm start', port: 8080, env: { PORT: '8080' } }] }
      assert.equal((await post('/api/recipes/plain', recipe)).status, 200)
      task = await reviewed('plain', 'Call the API.')
    })

    it('gets a clone and an environment of its own beside the task, without Claude Code in it', () => {
      assert.ok(existsSync(join(factory.data, 'work', task.id, 'svc-api', 'package.json')))
      const names = factory.docker().containers.map(container => container.name)
      assert.ok(names.includes(`actor-${task.id}-svc-api`) && names.includes(`actor-${task.id}-plain`), names.join(' '))
      const inService = factory.calls('devcontainer').filter(call => call.container === `actor-${task.id}-svc-api`)
      assert.ok(!inService.some(call => (call.exec as string[]).join(' ').includes('command -v claude')))
    })

    it('is started with its command and its variables, and reached by its name', () => {
      const start = factory.calls('devcontainer').find(call => call.service === 'npm start')!
      assert.ok(start.args.includes('PORT=8080'))
      const notes = factory.notes(task.id)
      for (const note of ['Bringing up api (acme/api)', 'Starting api: npm start', 'api is listening on :8080'])
        assert.ok(notes.includes(`info prepare: ${note}`), note)
      assert.match(factory.stages(task.id)[0].system as string, /\n- api:8080 \(acme\/api\)\n/)
    })

    it('goes away with the task', async () => {
      await factory.act(task, 'discard')
      await factory.until(task.id, 'discarded')
      await factory.eventually(() => !existsSync(join(factory.data, 'work', task.id)), "the task's folder to be removed")
      assert.deepEqual(
        factory.docker().containers.filter(container => container.name.includes(task.id)),
        [],
      )
    })

    it('has to be a repository the definition has', async () => {
      const answer = await post('/api/recipes/plain', { services: [{ name: 'api', repository: 'acme/elsewhere', command: 'npm start' }] })
      assert.equal(answer.status, 400)
      assert.match(answer.body.error.en, /^api: acme\/elsewhere is not in the factory's definition\./)
    })
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
