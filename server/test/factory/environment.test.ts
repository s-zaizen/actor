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
      const notes = factory.notes(task.id)
      assert.ok(notes.includes("info prepare: Starting the environment: the repository's devcontainer"))
      assert.ok(notes.includes('info prepare: Running the creation script of the environment: postCreateCommand'))
      assert.equal(readFileSync(join(home(task), 'created'), 'utf8'), 'created\n')
    })

    it('started from the saved environment the next time, with the creation scripts not run again', async () => {
      const task = await reviewed('own', 'Add another script.')
      const [config] = started(task)
      assert.match(config.image, /^actor-env-acme-own:[0-9a-f]{12}$/)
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
      assert.match(written, /\n {2}web:\n {4}network_mode: !reset null\n {4}ports: !override \[\]\n {4}mem_limit: 8192m\n/)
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

    it('never part of the change: what actor writes into the clone is kept from git', async () => {
      const task = await reviewed('plain', 'Add nothing.')
      assert.ok(existsSync(join(clone(task), '.devcontainer', '.actor.devcontainer.json')))
      assert.ok(existsSync(join(clone(task), '.actor', 'environment.json')))
      assert.equal((await factory.api(`/api/tasks/${task.id}/diff`)).body.diff, '')
    })
  })

  it('left nothing in the folder of saved environments but one for each repository that ran', () => {
    const saved = readdirSync(join(factory.data, 'snapshots')).map(file => file.split('@')[0])
    assert.deepEqual([...new Set(saved)].length, saved.length)
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
