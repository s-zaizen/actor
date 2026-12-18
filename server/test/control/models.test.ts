import '../support/data.ts'
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { claudeEfforts } from '../../src/control/models.ts'

describe('claudeEfforts', () => {
  const yes = { supported: true }
  const no = { supported: false }

  it('reads the efforts a Claude model takes from what Anthropic lists of it, each level by itself', () => {
    assert.deepEqual(claudeEfforts({ supported: true, low: yes, medium: yes, high: yes, xhigh: null, max: yes }), ['low', 'medium', 'high', 'max'])
    assert.deepEqual(claudeEfforts({ supported: true, low: yes, medium: yes, high: yes, xhigh: no, max: no }), ['low', 'medium', 'high'])
  })

  it('has none for a model that takes no effort at all, and does not know where Anthropic does not say', () => {
    assert.deepEqual(claudeEfforts({ supported: false, low: no, medium: no, high: no, xhigh: null, max: no }), [])
    assert.equal(claudeEfforts(null), null)
    assert.equal(claudeEfforts(undefined), null)
  })
})
