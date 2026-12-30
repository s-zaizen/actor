import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory, MODEL, shippedFor } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * What the page asks the server besides running tasks: asking for one, what can be done to one, its record as a
 * stream, the definition, each repository's variables and recipe, the connections, the skills and tools, and
 * the figures. The factory here has no node, so a task gets no further than the line.
 */
describe("the page's API", () => {
  let factory: Factory

  const get = (path: string) => factory.api(path)
  const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
  const repository = async (name: string) => (await get('/api/config')).body.repositories.find((repo: { name: string }) => repo.name === name)
  /** A task that waits in the line. */
  const queued = async (prompt: string) => factory.request('app', prompt)

  const skill = '---\nname: writing\ndescription: Write plainly.\n---\n\nSay it in plain words.\n'

  before(async () => {
    factory = await Factory.start({
      repositories: {
        'acme/app': { 'README.md': '# app\n', '.github/pull_request_template.md': '## What changed\n\n<!-- what -->\n' },
        'acme/lib': { 'README.md': '# lib\n' },
        'acme/skills': { 'README.md': '# skills\n', 'writing/SKILL.md': skill, 'writing/scripts/check.sh': 'exit 0\n' },
      },
      definition: shippedFor({ app: 'acme/app' }),
      local: false,
    })
  })

  after(() => factory.stop())

  describe('a request for a task', () => {
    it('needs words, and a repository of the definition', async () => {
      assert.deepEqual(await post('/api/tasks', { repo: 'app' }).then(answer => [answer.status, answer.body.error]), [400, 'A task needs a request.'])
      assert.deepEqual(await post('/api/tasks', { repo: 'app', prompt: '  \n ' }).then(answer => answer.status), 400)
      assert.deepEqual(await post('/api/tasks', { prompt: 'Add a licence.' }).then(answer => [answer.status, answer.body.error]), [
        400,
        'Choose a repository from factory.yaml.',
      ])
      assert.equal((await post('/api/tasks', { repo: 'lib', prompt: 'Add a licence.' })).status, 400)
      // A name every object has something under is no repository either.
      assert.equal((await post('/api/tasks', { repo: 'constructor', prompt: 'Add a licence.' })).status, 400)
    })

    it('is named by its first line, cut to a hundred characters, and waits in the line', async () => {
      const long = `${'word '.repeat(30)}end`
      const task = await queued(`  ${long}\n\nAnd more below.`)
      assert.equal(task.title, long.slice(0, 100).trim())
      assert.equal(task.prompt, `${long}\n\nAnd more below.`)
      assert.deepEqual([task.status, task.node, task.cost_usd], ['queued', null, 0])
      assert.match(task.id, /^t[a-z0-9]+$/)
    })

    it('can start a goal, whose own first run it then is, or be one more part of a goal there is', async () => {
      const asked = {
        repo: 'app',
        prompt: 'A page that greets in five languages.\n\nStart with English.',
        goal: 'new',
        effort: 'high',
        hold: 'plan',
        gates: 'on',
      }
      const first = (await post('/api/tasks', asked)).body
      assert.match(first.goal, /^g[a-z0-9]+$/)
      // What is started is the goal's own run: named after the goal, and never waiting on the way, whatever was asked.
      assert.deepEqual(
        [first.role, first.title, first.prompt, first.hold, first.gates, first.effort],
        ['factory', 'A page that greets in five languages. #1', asked.prompt, null, 'off', 'high'],
      )
      const [goal] = (await get('/api/goals')).body
      assert.deepEqual(
        { ...goal, created_at: '', updated_at: '' },
        {
          id: first.goal,
          title: 'A page that greets in five languages.',
          prompt: asked.prompt,
          repo: 'app',
          status: 'active',
          reason: null,
          // The model and effort chosen with it are kept for the tasks it will have.
          model: null,
          effort: 'high',
          conditions: 0,
          rounds: [],
          planned: 0,
          // The factory carries it through, and has left none of its tasks to the operator.
          carried: true,
          handed: [],
          queued: [],
          created_at: '',
          updated_at: '',
        },
      )
      const second = (await post('/api/tasks', { repo: 'app', prompt: 'Greet in French.', goal: goal.id })).body
      assert.equal(second.goal, goal.id)
      assert.equal((await queued('Stands alone.')).goal, null)
      // Listed with its goal, as the page groups by.
      const listed = (await get('/api/tasks')).body.filter((task: { goal: string | null }) => task.goal === goal.id)
      assert.deepEqual(listed.map((task: { id: string }) => task.id).sort(), [first.id, second.id].sort())
      assert.equal((await get('/api/goals')).body.length, 1)
    })

    it("is refused as a part of a goal there is not, or of one that is another repository's", async () => {
      const { goal } = (await post('/api/tasks', { repo: 'app', prompt: 'Another goal.', goal: 'new' })).body
      const missing = await post('/api/tasks', { repo: 'app', prompt: 'A part.', goal: 'g-none' })
      assert.deepEqual([missing.status, missing.body.error.en], [404, 'No such goal.'])
      const config = (await get('/api/config')).body
      const rows = [...config.repositories, { name: 'lib', github: 'acme/lib', base: 'main' }]
      assert.equal((await post('/api/factory', { repositories: rows, model: config.model, stages: config.stages })).status, 200)
      const elsewhere = await post('/api/tasks', { repo: 'lib', prompt: 'A part.', goal })
      assert.deepEqual([elsewhere.status, elsewhere.body.error.en], [400, 'This goal is about app.'])
      assert.equal((await post('/api/factory', { repositories: config.repositories, model: config.model, stages: config.stages })).status, 200)
    })

    it('can be told to wait after a stage, but not after the last or one there is not', async () => {
      assert.equal((await factory.request('app', 'Add a licence.', { hold: 'plan' })).hold, 'plan')
      const last = await post('/api/tasks', { repo: 'app', prompt: 'Add a licence.', hold: 'verify' })
      assert.deepEqual([last.status, last.body.error.en], [400, 'The task cannot wait after "verify". Choose a workflow before the last.'])
      assert.equal((await post('/api/tasks', { repo: 'app', prompt: 'Add a licence.', hold: 'deploy' })).status, 400)
    })

    it('can name a model and an effort of its own, when they can be one', async () => {
      const task = await factory.request('app', 'Add a licence.', { model: ' claude-opus-5-5 ', effort: 'xhigh' })
      assert.deepEqual([task.model, task.effort], ['claude-opus-5-5', 'xhigh'])
      const effort = await post('/api/tasks', { repo: 'app', prompt: 'Add a licence.', effort: 'enormous' })
      assert.deepEqual([effort.status, effort.body.error.en], [400, 'effort is one of low, medium, high, xhigh, max.'])
      const model = await post('/api/tasks', { repo: 'app', prompt: 'Add a licence.', model: 'two words' })
      assert.deepEqual([model.status, model.body.error.en], [400, 'A model name cannot have spaces.'])
    })

    it('is estimated by the runs of its stages before, with the model and effort it would be started with', async () => {
      // No stage has run with this effort, and none of them is counted.
      const answer = await get('/api/estimate?repo=app&effort=max')
      assert.equal(answer.status, 200)
      assert.deepEqual([answer.body.cost, answer.body.seconds, answer.body.runs], [0, 0, 0])
      assert.ok(answer.body.missing.length > 0)
      assert.equal((await get('/api/estimate?repo=nowhere')).status, 400)
      const effort = await get('/api/estimate?repo=app&effort=enormous')
      assert.deepEqual([effort.status, effort.body.error.en], [400, 'effort is one of low, medium, high, xhigh, max.'])
    })

    it('comes with at most two hundred files', async () => {
      const form = new FormData()
      form.set('repo', 'app')
      form.set('prompt', 'Import these.')
      for (let index = 0; index < 201; index++) form.append('files', new File(['x'], `file-${index}.txt`))
      const answer = await factory.api('/api/tasks', { body: form })
      assert.deepEqual([answer.status, answer.body.error.en], [400, 'At most 200 files can be attached.'])
    })
  })

  describe('a task', () => {
    let task: Task

    before(async () => {
      task = await queued('Add a changelog.')
    })

    it('is listed with the others, newest first, without the body of its pull request', async () => {
      const { body } = await get('/api/tasks')
      assert.equal(body[0].id, task.id)
      assert.ok(body.length > 1)
      assert.ok(!('pr_body' in body[0]) && !('diff' in body[0]))
      assert.ok('pr_body' in (await get(`/api/tasks/${task.id}`)).body)
    })

    it('is not there under an ID that is not one', async () => {
      for (const path of ['', '/diff', '/comparison', '/events', '/events/1', '/export'])
        assert.equal((await get(`/api/tasks/tnothing${path}`)).status, 404, path || '(the task)')
      for (const action of ['approve', 'message', 'retry', 'stop', 'discard', 'repeat'])
        assert.equal((await post(`/api/tasks/tnothing/${action}`)).status, 404, action)
      assert.equal((await get(`/api/tasks/${task.id}/shots/plan-0.png`)).status, 404)
    })

    it('takes only what can be done to it where it stands', async () => {
      for (const action of ['approve', 'retry', 'message']) {
        const answer = await factory.act(task, action, { text: 'Hello.' })
        assert.deepEqual([answer.status, answer.body.error], [409, 'Not possible while the task is queued.'], action)
      }
      assert.equal((await factory.act(task, 'stop')).status, 200)
      task = await factory.until(task.id, 'failed')
      assert.equal((await factory.act(task, 'stop')).status, 409)
      assert.equal((await factory.act(task, 'retry')).status, 200)
      assert.equal((await factory.task(task.id)).status, 'queued')
    })

    it('is written out as one file: itself on the first line, then each of its events whole', async () => {
      const response = await fetch(`${factory.url}/api/tasks/${task.id}/export`, { headers: factory.signedIn })
      assert.equal(response.headers.get('content-disposition'), `attachment; filename="actor-${task.id}.jsonl"`)
      const lines = (await response.text())
        .trimEnd()
        .split('\n')
        .map(line => JSON.parse(line))
      assert.equal(lines[0].task.id, task.id)
      assert.ok(lines.length > 1)
      assert.ok(lines.slice(1).every(line => line.task_id === task.id && line.seq > 0 && line.data))
    })

    it('has no changes to show before it has a clone', async () => {
      assert.deepEqual((await get(`/api/tasks/${task.id}/diff`)).body, { diff: null, live: false })
    })

    describe('its record, as a stream', () => {
      interface Sent {
        event: string
        id?: string
        data: any
      }

      /** Read the stream until `enough` holds, then hang up. */
      async function stream(path: string, enough: (sent: Sent[]) => boolean, headers: Record<string, string> = {}): Promise<Sent[]> {
        const hangUp = new AbortController()
        const response = await fetch(`${factory.url}${path}`, { headers, signal: AbortSignal.any([hangUp.signal, AbortSignal.timeout(10_000)]) })
        const sent: Sent[] = []
        let text = ''
        const decoder = new TextDecoder()
        try {
          for await (const chunk of response.body!) {
            text += decoder.decode(chunk, { stream: true })
            for (let end = text.indexOf('\n\n'); end !== -1; end = text.indexOf('\n\n')) {
              const fields = Object.fromEntries(
                text
                  .slice(0, end)
                  .split('\n')
                  .map(line => [line.slice(0, line.indexOf(': ')), line.slice(line.indexOf(': ') + 2)]),
              )
              text = text.slice(end + 2)
              sent.push({ event: fields.event, id: fields.id, data: JSON.parse(fields.data) })
              if (enough(sent)) {
                hangUp.abort()
                return sent
              }
            }
          }
        } catch (error) {
          if (!hangUp.signal.aborted) throw error
        }
        return sent
      }

      const notes = (sent: Sent[]) => sent.filter(entry => entry.event === 'event').map(entry => entry.data.data.text.en ?? entry.data.data.text)

      it('begins with what is in the record already, each event under its number, and says what the task is doing right now', async () => {
        const sent = await stream(`/api/tasks/${task.id}/events`, all => all.some(entry => entry.event === 'progress'))
        assert.deepEqual(notes(sent), [
          'There are no nodes. Add one under "Where tasks run" in the factory\'s settings.',
          'Stopped.',
          'There are no nodes. Add one under "Where tasks run" in the factory\'s settings.',
        ])
        assert.deepEqual(
          sent.filter(entry => entry.event === 'event').map(entry => entry.id),
          factory.record(task.id).map(event => String(event.seq)),
        )
        assert.deepEqual(sent.at(-1), { event: 'progress', id: undefined, data: '' })
      })

      it('goes on from where a page left off, by `after` or by the last number the browser saw', async () => {
        const [first, second] = factory.record(task.id)
        const later = (sent: Sent[]) => sent.some(entry => entry.event === 'progress')
        assert.deepEqual(notes(await stream(`/api/tasks/${task.id}/events?after=${second.seq}`, later)).length, 1)
        assert.deepEqual(notes(await stream(`/api/tasks/${task.id}/events`, later, { 'last-event-id': String(first.seq) })).length, 2)
      })

      it('sends what happens while the page listens: each new event, and the task whenever it changes', async () => {
        const listening = stream(`/api/tasks/${task.id}/events?after=${factory.record(task.id).at(-1)!.seq}`, all => all.some(entry => entry.event === 'event'))
        // Let the stream be open before something happens.
        await new Promise(resolve => setTimeout(resolve, 100))
        await factory.act(task, 'stop')
        const sent = await listening
        assert.deepEqual(notes(sent), ['Stopped.'])
        task = await factory.until(task.id, 'failed')
        const changed = await stream(`/api/tasks/${task.id}/events`, all => all.some(entry => entry.event === 'progress'))
        assert.equal(changed.filter(entry => entry.event === 'task').length, 0)
      })

      it('gives one event whole when it is asked for by its number', async () => {
        const [first] = factory.record(task.id)
        assert.deepEqual((await get(`/api/tasks/${task.id}/events/${first.seq}`)).body, { ...first })
        assert.equal((await get(`/api/tasks/${task.id}/events/999999`)).status, 404)
      })
    })

    it('is discarded from wherever it stands, and takes nothing after that', async () => {
      assert.equal((await factory.act(task, 'discard')).status, 200)
      task = await factory.until(task.id, 'discarded')
      assert.equal((await factory.act(task, 'retry')).status, 409)
    })
  })

  describe('the definition', () => {
    it('is given to the page with what belongs to each repository', async () => {
      const { body } = await get('/api/config')
      assert.deepEqual([body.model, body.effort, body.subagents, body.signedIn, body.custom], [MODEL, null, null, true, true])
      assert.deepEqual(
        body.stages.map((stage: { id: string }) => stage.id),
        ['plan', 'implement', 'verify'],
      )
      const [app] = body.repositories
      assert.deepEqual(
        { name: app.name, github: app.github, base: app.base, ownStages: app.ownStages, recipe: app.recipe, env: app.env, resources: app.resources },
        { name: 'app', github: 'acme/app', base: 'main', ownStages: false, recipe: null, env: [], resources: { cpus: 4, memory: 8 } },
      )
      assert.match(app.pr_label, /^!\[Powered by actor\]/)
      assert.match(body.prTemplateDefault, /^## Summary/)
    })

    it('says where a goal stops, and keeps what the operator sets', async () => {
      const config = (await get('/api/config')).body
      assert.deepEqual(config.automatic, { limits: { goal_cost: 20, goal_rounds: 6, task_reworks: 3, daily_cost: 50, stall_rounds: 2, parallel: 3 } })
      const save = (automatic: object) => post('/api/factory', { repositories: config.repositories, model: config.model, stages: config.stages, automatic })
      const set = { limits: { ...config.automatic.limits, goal_cost: 7.5, stall_rounds: 3 } }
      assert.equal((await save(set)).status, 200)
      assert.deepEqual((await get('/api/config')).body.automatic, set)
      // Only what differs from the usual is written down.
      const written = (await get('/api/factory/yaml')).body.text as string
      assert.match(written, /automatic:\n  limits:\n    goal_cost: 7.5\n    stall_rounds: 3\n/)
      // A page from before there were such settings sends none, and they stay. One from before a goal was always
      // carried through sends more (what was handed to a person, whether and how far): that is passed over.
      assert.equal((await post('/api/factory', { repositories: config.repositories, model: config.model, stages: config.stages })).status, 200)
      assert.equal((await get('/api/config')).body.automatic.limits.goal_cost, 7.5)
      const old = { ...set, on: true, reach: 'pr', handOver: { migrations: true }, diffLines: 800 }
      assert.equal((await save(old)).status, 200)
      assert.deepEqual((await get('/api/config')).body.automatic, set)
      assert.doesNotMatch((await get('/api/factory/yaml')).body.text as string, /hand_over|reach|diff_lines/)
      for (const [wrong, said] of [
        [{ ...set, limits: { ...set.limits, goal_rounds: 2.5 } }, /limit goal_rounds is a whole number from 1 up to 1000/],
        [{ ...set, limits: { ...set.limits, daily_cost: 0 } }, /limit daily_cost is a number above 0 up to 100000/],
      ] as const) {
        const refused = await save(wrong)
        assert.equal(refused.status, 400)
        assert.match(refused.body.error.en, said)
      }
      assert.equal((await save(config.automatic)).status, 200)
      assert.doesNotMatch((await get('/api/factory/yaml')).body.text as string, /automatic:/)
    })

    it("has the workflow of a goal's own run: the shipped one until it is changed, and written down only where it differs", async () => {
      const config = (await get('/api/config')).body
      const save = (workflow: object | null | undefined) =>
        post('/api/factory', { repositories: config.repositories, model: config.model, stages: config.stages, automatic: config.automatic, workflow })
      assert.deepEqual(
        [
          config.workflowOwn,
          config.workflow.id,
          config.workflow.effort,
          config.workflow.report.map((section: { key: string; type: string }) => `${section.key}:${section.type}`),
        ],
        [false, 'factory', 'high', ['goal:text', 'conditions:checks', 'tasks:list', 'blocked:list']],
      )
      assert.match(config.workflow.prompt, /^You are the factory of a goal/)
      assert.match(config.workflow.prompt, /\{\{task\}\}\n\n\{\{feedback\}\}\n$/)
      // Sent back as it came, nothing is written: the definition goes on with the shipped one.
      assert.equal((await save(config.workflow)).status, 200)
      assert.equal((await get('/api/config')).body.workflowOwn, false)
      assert.doesNotMatch((await get('/api/factory/yaml')).body.text, /workflow:/)
      // Changed, it is the definition's own, kept as a stage is, with or without the rest of the settings.
      const own = { ...config.workflow, prompt: `Settle at most ten conditions.\n\n${config.workflow.prompt}`, model: 'another-model', effort: 'xhigh' }
      assert.equal((await save(own)).status, 200)
      let now = (await get('/api/config')).body
      assert.deepEqual(
        [now.workflowOwn, now.workflow.model, now.workflow.effort, now.workflow.prompt.split('\n')[0]],
        [true, 'another-model', 'xhigh', 'Settle at most ten conditions.'],
      )
      assert.match(
        (await get('/api/factory/yaml')).body.text,
        /automatic:\n(  .*\n)*  workflow:\n    id: factory\n(    .*\n)*    instructions: \|-?\n      Settle at most ten conditions\./,
      )
      assert.equal((await save(undefined)).status, 200)
      assert.equal((await get('/api/config')).body.workflowOwn, true)
      // actor reads the conditions and the tasks out of its report: a form without them is refused.
      const formless = await save({ ...own, report: own.report.filter((section: { key: string }) => section.key !== 'conditions') })
      assert.equal(formless.status, 400)
      assert.match(formless.body.error.en, /needs a section with the key conditions and the type checks, and one with the key tasks and the type list/)
      // `null` is the shipped one again.
      assert.equal((await save(null)).status, 200)
      now = (await get('/api/config')).body
      assert.deepEqual([now.workflowOwn, now.workflow.prompt], [false, config.workflow.prompt])
    })

    it('has the design template a goal with screens starts from: the shipped one until it is changed, written down only where it differs, and none once emptied', async () => {
      const config = (await get('/api/config')).body
      const save = (template: string | null | undefined) =>
        post('/api/factory', { repositories: config.repositories, model: config.model, stages: config.stages, automatic: config.automatic, template })
      assert.equal(config.template, config.templateShipped)
      assert.match(config.template, /^# Design\n/)
      assert.match(config.template, /\n## Check\n/)
      // Sent back as it came, nothing is written: the definition goes on with the shipped one.
      assert.equal((await save(config.template)).status, 200)
      assert.doesNotMatch((await get('/api/factory/yaml')).body.text, /template:/)
      // Changed, it is the definition's own.
      assert.equal((await save('# Design\n\nDense tables.\n')).status, 200)
      assert.deepEqual(
        [(await get('/api/config')).body.template, (await get('/api/config')).body.templateShipped],
        ['# Design\n\nDense tables.', config.templateShipped],
      )
      assert.match((await get('/api/factory/yaml')).body.text, /automatic:\n(  .*\n)*?  template: \|-?\n    # Design\n/)
      // A page that does not know of it sends none: it stays.
      assert.equal((await save(undefined)).status, 200)
      assert.equal((await get('/api/config')).body.template, '# Design\n\nDense tables.')
      // Emptied, the factory gives none; `null` is the shipped one again.
      assert.equal((await save('')).status, 200)
      assert.equal((await get('/api/config')).body.template, '')
      assert.equal((await save(null)).status, 200)
      assert.equal((await get('/api/config')).body.template, config.templateShipped)
      assert.doesNotMatch((await get('/api/factory/yaml')).body.text, /template:/)
      // It is given to nobody until it is turned on, and stays as it is written meanwhile; a page that does not know of the switch leaves it.
      const turned = (design: boolean | undefined) =>
        post('/api/factory', { repositories: config.repositories, model: config.model, stages: config.stages, automatic: config.automatic, design })
      assert.equal(config.design, false)
      assert.equal((await turned(true)).status, 200)
      assert.deepEqual([(await get('/api/config')).body.design, (await get('/api/config')).body.template], [true, config.templateShipped])
      assert.match((await get('/api/factory/yaml')).body.text, /automatic:\n(  .*\n)*?  design: true\n/)
      assert.equal((await turned(undefined)).status, 200)
      assert.equal((await get('/api/config')).body.design, true)
      assert.equal((await turned(false)).status, 200)
      assert.equal((await get('/api/config')).body.design, false)
      assert.doesNotMatch((await get('/api/factory/yaml')).body.text, /design:/)
    })

    it("takes a repository's line from the page: the factory's workflows by their IDs and the repository's own, and none where it is the factory's line again", async () => {
      const config = (await get('/api/config')).body
      const [first, ...rest] = config.repositories
      const ids: string[] = config.stages.map((stage: { id: string }) => stage.id)
      const save = (line: unknown) => post('/api/factory', { repositories: [{ ...first, line }, ...rest], model: config.model, stages: config.stages })
      const lineOf = async () => (await get('/api/config')).body.repositories[0]
      assert.deepEqual([first.line, first.ownStages], [null, false])
      // One workflow of its own, the others the factory's: only this repository runs on it.
      const own = { ...config.stages.at(-1), prompt: `Check twice.\n${config.stages.at(-1).prompt}` }
      assert.equal((await save([...ids.slice(0, -1), own])).status, 200)
      let now = await lineOf()
      assert.deepEqual(
        [
          now.ownStages,
          now.line.map((entry: string | { id: string }) => (typeof entry === 'string' ? entry : `own ${entry.id}`)),
          now.stages.at(-1).prompt.split('\n')[0],
        ],
        [true, [...ids.slice(0, -1), `own ${ids.at(-1)}`], 'Check twice.'],
      )
      assert.equal((await get('/api/config')).body.stages.at(-1).prompt, config.stages.at(-1).prompt)
      // A page that does not edit lines sends none, and the line stays.
      const { line: _line, ...lineless } = first
      assert.equal((await post('/api/factory', { repositories: [lineless, ...rest], model: config.model, stages: config.stages })).status, 200)
      assert.equal((await lineOf()).ownStages, true)
      // A workflow the factory does not have is refused.
      const unknown = await save([...ids, 'no-such-workflow'])
      assert.equal(unknown.status, 400)
      assert.match(unknown.body.error.en, /the factory has no workflow "no-such-workflow"/)
      // Named one for one in the factory's order, it is no line of its own; so is `null`.
      assert.equal((await save([...ids.slice(0, -1), own])).status, 200)
      assert.equal((await save(ids)).status, 200)
      now = await lineOf()
      assert.deepEqual([now.line, now.ownStages], [null, false])
      assert.equal((await save([...ids.slice(0, -1), own])).status, 200)
      assert.equal((await save(null)).status, 200)
      assert.equal((await lineOf()).ownStages, false)
    })

    it('offers every shipped stage, whatever the definition in use has, for a stage added on the page to start from', async () => {
      const { body } = await get('/api/stage-templates')
      // The shipped line's, then the others that ship.
      assert.deepEqual(
        body.stages.map((stage: { id: string }) => stage.id),
        ['triage', 'plan', 'implement', 'verify', 'ready', 'check', 'code-review'],
      )
      // Each with its instructions read from its file and its report items, ready to be saved inline.
      assert.match(body.stages[6].prompt, /# This stage: code review/)
      // The stage actor runs itself has neither: only that it is one.
      assert.deepEqual(body.stages[5], { id: 'check', title: { ja: '検査', en: 'Check' }, prompt: '', check: {} })
      assert.ok(body.stages.every((stage: { check?: object; report?: unknown[] }) => stage.check || stage.report?.length))
    })

    it('is saved as it is written, comments and all, when it reads as a definition', async () => {
      const text = `# Ours.\n${(await get('/api/factory/yaml')).body.text}`
      assert.equal((await post('/api/factory/yaml', { text })).status, 200)
      assert.equal((await get('/api/factory/yaml')).body.text, text)
    })

    it('is refused with what is wrong with it when it does not', async () => {
      const unreadable = await post('/api/factory/yaml', { text: 'repositories: [' })
      assert.equal(unreadable.status, 400)
      assert.match(unreadable.body.error.en, /^This cannot be read as a definition: /)
      const text = (await get('/api/factory/yaml')).body.text as string
      const reserved = await post('/api/factory/yaml', { text: text.replace('id: plan', 'id: review') })
      assert.deepEqual([reserved.status, reserved.body.error.en], [400, 'The workflow ID "review" cannot be used.'])
      assert.deepEqual(
        (await post('/api/factory/yaml', { text: text.replace(`model: ${MODEL}`, 'model: two words') })).body.error.en,
        'A model name cannot have spaces.',
      )
      assert.equal((await get('/api/factory/yaml')).body.text, text)
    })

    it('cannot lose a repository that a task still on the line works on', async () => {
      const text = (await get('/api/factory/yaml')).body.text as string
      const answer = await post('/api/factory/yaml', { text: text.replace(/^  app:\n    github: acme\/app/m, '  application:\n    github: acme/app') })
      assert.equal(answer.status, 400)
      assert.match(answer.body.error.en, /^app is in use by a task in progress \(/)
    })

    it('takes a repository as its URL, and asks GitHub for the branch it starts from', async () => {
      const { body: config } = await get('/api/config')
      const rows = [
        { name: 'app', github: 'https://github.com/acme/app', base: 'main', pr_label: config.repositories[0].pr_label },
        { github: 'git@github.com:acme/lib.git', pr_label: '' },
      ]
      assert.equal((await post('/api/factory', { repositories: rows, model: 'opus', effort: 'high', stages: config.stages })).status, 200)
      const lib = await repository('lib')
      assert.deepEqual([lib.github, lib.base, lib.pr_label], ['acme/lib', 'main', ''])
      const saved = (await get('/api/config')).body
      assert.deepEqual([saved.model, saved.effort], ['opus', 'high'])
      // The stages come back as they went: their instructions, forms and conditions.
      assert.deepEqual(saved.stages, config.stages)
    })

    it('refuses a repository GitHub does not have, one it cannot read as one, and a name twice', async () => {
      const { body: config } = await get('/api/config')
      const save = (repositories: object[]) => post('/api/factory', { repositories, model: 'opus', stages: config.stages })
      assert.match((await save([{ github: 'acme/nothing' }])).body.error.en, /^acme\/nothing was not found, or may not be read\./)
      assert.match((await save([{ github: 'not a repository' }])).body.error.en, /cannot be read as a GitHub repository/)
      assert.equal(
        (
          await save([
            { github: 'acme/app', base: 'main' },
            { github: 'other/app', base: 'main' },
          ])
        ).body.error.en,
        'Two repositories have the same name (app).',
      )
      assert.equal((await get('/api/config')).body.repositories.length, 2)
    })

    it('takes a repository under a name every object has something under', async () => {
      const { body: config } = await get('/api/config')
      const save = (name: string) =>
        post('/api/factory', {
          repositories: [
            { github: 'acme/app', base: 'main' },
            { name, github: 'acme/lib', base: 'main' },
          ],
          model: 'opus',
          effort: 'high',
          stages: config.stages,
        })
      assert.equal((await save('toString')).status, 200)
      assert.equal((await repository('toString')).github, 'acme/lib')
      assert.equal((await post('/api/recipes/valueOf/reset')).status, 404)
      assert.equal((await save('lib')).status, 200)
    })

    it("reads a repository's own pull request template from GitHub, for the operator to take over", async () => {
      assert.deepEqual((await post('/api/github/pr-template', { github: 'acme/app' })).body, {
        path: '.github/pull_request_template.md',
        template: '## What changed\n\n<!-- what -->',
      })
      assert.equal((await post('/api/github/pr-template', { github: 'acme/lib', base: 'main' })).status, 404)
      assert.equal((await post('/api/github/pr-template', { github: 'acme/app', base: 'main; rm -rf /' })).status, 400)
    })
  })

  describe("a repository's variables", () => {
    it('are kept under their names, and only the names come back', async () => {
      assert.equal((await post('/api/repositories/app/env', { name: ' API_KEY ', value: 'the-secret-value' })).status, 200)
      assert.equal((await post('/api/repositories/app/env', { name: 'REGION', value: 'tokyo' })).status, 200)
      assert.deepEqual((await repository('app')).env, ['API_KEY', 'REGION'])
      for (const path of ['/api/config', '/api/connections', '/api/tasks', '/api/factory/yaml', '/api/equipment', '/api/nodes'])
        assert.ok(!JSON.stringify((await get(path)).body).includes('the-secret-value'), path)
    })

    it('are removed by an empty value, and belong to their repository alone', async () => {
      await post('/api/repositories/app/env', { name: 'REGION', value: '' })
      assert.deepEqual((await repository('app')).env, ['API_KEY'])
      assert.deepEqual((await repository('lib')).env, [])
    })

    it('have names an environment variable can have, in a repository there is', async () => {
      const answer = await post('/api/repositories/app/env', { name: '1ST-KEY', value: 'x' })
      assert.equal(answer.status, 400)
      assert.match(answer.body.error.en, /^A name has letters, digits and _/)
      assert.equal((await post('/api/repositories/nothing/env', { name: 'KEY', value: 'x' })).status, 404)
    })
  })

  describe("a repository's recipe", () => {
    const recipe = { services: [{ name: 'db', image: 'postgres:16', port: 5432 }], setup: ['npm ci'], checks: ['npm test'] }

    it("is the operator's own once they write it", async () => {
      assert.equal((await post('/api/recipes/app', recipe)).status, 200)
      const kept = (await repository('app')).recipe
      assert.deepEqual([kept.source, kept.setup, kept.services[0].name, kept.services[0].port], ['operator', ['npm ci'], 'db', 5432])
    })

    it('is refused with what is wrong with it', async () => {
      const answer = await post('/api/recipes/app', { services: [{ name: 'DB', image: 'postgres:16' }] })
      assert.deepEqual([answer.status, answer.body.error.en], [400, 'The service name "DB" cannot be used (lower-case letters, digits and - only).'])
      assert.equal((await post('/api/recipes/nothing', recipe)).status, 404)
      assert.deepEqual((await repository('app')).recipe.setup, ['npm ci'])
    })

    it('is forgotten when the operator resets it, for the next task to work out again', async () => {
      assert.equal((await post('/api/recipes/app/reset')).status, 200)
      assert.equal((await repository('app')).recipe, null)
    })
  })

  describe('the connections', () => {
    it('are shown as what actor is signed in to and where each credential comes from', async () => {
      const { body } = await get('/api/connections?fresh=1')
      assert.deepEqual(body.claude, { connected: true, source: 'env', masked: 'sk-ant-oat01-••••', lastSuccess: null })
      assert.equal(body.github.masked, 'ghs_••••')
      assert.deepEqual(body.git, { name: 'actor', email: 'actor@example.test', source: 'env' })
      assert.deepEqual([body.github.connected, body.github.source, body.github.login, body.github.error], [true, 'env', 'standin', null])
      assert.deepEqual(body.github.repositories, [
        { name: 'app', github: 'acme/app', push: true, error: null },
        { name: 'lib', github: 'acme/lib', push: true, error: null },
      ])
    })

    it('say which repository actor may not push to', async () => {
      factory.standins.update('read-only', [] as string[], repositories => void repositories.push('acme/lib'))
      const { github } = (await get('/api/connections?fresh=1')).body
      assert.deepEqual(
        github.repositories.map((repo: { name: string; push: boolean }) => [repo.name, repo.push]),
        [
          ['app', true],
          ['lib', false],
        ],
      )
    })

    it('take a Claude token only of the kind Claude Code signs in with', async () => {
      const key = await post('/api/connections/claude', { token: 'sk-ant-api03-a-key-of-the-api' })
      assert.equal(key.status, 400)
      assert.match(key.body.error.en, /it starts with sk-ant-oat/)
      const saved = await post('/api/connections/claude', { token: ' sk-ant-oat01-saved-on-the-page ' })
      assert.deepEqual([saved.status, saved.body.claude.source], [200, 'saved'])
      assert.equal(JSON.parse(readFileSync(join(factory.data, 'secrets.json'), 'utf8')).claudeToken, 'sk-ant-oat01-saved-on-the-page')
      // Taken away again, the one in the server's environment is in use.
      assert.equal((await post('/api/connections/claude', { token: '' })).body.claude.source, 'env')
    })

    it('take a GitHub token and a git identity, and never give either back', async () => {
      assert.equal((await post('/api/connections/github', { token: 'ghp with space' })).status, 400)
      const github = await post('/api/connections/github', { token: 'ghp_saved-on-the-page' })
      assert.equal(github.body.github.source, 'saved')
      const half = await post('/api/connections/git', { name: 'Somebody' })
      assert.deepEqual([half.status, half.body.error.en], [400, 'Enter both the name and the email address.'])
      const git = await post('/api/connections/git', { name: 'Somebody', email: 'somebody@example.test' })
      assert.deepEqual(git.body.git, { name: 'Somebody', email: 'somebody@example.test', source: 'saved' })
      assert.ok(!JSON.stringify(git.body).includes('ghp_saved-on-the-page'))
      // The file that holds them is for the operator alone.
      assert.equal(existsSync(join(factory.data, 'secrets.json')), true)
    })
  })

  describe('skills and tools', () => {
    it('finds the skills of a repository, for the operator to read before taking any', async () => {
      const { body } = await post('/api/skills/find', { source: 'https://github.com/acme/skills' })
      const [found] = body.skills
      assert.equal(body.skills.length, 1)
      assert.deepEqual(
        { name: found.name, path: found.path, description: found.description, scripts: found.scripts, text: found.text, sha: found.sha },
        { name: 'writing', path: 'writing', description: 'Write plainly.', scripts: true, text: skill, sha: factory.remote('acme/skills').head() },
      )
      assert.deepEqual(found.files.map((file: { path: string }) => file.path).sort(), ['SKILL.md', 'scripts/check.sh'])
    })

    it('says so when there is none there, or no such place', async () => {
      const none = await post('/api/skills/find', { source: 'acme/app' })
      assert.deepEqual([none.status, none.body.error.en], [400, 'No folder with a SKILL.md was found there.'])
      assert.equal((await post('/api/skills/find', { source: 'not a place' })).status, 400)
      assert.equal((await post('/api/skills/find', { source: 'acme/nothing' })).status, 400)
    })

    it('takes a skill at a commit, keeps its files, and has it on from then', async () => {
      const sha = factory.remote('acme/skills').head()
      const { body } = await post('/api/skills', { github: 'acme/skills', sha, path: 'writing' })
      assert.deepEqual(body.skill, {
        name: 'writing',
        description: 'Write plainly.',
        github: 'acme/skills',
        path: 'writing',
        sha,
        enabled: true,
        files: 2,
        scripts: true,
      })
      assert.equal(readFileSync(join(factory.data, 'skills', 'writing', 'SKILL.md'), 'utf8'), skill)
      assert.equal((await post('/api/skills', { github: 'acme/skills', sha: 'main', path: 'writing' })).status, 400)
    })

    it('keeps it at that commit until the operator asks for the newest', async () => {
      const taken = (await get('/api/equipment')).body.skills[0].sha
      const newest = factory.remote('acme/skills').commit({ 'writing/SKILL.md': `${skill}Shorter is better.\n` }, 'Say more')
      assert.equal((await get('/api/equipment')).body.skills[0].sha, taken)
      assert.equal((await post('/api/skills/writing/update')).body.skill.sha, newest)
      assert.match(readFileSync(join(factory.data, 'skills', 'writing', 'SKILL.md'), 'utf8'), /Shorter is better\.\n$/)
    })

    it('turns it off and on, and removes it with its files', async () => {
      await post('/api/skills/writing/enabled', { enabled: false })
      assert.equal((await get('/api/equipment')).body.skills[0].enabled, false)
      await post('/api/skills/writing/enabled', { enabled: true })
      assert.equal((await get('/api/equipment')).body.skills[0].enabled, true)
      await post('/api/skills/writing/remove')
      assert.deepEqual((await get('/api/equipment')).body.skills, [])
      assert.ok(!existsSync(join(factory.data, 'skills', 'writing')))
    })

    it('lists the tools there are, all off until the operator turns one on', async () => {
      const tools = async () => (await get('/api/equipment')).body.tools.map((tool: { id: string; enabled: boolean }) => [tool.id, tool.enabled])
      assert.deepEqual(await tools(), [
        ['agent-browser', false],
        ['rtk', false],
        ['higgsfield', false],
      ])
      await post('/api/tools/rtk/enabled', { enabled: true })
      await post('/api/tools/no-such-tool/enabled', { enabled: true })
      assert.deepEqual(await tools(), [
        ['agent-browser', false],
        ['rtk', true],
        ['higgsfield', false],
      ])
    })
  })

  describe('the journal and the figures', () => {
    it('answer for a factory that has run nothing yet', async () => {
      const llm = (await get('/api/llm')).body
      assert.deepEqual([llm.totals.runs, llm.totals.cost, llm.stages, llm.tasks], [0, 0, [], []])
      const analytics = (await get('/api/factory-analytics')).body
      assert.equal(analytics.funnel.reviewed, 0)
      assert.ok(analytics.funnel.requested > 0)
      // A span that is not one of the three is the usual one, also when it is a name every object has.
      assert.equal((await get('/api/telemetry?range=constructor')).status, 200)
      assert.equal((await get('/api/factory-analytics?range=toString')).status, 200)
      const telemetry = (await get('/api/telemetry?range=7d')).body
      assert.deepEqual([telemetry.nodes, telemetry.stages, telemetry.days.length >= 8], [{}, [], true])
      assert.deepEqual(
        (await get('/api/scores')).body.scorers.map((scorer: { id: string }) => scorer.id),
        ['evidence', 'request'],
      )
      assert.deepEqual((await get('/api/improvements')).body.proposals, [])
    })

    it('keep a line for each thing that happened, which can be narrowed to a level or a task', async () => {
      const all = (await get('/api/journal')).body.entries
      assert.equal(all.at(-1).kind, 'start')
      const [failed] = (await get('/api/tasks')).body.filter((task: Task) => task.status === 'discarded')
      const errors = (await get('/api/journal?level=error')).body.entries
      assert.ok(errors.length > 0 && errors.every((entry: { level: string }) => entry.level === 'error'))
      const own = (await get(`/api/journal?task=${failed.id}`)).body.entries
      assert.ok(own.length > 0 && own.every((entry: { task_id: string }) => entry.task_id === failed.id))
      // Newest first; `before` pages back.
      const older = (await get(`/api/journal?before=${all[1].seq}`)).body.entries
      assert.deepEqual(older[0], all[2])
    })

    it('says so when the list of models cannot be fetched', async () => {
      const answer = await get('/api/models')
      assert.equal(answer.status, 502)
      assert.match(answer.body.error.en, /^The list of models cannot be fetched: /)
    })

    it('has no trace viewer to send to unless one is set', async () => {
      const [task] = (await get('/api/tasks')).body
      const answer = await post(`/api/traces/${task.id}`)
      assert.deepEqual([answer.status, answer.body.error.en], [400, 'No place to send traces is set (ACTOR_OTLP_ENDPOINT).'])
    })
  })

  describe('at the end', () => {
    it('goes back to the shipped definition when the saved one is reset', async () => {
      assert.equal((await post('/api/factory/reset')).status, 200)
      const { body } = await get('/api/config')
      assert.equal(body.custom, false)
      assert.deepEqual(
        body.repositories.map((repo: { github: string }) => repo.github),
        ['owner/app'],
      )
    })

    it('asked nothing of gh that its stand-in does not know', () => {
      assert.deepEqual(factory.notUnderstood(), [])
    })
  })
})
