import '../support/data.ts'
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import { addEvent, addImprovement, createTask, getImprovement, listLogs, updateTask } from '../../src/control/db.ts'
import { factoryText, resetFactory, saveFactoryText } from '../../src/control/definition.ts'
import { measureOf, watchOf } from '../../src/control/effect.ts'
import { set } from '../../src/control/events.ts'
import {
  apply,
  consider,
  improvements,
  lastLook,
  lookOnRecord,
  reject,
  rewritten,
  standing,
  stageLines,
  startLook,
  stopLook,
  waiting,
} from '../../src/control/improve.ts'
import { record } from '../../src/control/journal.ts'
import { claudeToken } from '../../src/core/credentials.ts'
import { inLanguage } from '../../src/core/i18n.ts'
import type { Localized } from '../../src/core/i18n.ts'

const MINUTE = 60_000
const DAY = 86_400_000

// The figures Self Improvement reads cover the last 14 days. Each test begins in a stretch of time of its own, two
// months after the one before, where the other tests' tasks are out of those days; and with the definition as shipped.
let start = Date.parse('2026-01-01T00:00:00.000Z')
beforeEach(() => {
  start += 60 * DAY
  mock.timers.enable({ apis: ['Date'], now: start })
})
afterEach(() => {
  mock.timers.reset()
  resetFactory()
})

/** Sets the clock to a minute of the test's stretch of time: what is written next is written then. */
const at = (minute: number) => mock.timers.setTime(start + minute * MINUTE)
const iso = (minute: number) => new Date(start + minute * MINUTE).toISOString()

/** The definition the proposals of these tests change, saved as the settings page saves one. */
const DEFINITION = `# The definition of these tests.
repositories:
  app:
    github: owner/app
agent:
  model: claude-opus
stages:
  - id: plan
    title: { ja: 計画, en: Plan }
    instructions: Read the code and write a plan.
  - id: implement
    title: { ja: 実装, en: Implement }
    instructions: Make the change.
`

const GONE = { ja: 'その提案はありません。', en: 'There is no such proposal.' }

type Edit = { old: string; new: string }

/** A proposal as Claude Code makes one, kept the way Self Improvement keeps it. */
function proposed(id: string, minute: number, title: string, edits: Edit[], tasks: string[] = []): void {
  at(minute)
  addImprovement(id, {
    title: { ja: `${title}（日本語）`, en: title },
    problem: { ja: '問題', en: 'Every run reads the whole test suite.' },
    change: { ja: '変更', en: 'Ask for the tests the change touches.' },
    expected: { ja: '効果', en: 'Shorter runs of the implement stage.' },
    tasks,
    edits,
  })
}

/** What the operator decided about a proposal, and when. */
function decision(id: string) {
  const row = getImprovement(id)
  return row && { status: row.status, decided_at: row.decided_at, note: row.note }
}

function asked(id: string, title = `Request ${id}`): void {
  createTask({ id, title, prompt: 'Change it.', repo: 'app', hold: null, model: null, effort: null })
}

describe('improvements', () => {
  it('lists the proposals newest first, as proposed, with the tasks they rest on by title, and no title for a task no longer kept', () => {
    at(0)
    asked('dark', 'Add a dark mode')
    proposed('older', 1, 'Plan in fewer words', [{ old: 'write a plan.', new: 'write a short plan.' }], ['dark'])
    proposed('newer', 2, 'Run the touched tests', [{ old: 'Make the change.', new: 'Make the change, and run its tests.' }], ['dark', 'removed'])
    const own = improvements().filter(entry => entry.id === 'older' || entry.id === 'newer')
    assert.deepEqual(
      own.map(entry => entry.id),
      ['newer', 'older'],
    )
    assert.deepEqual(own[0], {
      id: 'newer',
      created_at: iso(2),
      status: 'proposed',
      decided_at: null,
      note: null,
      title: { ja: 'Run the touched tests（日本語）', en: 'Run the touched tests' },
      problem: { ja: '問題', en: 'Every run reads the whole test suite.' },
      change: { ja: '変更', en: 'Ask for the tests the change touches.' },
      expected: { ja: '効果', en: 'Shorter runs of the implement stage.' },
      tasks: [
        { id: 'dark', title: 'Add a dark mode' },
        { id: 'removed', title: null },
      ],
      edits: [{ old: 'Make the change.', new: 'Make the change, and run its tests.' }],
    })
  })
})

describe('apply', () => {
  it('writes a proposal into the definition, and takes it out again, undoing its edits the last first', () => {
    saveFactoryText(DEFINITION)
    // The second edit changes what the first one wrote: undone in the order they were made, the first would no longer be found.
    proposed('tests', 0, 'Run the touched tests', [
      { old: 'Make the change.', new: 'Make the change. Run the tests it touches.' },
      { old: 'Run the tests it touches.', new: 'Run the tests it touches, and only those.' },
    ])
    at(10)
    assert.equal(apply('tests'), undefined)
    assert.equal(factoryText(), DEFINITION.replace('Make the change.', 'Make the change. Run the tests it touches, and only those.'))
    assert.deepEqual(decision('tests'), { status: 'approved', decided_at: iso(10), note: null })
    at(20)
    assert.equal(apply('tests', true), undefined)
    assert.equal(factoryText(), DEFINITION)
    assert.deepEqual(decision('tests'), { status: 'reverted', decided_at: iso(20), note: null })
    assert.deepEqual(
      listLogs({})
        .filter(entry => entry.kind === 'improve')
        .slice(0, 2)
        .map(entry => inLanguage(entry.text as Localized, 'en')),
      ['Self improvement: took "Run the touched tests" out of the definition', 'Self improvement: wrote "Run the touched tests" into the definition'],
    )
  })

  it('refuses a proposal whose text is no longer in the definition, and leaves both as they were', () => {
    saveFactoryText(DEFINITION)
    proposed('stale', 0, 'Shorter plans', [{ old: 'Write a short plan.', new: 'Write a plan of five lines at most.' }])
    assert.deepEqual(apply('stale'), {
      ja: '書き換える箇所が、いまの定義に見つかりません。提案のあとで定義が変わっています。',
      en: 'The text to replace is not in the definition as it is now: the definition has changed since the proposal.',
    })
    assert.equal(decision('stale')?.status, 'proposed')
    assert.equal(factoryText(), DEFINITION)
  })

  it('refuses a proposal whose text stands in the definition more than once', () => {
    saveFactoryText(DEFINITION)
    proposed('ambiguous', 0, 'Longer instructions', [{ old: '    instructions: ', new: '    instructions: Be brief. ' }])
    assert.deepEqual(apply('ambiguous'), {
      ja: '書き換える箇所が定義の中に 2 つ以上あります。',
      en: 'The text to replace stands in the definition more than once.',
    })
    assert.equal(factoryText(), DEFINITION)
  })

  it('refuses a change after which the definition cannot be read, or is not one actor can run', () => {
    saveFactoryText(DEFINITION)
    proposed('unreadable', 0, 'Unreadable', [{ old: 'stages:\n', new: 'stages: [\n' }])
    assert.match(inLanguage(apply('unreadable')!, 'en'), /^The definition cannot be read after the change: /)
    proposed('untitled', 1, 'Untitled', [{ old: '{ ja: 実装, en: Implement }', new: '{ ja: 実装 }' }])
    assert.deepEqual(apply('untitled'), {
      ja: 'ワークフロー「implement」の title は ja と en の両方を書いてください。',
      en: 'The title of the workflow "implement" needs both ja and en.',
    })
    assert.deepEqual([decision('unreadable')?.status, decision('untitled')?.status], ['proposed', 'proposed'])
    assert.equal(factoryText(), DEFINITION)
  })

  it('refuses to take a repository out of the definition while a task in progress uses it', () => {
    saveFactoryText(DEFINITION.replace('repositories:\n', 'repositories:\n  web:\n    github: owner/web\n'))
    at(0)
    createTask({ id: 'footer', title: 'Fix the footer', prompt: 'Fix it.', repo: 'web', hold: null, model: null, effort: null })
    updateTask('footer', { status: 'running', stage: 'plan' })
    proposed('drop-web', 1, 'Drop web', [{ old: '  web:\n    github: owner/web\n', new: '' }])
    assert.deepEqual(apply('drop-web'), {
      ja: 'web は進行中のタスク（Fix the footer）が使っています。先にそのタスクを終えてください。',
      en: 'web is in use by a task in progress (Fix the footer). End that task first.',
    })
    updateTask('footer', { status: 'done' })
    assert.equal(apply('drop-web'), undefined)
    assert.equal(factoryText(), DEFINITION)
  })

  it('writes the new text as it is, with nothing special about a dollar sign', () => {
    saveFactoryText(DEFINITION)
    proposed('dollars', 0, 'Mind the cost', [{ old: 'Make the change.', new: 'Make the change for less than $5; write $& and $1 as they are.' }])
    assert.equal(apply('dollars'), undefined)
    assert.equal(
      factoryText(),
      DEFINITION.replace('Make the change.', () => 'Make the change for less than $5; write $& and $1 as they are.'),
    )
  })

  it('answers that there is no such proposal for one it does not have, and for one whose answer has been given', () => {
    saveFactoryText(DEFINITION)
    assert.deepEqual(apply('never-proposed'), GONE)
    proposed('decided', 0, 'Careful changes', [{ old: 'Make the change.', new: 'Make the change carefully.' }])
    // Only an approved proposal can be taken out, and each answer is given once.
    assert.deepEqual(apply('decided', true), GONE)
    assert.equal(apply('decided'), undefined)
    assert.deepEqual(apply('decided'), GONE)
    assert.deepEqual(reject('decided', 'Too late.'), GONE)
    assert.equal(apply('decided', true), undefined)
    assert.deepEqual(apply('decided', true), GONE)
    assert.deepEqual(apply('decided'), GONE)
    assert.equal(factoryText(), DEFINITION)
  })

  it('takes out again a proposal that only removed text, which leaves nothing of its own to find', () => {
    saveFactoryText(DEFINITION)
    proposed('shorter', 0, 'Plan less', [
      { old: ' and write a plan', new: '' },
      { old: '# The definition of these tests.\n', new: '' },
    ])
    assert.equal(apply('shorter'), undefined)
    assert.equal(factoryText(), DEFINITION.replace(' and write a plan', '').replace('# The definition of these tests.\n', ''))
    assert.equal(apply('shorter', true), undefined)
    assert.equal(factoryText(), DEFINITION)
  })

  it('takes a proposal out of a definition that has changed elsewhere since, and keeps that change', () => {
    saveFactoryText(DEFINITION)
    proposed('fewer-words', 0, 'Fewer words', [{ old: ' and write a plan', new: '' }])
    assert.equal(apply('fewer-words'), undefined)
    saveFactoryText(factoryText().replace('model: claude-opus', 'model: claude-sonnet'))
    assert.equal(apply('fewer-words', true), undefined)
    assert.equal(factoryText(), DEFINITION.replace('model: claude-opus', 'model: claude-sonnet'))
  })

  it('says so when the place a proposal was written into is no longer there', () => {
    saveFactoryText(DEFINITION)
    proposed('gone-since', 0, 'No plan', [{ old: 'Read the code and write a plan.', new: 'Plan.' }])
    assert.equal(apply('gone-since'), undefined)
    saveFactoryText(factoryText().replace('instructions: Plan.', 'instructions: Think first.'))
    assert.match(inLanguage(apply('gone-since', true)!, 'en'), /^The text to replace is not in the definition as it is now/)
    assert.equal(decision('gone-since')?.status, 'approved')
  })

  it('shows the page a proposal as it was proposed, also once it is approved', () => {
    saveFactoryText(DEFINITION)
    proposed('as-proposed', 0, 'Careful', [{ old: 'Make the change.', new: 'Make the change carefully.' }])
    apply('as-proposed')
    const shown = improvements().find(entry => entry.id === 'as-proposed')!
    assert.deepEqual([shown.status, shown.edits, 'revert' in shown], ['approved', [{ old: 'Make the change.', new: 'Make the change carefully.' }], false])
  })
})

describe('reject', () => {
  it("keeps the operator's reason, trimmed, or none for a blank one, and changes nothing in the definition", () => {
    saveFactoryText(DEFINITION)
    proposed('broad', 0, 'Change everything', [{ old: 'Make the change.', new: 'Make every change you see.' }])
    proposed('blank', 1, 'Say less', [{ old: 'Make the change.', new: 'Change it.' }])
    at(10)
    assert.equal(reject('broad', '  Too broad for one stage.  '), undefined)
    assert.equal(reject('blank', '   '), undefined)
    assert.deepEqual(decision('broad'), { status: 'rejected', decided_at: iso(10), note: 'Too broad for one stage.' })
    assert.deepEqual(decision('blank'), { status: 'rejected', decided_at: iso(10), note: null })
    // A rejected proposal cannot be approved afterwards.
    assert.deepEqual(apply('broad'), GONE)
    assert.equal(factoryText(), DEFINITION)
  })
})

describe('stageLines', () => {
  const TITLES: Record<string, Localized> = { plan: { ja: '計画', en: 'Plan' }, implement: { ja: '実装', en: 'Implement' } }

  /** One answer of the model, with what it was sent; `parent` is the call that started the subagent that gave it. */
  function said(id: string, stage: string, answer: string, part: object, sent: number, parent: string | null = null): void {
    addEvent(id, stage, {
      type: 'assistant',
      message: { id: answer, model: 'claude-opus', content: [part], usage: { input_tokens: sent, output_tokens: 10 } },
      parent_tool_use_id: parent,
    })
  }
  const call = (id: string, name: string) => ({ type: 'tool_use', id, name, input: {} })
  const returned = (id: string, stage: string, callId: string, content: string) =>
    addEvent(id, stage, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: callId, content, is_error: false }] } })
  const began = (id: string, stage: string, minute: number) => {
    at(minute)
    updateTask(id, { status: 'running', stage })
    addEvent(id, stage, { type: 'actor', level: 'stage', text: TITLES[stage] })
  }
  const ended = (id: string, stage: string, minute: number, spent: number, modelUsage?: object) => {
    at(minute)
    addEvent(id, stage, {
      type: 'result',
      is_error: false,
      total_cost_usd: spent,
      num_turns: 3,
      session_id: `session-${id}`,
      ...(modelUsage ? { modelUsage } : {}),
    })
    addEvent(id, stage, { type: 'actor', level: 'report', text: TITLES[stage], sections: [] })
  }
  const used = (input: number, costUSD: number) => ({ inputTokens: input, outputTokens: 10, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD })

  it("says for each stage what its runs cost and on which models, how its context grew, the subagents' share and what the tools gave back", () => {
    at(0)
    asked('lines-first')
    began('lines-first', 'plan', 1)
    addEvent('lines-first', 'plan', { type: 'assistant', message: { id: 'p1', content: [{ type: 'text', text: 'A plan.' }] }, parent_tool_use_id: null })
    ended('lines-first', 'plan', 2, 0.5)
    began('lines-first', 'implement', 10)
    said('lines-first', 'implement', 'a1', call('find', 'Task'), 12_000)
    said('lines-first', 'implement', 's1', call('grep', 'Bash'), 30_500, 'find')
    returned('lines-first', 'implement', 'grep', 'x'.repeat(15_000))
    returned('lines-first', 'implement', 'find', '')
    said('lines-first', 'implement', 'a2', call('read', 'Read'), 38_000)
    returned('lines-first', 'implement', 'read', 'r'.repeat(5_000))
    ended('lines-first', 'implement', 20, 2.5, { 'claude-opus': used(50_000, 1.5), 'claude-haiku': used(30_500, 0.5) })
    at(30)
    asked('lines-second')
    began('lines-second', 'implement', 31)
    said('lines-second', 'implement', 'b1', call('test', 'Bash'), 20_000)
    returned('lines-second', 'implement', 'test', 'z'.repeat(10_000))
    said('lines-second', 'implement', 'b2', { type: 'text', text: 'Done.' }, 52_000)
    ended('lines-second', 'implement', 40, 1, { 'claude-opus': used(72_000, 1) })
    at(60)
    assert.deepEqual(stageLines().sort(), [
      // Context: the middle of 12k and 20k at the first answer, of 38k and 52k at the last. Subagents: 30.5k of 152.5k sent.
      '- implement (app): 2 runs, $3.00; cost by model: claude-opus 83%, claude-haiku 17%; context 20k tokens at the first answer and 52k at the last (median run), 52k at the most; subagents were sent 20% of the tokens; tool results 30k characters: Bash 83%, Read 17%',
      // Nothing said by model, no answer that said what it was sent, and no tool: only what it ran and cost.
      '- plan (app): 1 runs, $0.50',
    ])
  })

  it('has no line when no stage ran in the span', () => {
    at(0)
    asked('lines-old')
    began('lines-old', 'plan', 1)
    ended('lines-old', 'plan', 2, 0.5)
    at(15 * 24 * 60)
    assert.deepEqual(stageLines(), [])
  })
})

describe('startLook', () => {
  /** Lets what was started run as far as it gets without waiting for anything. */
  const settled = () => new Promise(resolve => setImmediate(resolve))
  const NOT_CONNECTED = { ja: 'Claude が未接続です。工場設定で接続してください。', en: 'Claude is not connected. Connect it in the factory settings.' }

  it('answers that proposals are being made while a look is under way', async () => {
    // The test's environment has no token: a look cannot reach a real `claude`.
    assert.equal(claudeToken(), undefined)
    assert.equal(startLook(), undefined)
    assert.deepEqual(startLook(), { ja: 'いま提案を作っているところです。', en: 'Proposals are being made right now.' })
    await settled()
  })

  it('without Claude connected, ends the look at once with the reason, and says so in the journal', async () => {
    assert.equal(claudeToken(), undefined)
    at(5)
    assert.equal(startLook(), undefined)
    assert.deepEqual(lastLook(), { at: iso(5), running: true })
    await settled()
    assert.deepEqual(lastLook(), { at: iso(5), running: false, error: NOT_CONNECTED })
    const [line] = listLogs({ level: 'error' })
    assert.deepEqual(
      [line.kind, line.at, line.text],
      [
        'improve',
        iso(5),
        { ja: `自己改善: 提案を作れませんでした: ${NOT_CONNECTED.ja}`, en: `Self improvement: no proposals could be made: ${NOT_CONNECTED.en}` },
      ],
    )
    // Nothing is left running: the operator can ask again.
    assert.equal(startLook(), undefined)
    await settled()
  })

  it('leaves nothing behind of a look stopped before it answered: no error, and no line in the journal', async () => {
    assert.equal(claudeToken(), undefined)
    const newest = listLogs({})[0]?.seq ?? 0
    assert.equal(startLook(), undefined)
    stopLook()
    assert.equal(lastLook(), undefined)
    await settled()
    assert.equal(lastLook(), undefined)
    assert.equal(listLogs({})[0]?.seq ?? 0, newest)
  })
})

describe('the looks the factory makes by itself', () => {
  const settled = () => new Promise(resolve => setImmediate(resolve))
  const NOT_CONNECTED = { ja: 'Claude が未接続です。工場設定で接続してください。', en: 'Claude is not connected. Connect it in the factory settings.' }

  /** A task that came to an end, as the journal has it. */
  function ended(id: string, minute: number, status: 'done' | 'failed' | 'discarded'): void {
    at(minute)
    asked(id)
    set(id, { status })
  }

  /** A task the operator sent back, as the scheduler notes it. */
  function sentBack(id: string, minute: number): void {
    at(minute)
    asked(id)
    record('info', 'server', 'rework', { ja: `${id}: 差し戻し`, en: `${id}: sent back` }, { task: id })
  }

  /** A look that gave an answer, as it leaves its line in the journal. */
  function looked(minute: number, found: number): void {
    at(minute)
    record(
      'info',
      'server',
      'improve',
      { ja: '自己改善: 提案を作りました', en: 'Self improvement: made proposals' },
      { data: { look: iso(minute), found, dropped: 0 } },
    )
  }

  it('count the tasks sent back, failed or discarded and the tasks that came to their end, since the last look that answered', () => {
    ended('auto-old-a', 0, 'failed')
    sentBack('auto-old-b', 1)
    looked(2, 1)
    ended('auto-a', 3, 'failed')
    ended('auto-b', 4, 'discarded')
    ended('auto-c', 5, 'done')
    sentBack('auto-d', 6)
    // A repeat is a measurement: discarding it is its only end and says nothing about the factory.
    at(7)
    createTask({ id: 'auto-repeat', title: 'Again', prompt: 'Change it.', repo: 'app', hold: null, model: null, effort: null, repeats: 'auto-c' })
    set('auto-repeat', { status: 'discarded' })
    assert.deepEqual(standing(), {
      on: true,
      setbacks: { have: 3, need: 3 },
      finished: { have: 3, need: 10 },
      daily: 1,
      days: 14,
      spent: false,
      effect: 10,
      repositories: [],
    })
    assert.deepEqual(lookOnRecord(), { at: iso(2), running: false, found: 1, dropped: 0 })
  })

  it('count a task once, however many lines the journal has about it', () => {
    // Discarding a task fails it first; this one was sent back twice before.
    sentBack('auto-twice', 0)
    at(1)
    record('info', 'server', 'rework', { ja: 'auto-twice: 差し戻し', en: 'auto-twice: sent back' }, { task: 'auto-twice' })
    at(2)
    set('auto-twice', { status: 'failed' })
    set('auto-twice', { status: 'discarded' })
    // One that failed, was run again and then came to its end is one task that ended.
    ended('auto-again', 3, 'failed')
    at(4)
    set('auto-again', { status: 'done' })
    assert.deepEqual(
      [standing().setbacks, standing().finished],
      [
        { have: 2, need: 3 },
        { have: 2, need: 10 },
      ],
    )
  })

  it('do not make again that day a look of their own that the operator stopped', async () => {
    ended('auto-s1', 0, 'failed')
    ended('auto-s2', 1, 'failed')
    ended('auto-s3', 2, 'failed')
    at(5)
    consider()
    const cause = { kind: 'setbacks', count: 3 }
    assert.deepEqual(lastLook(), { at: iso(5), running: true, cause })
    stopLook()
    await settled()
    assert.equal(lastLook(), undefined)
    const [line] = listLogs()
    assert.deepEqual(
      [line.text, line.data],
      [
        { ja: '自己改善（自動）: 止めました', en: 'Self improvement (by itself): stopped' },
        { look: iso(5), stopped: true, cause },
      ],
    )
    // What had come still stands, the day's look is used up, and the stopped look is not the one the page tells of.
    assert.deepEqual([standing().setbacks, standing().spent, lookOnRecord()], [{ have: 3, need: 3 }, true, undefined])
    at(6)
    consider()
    assert.equal(lastLook(), undefined)
  })

  it('make one once enough has come, say in the journal that the factory made it, and make no second one that day', async () => {
    ended('auto-e', 0, 'failed')
    ended('auto-f', 1, 'failed')
    at(2)
    consider()
    // Two are not enough.
    assert.notEqual(lastLook()?.at, iso(2))
    ended('auto-g', 3, 'discarded')
    at(5)
    consider()
    const cause = { kind: 'setbacks', count: 3 }
    assert.deepEqual(lastLook(), { at: iso(5), running: true, cause })
    await settled()
    assert.deepEqual(lastLook(), { at: iso(5), running: false, cause, error: NOT_CONNECTED })
    const [line] = listLogs({ level: 'error' })
    assert.deepEqual(
      [line.text, line.data],
      [
        {
          ja: `自己改善（自動）: 提案を作れませんでした: ${NOT_CONNECTED.ja}`,
          en: `Self improvement (by itself): no proposals could be made: ${NOT_CONNECTED.en}`,
        },
        { look: iso(5), error: NOT_CONNECTED, cause },
      ],
    )
    // A look without an answer leaves what had come standing; today's looks are used up all the same.
    assert.deepEqual([standing().setbacks, standing().spent], [{ have: 3, need: 3 }, true])
    at(6)
    consider()
    assert.equal(lastLook()?.at, iso(5))
    // The next day it is tried again.
    at(24 * 60 + 6)
    consider()
    assert.deepEqual(lastLook(), { at: iso(24 * 60 + 6), running: true, cause })
    await settled()
  })

  it('follow the definition: the counts it names, a count turned off, and no look at all', async () => {
    saveFactoryText(`${DEFINITION}improve:\n  after: { setbacks: false, finished: 2 }\n  days: 7\n`)
    ended('auto-h', 0, 'failed')
    ended('auto-i', 1, 'done')
    assert.deepEqual(standing(), { on: true, setbacks: null, finished: { have: 2, need: 2 }, daily: 1, days: 7, spent: false, effect: 10, repositories: [] })
    saveFactoryText(`${DEFINITION}improve:\n  auto: false\n  after: { finished: 2 }\n`)
    at(2)
    consider()
    assert.notEqual(lastLook()?.at, iso(2))
    saveFactoryText(`${DEFINITION}improve:\n  after: { finished: 2 }\n`)
    consider()
    assert.deepEqual(lastLook(), { at: iso(2), running: true, cause: { kind: 'finished', count: 2 } })
    await settled()
  })

  it("leave the operator's own look as it was: no cause on it, and it does not use up the day", async () => {
    at(0)
    assert.equal(startLook(), undefined)
    await settled()
    assert.deepEqual(lastLook(), { at: iso(0), running: false, error: NOT_CONNECTED })
    assert.equal(standing().spent, false)
  })
})

describe('a look whose start fails', () => {
  it('is not left as under way: the next one can be started', () => {
    // A proposal kept from before without its title is what the question to the model cannot be written from.
    at(0)
    addImprovement('broken', { problem: { ja: '問題', en: 'A problem.' }, tasks: [], edits: [] } as never)
    assert.throws(() => startLook())
    assert.equal(lastLook()?.running ?? false, false)
    assert.throws(() => startLook())
  })
})

describe('waiting', () => {
  it('counts the proposals the operator has not answered', () => {
    const before = waiting()
    proposed('waits-a', 0, 'Plan in fewer words', [{ old: 'write a plan.', new: 'write a short plan.' }])
    proposed('waits-b', 1, 'Run the touched tests', [{ old: 'Make the change.', new: 'Make the change, and run its tests.' }])
    assert.equal(waiting(), before + 2)
    assert.equal(reject('waits-a', ''), undefined)
    assert.equal(waiting(), before + 1)
  })
})

describe('the figure a change is measured by', () => {
  it('is one there is, of a stage the definition has where it is a figure of a stage', () => {
    const stages = ['plan', 'implement']
    assert.deepEqual(measureOf({ metric: 'stage_cost', stage: 'implement' }, stages), { metric: 'stage_cost', stage: 'implement' })
    assert.deepEqual(measureOf({ metric: 'sent_back', stage: '' }, stages), { metric: 'sent_back' })
    // The stage of a figure that is not a stage's is left out.
    assert.deepEqual(measureOf({ metric: 'task_cost', stage: 'plan' }, stages), { metric: 'task_cost' })
    for (const not of [{ metric: 'stage_seconds', stage: 'deploy' }, { metric: 'stage_cost' }, { metric: 'happiness', stage: '' }, undefined, 'lost'])
      assert.equal(measureOf(not, stages), undefined)
  })

  it('is counted over the tasks that came to something before the approval and after it, a task still at work left out', () => {
    const ended = (id: string, minute: number, status: 'done' | 'failed' | 'discarded' | 'review', cost = 0) => {
      at(minute)
      asked(id)
      updateTask(id, { status, cost_usd: cost })
    }
    ended('measured-a', 0, 'failed', 1)
    ended('measured-b', 1, 'done', 3)
    ended('measured-c', 2, 'discarded', 2)
    ended('measured-d', 3, 'review', 4)
    // Approved at minute 10.
    ended('measured-e', 11, 'done', 1)
    ended('measured-f', 12, 'failed', 5)
    at(13)
    asked('measured-g')
    at(14)
    assert.deepEqual(watchOf('measured-lost', { metric: 'lost' }, iso(10), 5, 14), {
      have: 2,
      need: 5,
      before: { value: 0.5, count: 4 },
      after: { value: 0.5, count: 2 },
    })
    assert.deepEqual(watchOf('measured-cost', { metric: 'task_cost' }, iso(10), 5, 14), {
      have: 2,
      need: 5,
      before: { value: 3, count: 4 },
      after: { value: 5, count: 2 },
    })
  })
  it("is counted, where it is a stage's, over that stage's runs of tasks, and not over a repeat's", () => {
    const ran = (id: string, minute: number, cost: number) => {
      at(minute)
      record(
        'info',
        'server',
        'stage',
        { ja: 'x', en: 'x' },
        { task: id, data: { stage: 'implement', seconds: 30, cost, repo: 'app', version: { instructions: 'h', model: 'm', effort: null } } },
      )
    }
    at(0)
    asked('staged-a')
    ran('staged-a', 1, 1)
    // Approved at minute 10. One task runs the stage afterwards; the rest are repeats of the first one on another model.
    at(11)
    asked('staged-b')
    ran('staged-b', 12, 2)
    for (const [index, id] of ['staged-r1', 'staged-r2'].entries()) {
      at(13 + index)
      createTask({ id, title: id, prompt: 'Change it.', repo: 'app', hold: null, model: 'another-model', effort: null, repeats: 'staged-a' })
      ran(id, 14 + index, 9)
    }
    at(20)
    assert.deepEqual(watchOf('staged', { metric: 'stage_cost', stage: 'implement' }, iso(10), 3, 14, true), {
      have: 1,
      need: 3,
      before: { value: 1, count: 1 },
      after: { value: 2, count: 1 },
    })
  })
})

describe('an edit to instructions', () => {
  const text = 'Check the change.\n\n- Run the tests.\n  - With coverage.\n- Read the diff.\n'

  it('replaces what stands in them exactly once, and is nothing where it does not fit or changes nothing', () => {
    assert.equal(rewritten(text, [{ old: 'Run the tests.', new: 'Run the tests twice.' }]), text.replace('Run the tests.', 'Run the tests twice.'))
    assert.equal(rewritten(text, [{ old: 'Run the linter.', new: 'Run it.' }]), undefined)
    assert.equal(rewritten(text, [{ old: '- ', new: '* ' }]), undefined)
    assert.equal(rewritten(text, [{ old: 'Read the diff.', new: 'Read the diff.' }]), undefined)
  })

  it('fits a piece of several lines that was copied with the indentation it was shown in', () => {
    // The model reads the instructions inside a YAML block, six spaces in, and copies them as it sees them.
    const shown = (piece: string) => piece.replaceAll('\n', '\n      ')
    const made = rewritten(text, [{ old: shown('- Run the tests.\n  - With coverage.'), new: shown('- Run the tests.\n  - With coverage.\n  - Twice.') }])
    assert.equal(made, 'Check the change.\n\n- Run the tests.\n  - With coverage.\n  - Twice.\n- Read the diff.\n')
    // The indentation the instructions have themselves stays as it is.
    assert.equal(
      rewritten(text, [{ old: '      - Run the tests.\n        - With coverage.', new: '      - Run them.\n        - With coverage.' }]),
      text.replace('Run the tests.', 'Run them.'),
    )
  })
})
