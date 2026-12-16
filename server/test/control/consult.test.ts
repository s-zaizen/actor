import '../support/data.ts'
import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { addEvent, createTask } from '../../src/control/db.ts'
import { consult, cut, taskRecord } from '../../src/control/consult.ts'
import { loadFactory, resetFactory, saveFactory } from '../../src/control/definition.ts'
import type { TaskFlow } from '../../src/control/flows.ts'
import { claudeToken, saveSecrets } from '../../src/core/credentials.ts'
import { Problem } from '../../src/core/i18n.ts'
import type { Localized } from '../../src/core/i18n.ts'
import type { Filled } from '../../src/core/report.ts'
import { answer } from '../support/standins/openrouter.ts'
import type { Asked, Router } from '../support/standins/openrouter.ts'

function asked(id: string): void {
  createTask({ id, title: 'Add a dark mode', prompt: 'Add a dark mode to the settings page.', repo: 'app', hold: null, model: null, effort: null })
}

/** A task's flow as the factory's figures give it. */
const flowOf = (id: string, figures: Partial<TaskFlow> = {}): TaskFlow => ({
  id,
  title: 'Add a dark mode',
  repo: 'app',
  at: '2026-03-02T09:00:00.000Z',
  outcome: 'open',
  reviewed: true,
  published: true,
  sendBacks: 0,
  worked: 0,
  waited: 0,
  toReview: null,
  toPull: null,
  cost: 0,
  rework: 0,
  causes: [],
  ...figures,
})

const note = (id: string, stage: string | null, level: string, text: Localized, more: object = {}) =>
  addEvent(id, stage, { type: 'actor', level, text, ...more })
const report = (id: string, stage: string, sections: Filled[]) => note(id, stage, 'report', stage, { sections })

const passage = (title: string, value: Localized): Filled => ({ title: { ja: title, en: title }, type: 'text', value })
const points = (title: string, value: Localized[]): Filled => ({ title: { ja: title, en: title }, type: 'list', value })

describe('cut', () => {
  it('leaves a text of at most so many characters as it is, and cuts a longer one there with a mark', () => {
    assert.equal(cut('abc', 3), 'abc')
    assert.equal(cut('abcd', 3), 'abc…')
    assert.equal(cut('', 3), '')
  })
})

describe('taskRecord', () => {
  it('writes how the task went, what the operator said, its errors, and what each stage reported the last time it ran, in English', () => {
    asked('told')
    note('told', 'prepare', 'info', { ja: 'owner/app を取得しています', en: 'Fetching owner/app' })
    note('told', 'plan', 'stage', { ja: '計画', en: 'Plan' })
    addEvent('told', 'plan', { type: 'assistant', message: { id: 'a1', content: [{ type: 'text', text: 'Reading the settings page.' }] } })
    report('told', 'plan', [
      passage('Approach', 'Add a theme switch to the settings page.'),
      { title: 'Planned changes', type: 'files', value: [{ path: 'src/settings.tsx', change: 'Add the switch.' }] },
      points('How it will be checked', ['npm test', 'Open the settings page.']),
    ])
    report('told', 'implement', [passage('What was done', 'Added the switch.')])
    note('told', null, 'feedback', 'Keep the old colours as the default.')
    note('told', 'implement', 'error', { ja: 'Claude Code が結果を出さずに終わりました。', en: 'Claude Code ended without a result (exit 137).' })
    report('told', 'implement', [passage('What was done', 'Added the switch, with the old colours as the default.')])
    note('told', 'verify', 'feedback', 'Check the contrast too.', { queued: true })
    report('told', 'verify', [
      passage('Summary', '  '),
      {
        title: { ja: '検査', en: 'Checks' },
        type: 'checks',
        value: [
          { command: 'npm test', result: 'passed', detail: '120 passed' },
          { command: 'npm run lint', result: 'failed', detail: '2 errors' },
          { command: 'npm run e2e', result: 'skipped', detail: { ja: 'ブラウザがありません。', en: 'No browser in the environment.' } },
        ],
      },
      { title: 'Screens', type: 'images', value: [{ path: '.actor/shots/dark.png', caption: 'The dark settings page.' }] },
      points('Not verified', []),
    ])
    const flow = flowOf('told', { sendBacks: 1, worked: 4800, waited: 6000, cost: 5, rework: 2 })
    assert.equal(
      taskRecord(flow),
      [
        '### told — Add a dark mode',
        'repository app; outcome open; cost $5.00 ($2.00 of it after the first review); at work 80 min; waited for the operator 100 min; sent back 1 times',
        'The operator said: Keep the old colours as the default.',
        'The operator said: Check the contrast too.',
        'Error: Claude Code ended without a result (exit 137).',
        '[plan] Approach: Add a theme switch to the settings page.',
        '[plan] How it will be checked: npm test',
        '[plan] How it will be checked: Open the settings page.',
        '[implement] What was done: Added the switch, with the old colours as the default.',
        '[verify] Checks (failed): npm run lint — 2 errors',
        '[verify] Checks (skipped): npm run e2e — No browser in the environment.',
      ].join('\n'),
    )
  })

  it('cuts each part to a length of its own, keeps the last three errors, and the first six points and checks that did not pass of a section', () => {
    asked('long')
    note('long', null, 'feedback', 'f'.repeat(900))
    for (const word of ['first', 'second', 'third', 'fourth']) note('long', 'implement', 'error', word)
    note('long', 'implement', 'error', 'e'.repeat(500))
    report('long', 'verify', [
      passage('Summary', 'x'.repeat(500)),
      points(
        'Remaining',
        Array.from({ length: 8 }, (_, index) => `${index}${'p'.repeat(349)}`),
      ),
      {
        title: 'Checks',
        type: 'checks',
        value: [
          { command: 'npm test', result: 'passed', detail: '' },
          ...Array.from({ length: 8 }, (_, index) => ({ command: `${index}${'c'.repeat(199)}`, result: 'failed' as const, detail: 'd'.repeat(300) })),
        ],
      },
    ])
    const lines = taskRecord(flowOf('long', { title: 'T'.repeat(200) })).split('\n')
    const starting = (start: string) => lines.filter(line => line.startsWith(start))
    assert.equal(lines[0], `### long — ${'T'.repeat(160)}…`)
    assert.deepEqual(starting('The operator said:'), [`The operator said: ${'f'.repeat(800)}…`])
    assert.deepEqual(starting('Error:'), ['Error: third', 'Error: fourth', `Error: ${'e'.repeat(400)}…`])
    assert.deepEqual(starting('[verify] Summary:'), [`[verify] Summary: ${'x'.repeat(400)}…`])
    assert.deepEqual(
      starting('[verify] Remaining:'),
      Array.from({ length: 6 }, (_, index) => `[verify] Remaining: ${index}${'p'.repeat(299)}…`),
    )
    assert.deepEqual(
      starting('[verify] Checks'),
      Array.from({ length: 6 }, (_, index) => `[verify] Checks (failed): ${index}${'c'.repeat(119)}… — ${'d'.repeat(240)}…`),
    )
  })

  it('writes only the figures of a task that left nothing to say', () => {
    asked('quiet')
    assert.equal(
      taskRecord(flowOf('quiet', { outcome: 'review', published: false, worked: 89, waited: 31 })),
      [
        '### quiet — Add a dark mode',
        'repository app; outcome review; cost $0.00 ($0.00 of it after the first review); at work 1 min; waited for the operator 1 min; sent back 0 times',
      ].join('\n'),
    )
  })
})

describe('consult', () => {
  it('refuses at once without a Claude token, before it starts anything', async () => {
    // The test's environment has no token: nothing here may reach a real `claude`.
    assert.equal(claudeToken(), undefined)
    let started = false
    await assert.rejects(
      consult('Read this.', { type: 'object' }, () => (started = true)),
      (error: unknown) => {
        assert.ok(error instanceof Problem)
        assert.deepEqual(error.text, {
          ja: 'Claude が未接続です。工場の設定で接続してください。',
          en: 'Claude is not connected. Connect it in the factory settings.',
        })
        return true
      },
    )
    assert.equal(started, false)
  })

  describe("with one of OpenRouter's models as the definition's", () => {
    const schema = { type: 'object', properties: { verdict: { type: 'string' } }, required: ['verdict'] }
    const router: Router = { key: 'sk-or-v1-standin', models: { 'acme/coder-1': { name: 'Acme: Coder 1' } } }
    const real = globalThis.fetch
    let chats: Asked[] = []

    before(() => {
      saveFactory({ ...loadFactory(), agent: { model: 'openrouter/acme/coder-1' } })
      // OpenRouter is the stand-in's; nothing else is asked for here.
      globalThis.fetch = async (input, init) => (await answer(new Request(input, init), router, chat => chats.push(chat))) ?? real(input, init)
    })

    after(() => {
      globalThis.fetch = real
      resetFactory()
      saveSecrets({ openrouterKey: '' })
    })

    it('refuses without a key for OpenRouter', async () => {
      await assert.rejects(consult('Read this.', schema), { message: 'There is no key for OpenRouter. Save one in the factory settings.' })
      assert.deepEqual(chats, [])
    })

    it('asks the model through OpenRouter, with the form as the one tool it has to call, and says what that cost', async () => {
      saveSecrets({ openrouterKey: router.key })
      router.answer = { form: { verdict: 'fine' }, cost: 0.004 }
      assert.deepEqual(await consult('Read this.', schema), { output: { verdict: 'fine' }, cost: 0.004 })
      assert.deepEqual(chats, [{ model: 'acme/coder-1', text: 'Read this.', tool: 'answer', parameters: schema }])
    })

    it('holds OpenRouter to the provider chosen for the model', async () => {
      saveFactory({ ...loadFactory(), agent: { model: 'openrouter/acme/coder-1@swift/fast' } })
      chats = []
      assert.deepEqual(await consult('Read this.', schema), { output: { verdict: 'fine' }, cost: 0.004 })
      assert.deepEqual(chats, [
        { model: 'acme/coder-1', text: 'Read this.', tool: 'answer', parameters: schema, provider: { only: ['swift/fast'], allow_fallbacks: false } },
      ])
      saveFactory({ ...loadFactory(), agent: { model: 'openrouter/acme/coder-1' } })
    })

    it('says what came back when the model did not hand in the form', async () => {
      router.answer = undefined
      await assert.rejects(consult('Read this.', schema), /^Error: OpenRouter's model \(acme\/coder-1\) returned no answer: \{.*"No\."/)
    })

    it('says what OpenRouter said when it does not take the key', async () => {
      saveSecrets({ openrouterKey: 'sk-or-v1-another' })
      await assert.rejects(consult('Read this.', schema), { message: "OpenRouter's model (acme/coder-1) returned no answer: User not found." })
    })
  })
})
