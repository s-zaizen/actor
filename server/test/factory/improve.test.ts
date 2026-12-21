import assert from 'node:assert/strict'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory, MODEL } from '../support/factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * The server's own use of Claude Code, over what the tasks left behind: the scorers, which label a task's
 * result, and Self Improvement, which proposes changes to the definition for the operator to decide on.
 */
describe("what the server asks Claude Code about the tasks' records", () => {
  let factory: Factory
  let task: Task

  const both = (text: string) => ({ ja: text, en: text })
  const consulted = () => factory.calls('claude').filter(call => call.kind === 'consult')
  /** Wait for a look or a scoring to end, and give how it went. */
  const ended = (path: string, key: 'look' | 'run') =>
    factory.eventually(async () => {
      const state = (await factory.api(path)).body[key]
      return state && !state.running ? state : undefined
    }, `${key} to end`)

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } } })
    factory.claude([{ stage: 'implement', write: { 'greet.js': 'export const greet = name => `Hello, ${name}!`\n' } }])
    task = await factory.until((await factory.request('app', 'Add an exclamation mark.')).id, 'review')
    await factory.act(task, 'message', { text: 'Two of them, please.' })
    task = await factory.until(task.id, 'review')
    // A second task waits for the operator too, but after its plan: with stages still to run.
    const held = await factory.request('app', 'Add a question mark.', { hold: 'plan' })
    await factory.until(held.id, found => found.status === 'review' && found.stage === 'plan')
  })

  after(() => factory.stop())

  describe('the scorers', () => {
    before(async () => {
      assert.equal((await factory.api('/api/scores')).body.waiting, 1)
      factory.claude([
        {
          prompt: 'You are scoring the results',
          cost: 0.4,
          answer: {
            scores: [
              { task: task.id, scorer: 'evidence', label: 'pass', reason: both('Every claim names its check.') },
              { task: task.id, scorer: 'request', label: 'fail', reason: both('One mark was asked for, then two.') },
              // A task nobody asked about, and a label there is not: neither is kept.
              { task: 'tsomebodyelse', scorer: 'request', label: 'pass', reason: both('Not asked.') },
              { task: task.id, scorer: 'request', label: 'perhaps', reason: both('Not a label.') },
            ],
          },
        },
      ])
      assert.equal((await factory.api('/api/scores/run', { method: 'POST' })).status, 200)
    })

    it('are put to Claude Code without tools, with the request and what the task left behind', async () => {
      await ended('/api/scores', 'run')
      const [call] = consulted()
      assert.equal(call.args[call.args.indexOf('--tools') + 1], '')
      assert.equal(call.args[call.args.indexOf('--output-format') + 1], 'json')
      const prompt = call.prompt as string
      assert.match(prompt, /- `evidence` \(Verified\): Pass: what the reports say works is backed by checks/)
      assert.match(prompt, new RegExp(`### ${task.id} — Add an exclamation mark\\.`))
      assert.match(prompt, /The operator said: Two of them, please\./)
      assert.match(prompt, /The request: Add an exclamation mark\.\nScorers: `evidence`, `request`/)
    })

    it('are not put about a task that is held after a stage: it has no result yet', () => {
      assert.doesNotMatch(consulted()[0].prompt as string, /Add a question mark\./)
    })

    it('runs it in a folder of its own, signed in, and with nothing else of the server', () => {
      const [call] = consulted()
      assert.equal(call.cwd.endsWith('/data/improve'), true)
      assert.equal(call.home, join(factory.data, 'improve'))
      const env = call.env as Record<string, string>
      assert.equal(env.CLAUDE_CODE_OAUTH_TOKEN, 'sk-ant-oat01-standin')
      assert.deepEqual(
        Object.keys(env).filter(name => /^(GH_|ACTOR_(DATA|GIT|PORT|AGENT))/.test(name)),
        [],
      )
    })

    it('keeps one label a task and scorer, of those it asked for', async () => {
      const { body } = await factory.api('/api/scores')
      assert.deepEqual(
        body.scorers.map((scorer: Record<string, unknown>) => [scorer.id, scorer.pass, scorer.fail, scorer.unclear]),
        [
          ['evidence', 1, 0, 0],
          ['request', 0, 1, 0],
        ],
      )
      const [failed] = body.scorers[1].failed
      assert.deepEqual([failed.task, failed.title, failed.label, failed.reason.en], [task.id, task.title, 'fail', 'One mark was asked for, then two.'])
      assert.deepEqual({ running: body.run.running, scored: body.run.scored, cost: body.run.cost }, { running: false, scored: 2, cost: 0.4 })
      assert.equal(body.waiting, 0)
    })

    it("shows a task's labels where its runs are compared", async () => {
      const [run] = (await factory.api(`/api/tasks/${task.id}/comparison`)).body.runs
      assert.deepEqual(run.scores.map((score: Record<string, unknown>) => [score.scorer, score.label]).sort(), [
        ['evidence', 'pass'],
        ['request', 'fail'],
      ])
    })

    it('says so when there is nothing left to score', async () => {
      const answer = await factory.api('/api/scores/run', { method: 'POST' })
      assert.deepEqual([answer.status, answer.body.error.en], [409, 'There is no task to score.'])
    })
  })

  describe('Self Improvement', () => {
    const proposal = (title: string, edits: { old: string; new: string }[]) => ({
      title: both(title),
      problem: both('The plan costs most of a task.'),
      change: both('Runs on a smaller model.'),
      expected: both('A task costs less.'),
      tasks: [task.id, 'tnotatask'],
      edits,
    })

    before(async () => {
      factory.claude([
        {
          prompt: 'to propose changes to its definition',
          cost: 0.9,
          hold: 'look',
          answer: {
            proposals: [
              proposal('Use Opus', [{ old: `model: ${MODEL}`, new: 'model: opus' }]),
              proposal('Use Sonnet', [{ old: `model: ${MODEL}`, new: 'model: sonnet' }]),
              // Its text to replace is not in the definition: it could not be approved, so it is not kept.
              proposal('Use Haiku', [{ old: 'model: another', new: 'model: haiku' }]),
            ],
            note: both('Read one task.'),
          },
        },
      ])
      assert.equal((await factory.api('/api/improvements/look', { method: 'POST' })).status, 200)
    })

    it('reads one look at a time', async () => {
      await factory.eventually(() => consulted().length === 2, 'the look to start')
      assert.equal((await factory.api('/api/improvements')).body.look.running, true)
      const second = await factory.api('/api/improvements/look', { method: 'POST' })
      assert.deepEqual([second.status, second.body.error.en], [409, 'Proposals are being made right now.'])
    })

    it('gives Claude Code the definition, the figures, the records and the earlier proposals', () => {
      const prompt = consulted()[1].prompt as string
      assert.match(prompt, /## The definition\n\n```yaml\n/)
      assert.match(prompt, /## The figures of the last 14 days\n\n```json\n/)
      assert.match(prompt, new RegExp(`### ${task.id} — Add an exclamation mark\\.\n[^\n]*sent back 1 times`))
      assert.match(prompt, /The operator said: Two of them, please\./)
      assert.match(prompt, /## Earlier proposals\n\nNone\./)
    })

    it('keeps the proposals that fit the definition, each for the operator to decide on', async () => {
      factory.release('look')
      const look = await ended('/api/improvements', 'look')
      assert.deepEqual(
        { found: look.found, dropped: look.dropped, note: look.note.en, cost: look.cost },
        { found: 2, dropped: 1, note: 'Read one task.', cost: 0.9 },
      )
      const { proposals } = (await factory.api('/api/improvements')).body
      assert.deepEqual(proposals.map((entry: { title: { en: string } }) => entry.title.en).sort(), ['Use Opus', 'Use Sonnet'])
      for (const entry of proposals) {
        assert.equal(entry.status, 'proposed')
        // Only the tasks there are; each with its title.
        assert.deepEqual(entry.tasks, [{ id: task.id, title: task.title }])
      }
    })

    it('changes nothing until the operator approves', async () => {
      assert.equal((await factory.api('/api/config')).body.model, MODEL)
    })

    it('writes an approved proposal into the definition, and takes it out again', async () => {
      const opus = (await factory.api('/api/improvements')).body.proposals.find((entry: { title: { en: string } }) => entry.title.en === 'Use Opus')
      assert.equal((await factory.api(`/api/improvements/${opus.id}/approve`, { method: 'POST' })).status, 200)
      assert.equal((await factory.api('/api/config')).body.model, 'opus')
      // Approved once, it is no longer a proposal to approve.
      assert.equal((await factory.api(`/api/improvements/${opus.id}/approve`, { method: 'POST' })).status, 409)
      assert.equal((await factory.api(`/api/improvements/${opus.id}/revert`, { method: 'POST' })).status, 200)
      assert.equal((await factory.api('/api/config')).body.model, MODEL)
      const after = (await factory.api('/api/improvements')).body.proposals.find((entry: { id: string }) => entry.id === opus.id)
      assert.equal(after.status, 'reverted')
    })

    it('says what stands in the way when the definition has changed since the proposal', async () => {
      const sonnet = (await factory.api('/api/improvements')).body.proposals.find((entry: { title: { en: string } }) => entry.title.en === 'Use Sonnet')
      const yaml = (await factory.api('/api/factory/yaml')).body.text as string
      await factory.api('/api/factory/yaml', { body: { text: yaml.replace(`model: ${MODEL}`, 'model: haiku') } })
      const answer = await factory.api(`/api/improvements/${sonnet.id}/approve`, { method: 'POST' })
      assert.equal(answer.status, 409)
      assert.match(answer.body.error.en, /^The text to replace is not in the definition as it is now/)
      // Rejected with the operator's words, which the next look is told.
      assert.equal((await factory.api(`/api/improvements/${sonnet.id}/reject`, { body: { note: 'Haiku will do.' } })).status, 200)
      const after = (await factory.api('/api/improvements')).body.proposals.find((entry: { id: string }) => entry.id === sonnet.id)
      assert.deepEqual([after.status, after.note], ['rejected', 'Haiku will do.'])
    })

    it('tells the next look what was decided, and can be told to stop', async () => {
      factory.claude([{ prompt: 'to propose changes to its definition', hold: 'never' }])
      await factory.api('/api/improvements/look', { method: 'POST' })
      await factory.eventually(() => consulted().length === 3, 'the second look to start')
      const prompt = consulted()[2].prompt as string
      assert.match(prompt, /- rejected \(the operator wrote: Haiku will do\.\): Use Sonnet — Runs on a smaller model\./)
      assert.match(prompt, /- reverted: Use Opus — /)
      assert.equal((await factory.api('/api/improvements/look/stop', { method: 'POST' })).status, 200)
      // Nothing is left of the look that was stopped: the last one on record is the one that answered.
      const { look } = (await factory.api('/api/improvements')).body
      assert.deepEqual({ running: look.running, found: look.found, cost: look.cost }, { running: false, found: 2, cost: 0.9 })
    })

    it('notes in the journal what it proposed and what was written into the definition', async () => {
      const { entries } = (await factory.api('/api/journal')).body
      const said = entries.filter((entry: { kind: string }) => entry.kind === 'improve').map((entry: { text: { en: string } }) => entry.text.en)
      assert.deepEqual(said.reverse(), [
        'Self improvement: made 2 proposals',
        'Self improvement: wrote "Use Opus" into the definition',
        'Self improvement: took "Use Opus" out of the definition',
      ])
    })
  })
})
