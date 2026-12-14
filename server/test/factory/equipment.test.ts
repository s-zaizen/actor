import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * What a task's environment is given besides the repository (the skills and tools that are on), and what a
 * stage hands back besides words: the pictures it took.
 */
describe("what goes into a task's environment, and the pictures that come out", () => {
  let factory: Factory
  let task: Task

  const skill = '---\nname: writing\ndescription: Write plainly.\n---\n\nSay it in plain words.\n'
  /** A picture of one pixel. */
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
  const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
  /** The home of the task's stand-in container: where Claude Code keeps its skills. */
  const home = () => join(factory.standins.dir, 'homes', `actor-${task.id}-app`)
  /** A section of a stage's report in the task's record. */
  const section = (stage: string, title: string) => {
    const reports = factory.record(task.id).filter(event => event.stage === stage && (event.data as { level?: string }).level === 'report')
    const { sections } = reports.at(-1)!.data as { sections: { title: { en: string }; value: any }[] }
    return sections.find(found => found.title.en === title)!.value
  }

  before(async () => {
    factory = await Factory.start({
      repositories: {
        'acme/app': { 'index.html': '<h1>app</h1>\n' },
        'acme/skills': { 'writing/SKILL.md': skill, 'writing/reference/style.md': '# Style\n' },
      },
    })
    const sha = factory.remote('acme/skills').head()
    assert.equal((await post('/api/skills', { github: 'acme/skills', sha, path: 'writing' })).status, 200)
    assert.equal((await post('/api/tools/rtk/enabled', { enabled: true })).status, 200)
    factory.claude([
      {
        stage: 'verify',
        write: { '.actor/shots/home.png': `base64:${png}`, 'notes.txt': 'Looked at the page.\n' },
        answer: {
          verify: {
            screens: [
              { path: '.actor/shots/home.png', caption: 'The home page, with its heading.' },
              // Neither is a picture in the clone: they stay what Claude Code said, with nothing to show.
              { path: '../../../secrets.png', caption: 'Outside the clone.' },
              { path: 'notes.txt', caption: 'Not a picture.' },
            ],
          },
        },
      },
    ])
    task = await factory.until((await factory.request('app', 'Make the heading larger.')).id, 'review')
  })

  after(() => factory.stop())

  describe('skills and tools', () => {
    it('puts the skills that are on where Claude Code looks for them, outside the clone', () => {
      assert.equal(readFileSync(join(home(), '.claude/skills/writing/SKILL.md'), 'utf8'), skill)
      assert.equal(readFileSync(join(home(), '.claude/skills/writing/reference/style.md'), 'utf8'), '# Style\n')
      assert.ok(!existsSync(join(factory.data, 'work', task.id, 'app', '.actor', 'skills')))
    })

    it('goes on without a tool that cannot be installed, and says so', () => {
      const failure = factory.notes(task.id).find(note => note.startsWith('error prepare: rtk (OSS edition) could not be installed.'))!
      assert.match(failure, /This task goes on without it\.\n[\s\S]*curl: \(6\) Could not resolve host/)
      assert.equal(task.status, 'review')
      // Claude Code is told of the tools it has, and of no other.
      assert.doesNotMatch(factory.stages(task.id)[0].system as string, /A hook named rtk/)
    })

    it("says in the environment's report what the task was given", () => {
      const sha = factory.remote('acme/skills').head()
      assert.deepEqual(section('prepare', 'Skills and tools'), [`writing@${sha.slice(0, 7)}`])
    })

    it('keeps the tools in a cache of the repository, for its next task to find them installed', () => {
      const [volume] = factory.docker().volumes
      assert.deepEqual([volume.labels['actor.repository'], volume.labels['actor.path']], ['acme/app', '/opt/actor-tools'])
      const up = factory.calls('devcontainer').find(call => call.args[0] === 'up')!
      assert.ok((up.config as { mounts: string[] }).mounts.includes(`source=${volume.name},target=/opt/actor-tools,type=volume`))
    })

    it('carries neither into the changes', async () => {
      const { diff } = (await factory.api(`/api/tasks/${task.id}/diff`)).body
      assert.match(diff, /notes\.txt/)
      assert.doesNotMatch(diff, /SKILL\.md|shots|home\.png/)
    })
  })

  describe('the pictures a stage lists in its report', () => {
    it('are taken from the clone to the server, which keeps them with the task', () => {
      assert.deepEqual(readFileSync(join(factory.data, 'shots', task.id, 'verify-0.png')), Buffer.from(png, 'base64'))
    })

    it('are named in the report as the server keeps them; what was no picture of the clone has no name', () => {
      assert.deepEqual(section('verify', 'Screens'), [
        { path: '.actor/shots/home.png', caption: 'The home page, with its heading.', name: 'verify-0.png' },
        { path: '../../../secrets.png', caption: 'Outside the clone.' },
        { path: 'notes.txt', caption: 'Not a picture.' },
      ])
    })

    it('are served to the page under that name', async () => {
      const response = await fetch(`${factory.url}/api/tasks/${task.id}/shots/verify-0.png`)
      assert.deepEqual([response.status, response.headers.get('content-type')], [200, 'image/png'])
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(png, 'base64'))
      for (const name of ['verify-1.png', 'verify-0.gif', '..%2F..%2Factor.db'])
        assert.equal((await factory.api(`/api/tasks/${task.id}/shots/${name}`)).status, 404, name)
    })

    it('are told of in the pull request by what each shows', () => {
      assert.match(task.summary!, /## Screens\n\n- The home page, with its heading\.\n- Outside the clone\.\n- Not a picture\.\n/)
    })
  })

  describe('a skill that is turned off', () => {
    before(async () => {
      await post('/api/skills/writing/enabled', { enabled: false })
      await post('/api/tools/rtk/enabled', { enabled: false })
      await factory.act(task, 'message', { text: 'Larger still.' })
      task = await factory.until(task.id, 'review')
    })

    it('is taken out of the environment of a task that goes on', () => {
      assert.ok(!existsSync(join(home(), '.claude/skills/writing')))
      assert.deepEqual(section('prepare', 'Skills and tools'), [])
    })

    it('is given to no new task', async () => {
      const other = await factory.until((await factory.request('app', 'Add a footer.')).id, 'review')
      assert.ok(!existsSync(join(factory.standins.dir, 'homes', `actor-${other.id}-app`, '.claude/skills/writing')))
    })
  })

  it('asked nothing of the stand-ins that they do not know', () => {
    assert.deepEqual(factory.notUnderstood(), [])
  })
})
