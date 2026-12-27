import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * What a task's work runs in: the environment the repository's own files call for, saved for the next task once it
 * has been created. What a recipe puts beside it is in `recipe.test.ts`.
 */
describe("a task's environment", () => {
  let factory: Factory

  const reviewed = async (repo: string, request: string) => factory.until((await factory.request(repo, request)).id, 'review')
  /** The configurations the environment of a task was started from, oldest first. */
  const started = (task: Task) =>
    factory
      .calls('devcontainer')
      .filter(call => call.args[0] === 'up' && call.args[2].includes(`/work/${task.id}/`))
      .map(call => call.config as Record<string, any>)
  const clone = (task: Task) => join(factory.data, 'work', task.id, task.repo)
  /** The home of the task's stand-in container, where its commands leave what they write outside the clone. */
  const home = (task: Task) => join(factory.standins.dir, 'homes', `actor-${task.id}-${task.repo}`)

  before(async () => {
    factory = await Factory.start({
      repositories: {
        'acme/plain': { 'README.md': '# plain\n' },
        'acme/own': {
          '.devcontainer/devcontainer.json': JSON.stringify({
            // Comments are allowed in this file.
            image: 'ghcr.io/acme/dev:1',
            forwardPorts: [3000],
            remoteEnv: { EDITOR: 'vi' },
            postCreateCommand: 'echo created >> "$HOME/created"',
          }).replace('{', "{ // the team's own\n"),
          'package.json': '{}\n',
        },
        'acme/composed': {
          'compose.yaml': 'services:\n  db:\n    image: postgres:16\n  web:\n    build: .\n    ports: ["8080:8080"]\n',
          Dockerfile: 'FROM node:22\n',
        },
        'acme/built': { Dockerfile: 'FROM rust:1\n', 'Cargo.toml': '[package]\nname = "built"\n' },
        // An image whose first process is systemd, which an init in front of it would displace.
        'acme/initless': { '.devcontainer/devcontainer.json': JSON.stringify({ image: 'ghcr.io/acme/systemd:1', init: false }) },
        'acme/tooled': { 'README.md': '# tooled\n' },
        'acme/fresh': { 'README.md': '# fresh\n' },
        'acme/twins': { 'README.md': '# twins\n' },
      },
    })
  })

  after(() => factory.stop())

  describe('is what the repository calls for', () => {
    it("the repository's own devcontainer when it has one, without the ports it would open on the node", async () => {
      const task = await reviewed('own', 'Add a script.')
      const [config] = started(task)
      assert.equal(config.image, 'ghcr.io/acme/dev:1')
      assert.equal(config.forwardPorts, undefined)
      assert.equal(config.remoteEnv.EDITOR, 'vi')
      assert.deepEqual(config.runArgs.slice(0, 2), ['--name', `actor-${task.id}-own`])
      // With an init first, which reaps what a process whose parent ended first leaves behind.
      assert.equal(config.init, true)
      const notes = factory.notes(task.id)
      assert.ok(notes.includes("info prepare: Starting the environment: the repository's devcontainer"))
      assert.ok(notes.includes('info prepare: Running the creation script of the environment: postCreateCommand'))
      assert.equal(readFileSync(join(home(task), 'created'), 'utf8'), 'created\n')
    })

    it('without an init where the repository says it brings its own', async () => {
      const task = await reviewed('initless', 'Add a unit.')
      const [config] = started(task)
      assert.equal(config.init, false)
    })

    it('started from the saved environment the next time, with the creation scripts not run again', async () => {
      const task = await reviewed('own', 'Add another script.')
      const [config] = started(task)
      assert.match(config.image, /^actor-env-acme-own:[0-9a-f]{12}$/)
      assert.equal(config.init, true)
      assert.equal(config.postCreateCommand, undefined)
      assert.ok(!existsSync(join(home(task), 'created')))
      // The saved environment does not say that its creation scripts are still to run.
      const [saved] = factory.docker().images.filter(image => image.name.startsWith('actor-env-acme-own:'))
      assert.deepEqual(JSON.parse(saved.labels['devcontainer.metadata']), [{ id: 'standin' }, {}])
    })

    it("the service of the repository's Compose file that is built from it, with the clone mounted and no port on the node", async () => {
      const task = await reviewed('composed', 'Add a route.')
      const [config] = started(task)
      assert.equal(config.service, 'web')
      assert.equal(config.workspaceFolder, '/workspace')
      const [own, override] = config.dockerComposeFile
      assert.equal(own, join(clone(task), 'compose.yaml'))
      const written = readFileSync(override, 'utf8')
      assert.match(written, new RegExp(`^name: actor-${task.id}-composed\n`))
      assert.match(written, /\n {2}web:\n {4}network_mode: !reset null\n {4}ports: !override \[\]\n {4}init: true\n {4}mem_limit: 8192m\n/)
      assert.ok(written.includes(`      - "${clone(task)}:/workspace"`))
      // The other services of the project lose their ports and fixed names as well.
      assert.match(written, /\n {2}db:\n {4}ports: !override \[\]\n {4}container_name: !reset null\n/)
      assert.ok(factory.notes(task.id).includes('info prepare: Starting the environment: web of compose.yaml'))
    })

    it('the next candidate when Claude Code cannot run in the first, which the task then keeps to', async () => {
      factory.standins.break('devcontainer up', { times: 1, message: 'no matching manifest for linux/arm64' })
      const task = await reviewed('built', 'Add a flag.')
      const notes = factory.notes(task.id)
      assert.ok(notes.includes('info prepare: It cannot run in Dockerfile, so the next candidate is tried'))
      assert.ok(notes.includes('info prepare: Starting the environment: the standard image (Rust)'))
      const [first, second] = started(task)
      assert.deepEqual(first.build, { dockerfile: join(clone(task), 'Dockerfile'), context: clone(task) })
      assert.deepEqual(second.features, { 'ghcr.io/devcontainers/features/rust:1': {} })
      assert.equal(readFileSync(join(factory.data, 'work', task.id, '.environment-built'), 'utf8'), 'image')
    })

    it('from the environment saved as that later candidate without one task waiting for another: it is there', async () => {
      // Two that start together. A look for the first candidate's saved environment alone finds none, task after
      // task, and each would hold the others back through all of its own start.
      const [one, other] = await Promise.all([reviewed('built', 'Add a switch.'), reviewed('built', 'Add a knob.')])
      for (const task of [one, other])
        assert.ok(!factory.notes(task.id).some(note => note.includes('Another task is making')), factory.notes(task.id).join('\n'))
    })

    it('never part of the change: what actor writes into the clone is kept from git', async () => {
      const task = await reviewed('plain', 'Add nothing.')
      assert.ok(existsSync(join(clone(task), '.devcontainer', '.actor.devcontainer.json')))
      assert.ok(existsSync(join(clone(task), '.actor', 'environment.json')))
      assert.equal((await factory.api(`/api/tasks/${task.id}/diff`)).body.diff, '')
    })
  })

  describe("with what the repository's recipe wants installed in it", () => {
    const post = (path: string, body: unknown) => factory.api(path, { method: 'POST', body })
    /** The saved environments of the repository on the node, as created and with installs. */
    const saved = () =>
      factory
        .docker()
        .images.map(image => image.name)
        .filter(name => name.startsWith('actor-env-acme-tooled:'))
    const installing = (task: Task) => factory.notes(task.id).filter(note => note.startsWith('info prepare: Install: '))
    let first: Task
    let second: Task

    before(async () => {
      const recipe = { install: ['echo browser >> "$HOME/installed"'], setup: ['echo dependencies >> "$HOME/setup"'], notes: 'It needs a browser.' }
      assert.equal((await post('/api/recipes/tooled', recipe)).status, 200)
      first = await reviewed('tooled', 'Add a page.')
      second = await reviewed('tooled', 'Add another page.')
    })

    it('installs it in the environment as it was created, before the setup, and saves the environment with it beside the one as created', () => {
      const notes = factory.notes(first.id)
      const [install, save, setup] = [
        'Install: echo browser >> "$HOME/installed"',
        'Saving the finished environment for the next task',
        'Setup: echo dependencies >> "$HOME/setup"',
      ].map(text => notes.lastIndexOf(`info prepare: ${text}`))
      assert.ok(install >= 0 && install < save && save < setup, notes.join('\n'))
      assert.equal(readFileSync(join(home(first), 'installed'), 'utf8'), 'browser\n')
      // Nothing was saved for the repository yet: its environment was created from the start.
      assert.equal(started(first)[0].image, 'mcr.microsoft.com/devcontainers/base:ubuntu')
    })

    it('starts the next task from the environment saved with it, and installs nothing again', () => {
      assert.match(started(second)[0].image, /^actor-env-acme-tooled:[0-9a-f]{12}-[0-9a-f]{12}$/)
      assert.ok(factory.notes(second.id).includes('info prepare: Starting the environment: the standard image (from the saved environment)'))
      assert.deepEqual(installing(second), [])
      // The stand-in for Docker keeps no files in an image; the real one has what was installed in it.
      assert.ok(!existsSync(join(home(second), 'installed')))
      assert.equal(readFileSync(join(home(second), 'setup'), 'utf8'), 'dependencies\n')
      assert.deepEqual(
        saved().map(name => name.split(':')[1].length),
        [12, 25],
      )
    })

    it('tells the stages what was installed', () => {
      const briefing = factory.stages(second.id)[0].system as string
      assert.match(briefing, /These were installed in the environment, and are there from its start:\n- echo browser >> "\$HOME\/installed"\n/)
    })

    it('installs anew, from the environment as it was created, when the recipe wants something else, and keeps one of each', async () => {
      const before = saved()
      await post('/api/recipes/tooled', { install: ['echo fonts >> "$HOME/installed"'], setup: ['echo dependencies >> "$HOME/setup"'] })
      const third = await reviewed('tooled', 'Add a third page.')
      assert.equal(started(third)[0].image, before[0])
      assert.equal(readFileSync(join(home(third), 'installed'), 'utf8'), 'fonts\n')
      const now = saved()
      assert.deepEqual([now.length, now[0]], [2, before[0]])
      assert.notEqual(now[1], before[1])
      assert.match(now[1], /^actor-env-acme-tooled:[0-9a-f]{12}-[0-9a-f]{12}$/)
    })

    it('does not install again when the task is sent back', async () => {
      await factory.act(second, 'message', { text: 'And a footer.' })
      second = await factory.until(second.id, 'review')
      assert.deepEqual(installing(second), [])
    })

    it('is not saved from the environment in which the agent wrote the recipe: the task after it installs and saves', async () => {
      const images = () =>
        factory
          .docker()
          .images.map(image => image.name)
          .filter(name => name.startsWith('actor-env-acme-fresh:'))
      factory.claude([{ stage: 'recipe', recipe: { install: ['echo browser >> "$HOME/installed"'] } }])
      const writer = await reviewed('fresh', 'Add a page.')
      assert.equal(readFileSync(join(home(writer), 'installed'), 'utf8'), 'browser\n')
      assert.deepEqual(
        images().map(name => name.split(':')[1].length),
        [12],
      )
      const next = await reviewed('fresh', 'Add another page.')
      assert.equal(started(next)[0].image, images()[0])
      assert.deepEqual(installing(next), ['info prepare: Install: echo browser >> "$HOME/installed"'])
      assert.deepEqual(
        images().map(name => name.split(':')[1].length),
        [12, 25],
      )
      factory.claude([])
    })

    it('fails the task with what the command said when an install fails', async () => {
      await post('/api/recipes/tooled', { install: ['echo no such package >&2; exit 3'] })
      const task = await factory.until((await factory.request('tooled', 'Add a fourth page.')).id, 'failed')
      assert.match(
        factory.notes(task.id).at(-1)!,
        /^error prepare: The environment could not be prepared\.\nThe install command "echo no such package >&2; exit 3" failed \(exit code 3\)\.\nno such package$/,
      )
      // Nothing was saved of an environment whose install did not come through.
      assert.equal(saved().length, 2)
    })
  })

  it('is made by one task where none is saved, while a task that started beside it waits and then starts from what the first saved', async () => {
    // The first is held while it writes the repository's recipe, with the environment made and not yet done with.
    factory.claude([{ stage: 'recipe', times: 1, hold: 'made' }])
    const first = await factory.request('twins', 'Add a file.')
    await factory.eventually(
      () => factory.calls('claude').some(call => call.kind === 'recipe' && call.cwd.includes(`/work/${first.id}/`)),
      'the first to be making',
    )
    const second = await factory.request('twins', 'Add another file.')
    await factory.eventually(
      () => factory.notes(second.id).some(note => note.includes("Another task is making this repository's environment")),
      'the second to wait',
    )
    assert.deepEqual(started(second), [])
    factory.release('made')
    const [one, other] = await Promise.all([factory.until(first.id, 'review'), factory.until(second.id, 'review')])
    // One environment was created; the other task's was started from the image that saved it.
    assert.doesNotMatch(started(one)[0].image, /^actor-env-/)
    assert.match(started(other)[0].image, /^actor-env-acme-twins:[0-9a-f]{12}$/)
    assert.equal(factory.notes(other.id).filter(note => note.includes('Saving the finished environment')).length, 0)
    // Where one is saved, nobody waits: a third starts from it at once.
    const third = await reviewed('twins', 'And one more.')
    assert.ok(!factory.notes(third.id).some(note => note.includes('Another task is making')))
  })

  it('left nothing in the folder of saved environments but one for each repository that ran, and one more with what a recipe had installed', async () => {
    await factory.eventually(
      () => readdirSync(join(factory.data, 'snapshots')).some(file => /^actor-env-acme-tooled@[0-9a-f]{12}-[0-9a-f]{12}\.tar$/.test(file)),
      'the environment saved with installs',
    )
    const kinds = readdirSync(join(factory.data, 'snapshots')).map(
      file => `${file.split('@')[0]} ${file.split('@')[1].includes('-') ? 'with installs' : 'as created'}`,
    )
    assert.deepEqual([...new Set(kinds)].length, kinds.length)
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
