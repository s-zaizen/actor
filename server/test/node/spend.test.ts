import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { newSpend } from '../../src/node/spend.ts'

describe('newSpend', () => {
  it('counts each payment a tool wrote down once, and says how many named no amount', () => {
    const clone = mkdtempSync(join(tmpdir(), 'actor-spend-'))
    try {
      assert.equal(newSpend(clone), undefined)
      mkdirSync(join(clone, '.actor'))
      const paid = (entry: unknown) => appendFileSync(join(clone, '.actor', 'spend.jsonl'), `${typeof entry === 'string' ? entry : JSON.stringify(entry)}\n`)
      paid({ what: 'higgsfield', usd: 0.016, file: 'docs/design/home.png' })
      paid({ what: 'higgsfield', usd: null, unpriced: 'the estimate answered 404: {"detail":"Not Found"}', file: 'docs/design/list.png' })
      assert.deepEqual(newSpend(clone), { count: 2, sum: 0.016, unknown: 1, why: 'the estimate answered 404: {"detail":"Not Found"}' })
      // Asked again, nothing is new.
      assert.equal(newSpend(clone), undefined)
      // A line that is no payment is passed over, a negative amount is none, and one payment is never taken for a fortune.
      paid('not a line of JSON')
      paid({ what: 'higgsfield', usd: -3 })
      paid({ what: 'higgsfield', usd: 100000 })
      assert.deepEqual(newSpend(clone), { count: 2, sum: 50, unknown: 1 })
      assert.equal(newSpend(clone), undefined)
    } finally {
      rmSync(clone, { recursive: true, force: true })
    }
  })
})
