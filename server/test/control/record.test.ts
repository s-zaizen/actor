import '../support/data.ts'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { cleanPath } from '../../src/control/attachments.ts'
import { forPage } from '../../src/control/record.ts'
import type { TaskEvent } from '../../src/core/task.ts'

const event = (data: unknown): TaskEvent => ({ seq: 1, task_id: 't1', at: '2026-01-01T00:00:00.000Z', stage: 'plan', data })

describe('forPage', () => {
  it("sends actor's own notes as they are", () => {
    const note = event({ type: 'actor', level: 'info', text: 'Hello' })
    assert.equal(forPage(note), note)
  })

  it('sends what the page draws of a message, and cuts long tool input', () => {
    const shown = forPage(
      event({
        type: 'assistant',
        parent_tool_use_id: 'call_1',
        message: {
          content: [
            { type: 'text', text: 'Looking.' },
            { type: 'thinking', thinking: 'Hmm.', signature: 'secret' },
            { type: 'tool_use', id: 'call_2', name: 'Bash', input: { command: 'x'.repeat(6100), timeout: 5 } },
            { type: 'tool_use', id: 'call_3', name: 'StructuredOutput', input: {} },
          ],
        },
      }),
    )
    assert.deepEqual(shown?.data, {
      type: 'assistant',
      parent_tool_use_id: 'call_1',
      message: {
        content: [
          { type: 'text', text: 'Looking.' },
          { type: 'thinking', thinking: 'Hmm.' },
          { type: 'tool_use', id: 'call_2', name: 'Bash', input: { command: 'x'.repeat(6000), timeout: 5 }, omitted: 100 },
        ],
      },
    })
  })

  it("sends a tool's result as text, with how much was left out", () => {
    const shown = forPage(
      event({
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'call_2', content: [{ type: 'text', text: 'ok' }, { type: 'image' }], is_error: false }] },
      }),
    )
    assert.deepEqual(shown?.data, {
      type: 'user',
      parent_tool_use_id: null,
      message: { content: [{ type: 'tool_result', tool_use_id: 'call_2', is_error: false, content: 'ok\n[image]' }] },
    })
  })

  it('sends how a call ended, and nothing of what the page does not draw', () => {
    const shown = forPage(
      event({ type: 'result', is_error: false, total_cost_usd: 0.5, duration_ms: 10, num_turns: 3, session_id: 's', result: 'long answer', usage: {} }),
    )
    assert.deepEqual(shown?.data, { type: 'result', is_error: false, total_cost_usd: 0.5, duration_ms: 10, num_turns: 3, session_id: 's' })
    assert.equal(forPage(event({ type: 'system', subtype: 'init' })), undefined)
    assert.equal(forPage(event({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'StructuredOutput' }] } })), undefined)
  })
})

describe('cleanPath', () => {
  it('makes a path from a browser safe to write under a folder', () => {
    assert.equal(cleanPath('docs/a.txt'), 'docs/a.txt')
    assert.equal(cleanPath('..\\..\\etc\\passwd'), 'etc/passwd')
    assert.equal(cleanPath('/a/./b/../c'), 'a/b/c')
    assert.equal(cleanPath(' a\u0000b /c'), 'ab/c')
    assert.equal(cleanPath('../..'), undefined)
    assert.equal(cleanPath('x'.repeat(500))?.length, 400)
  })
})
