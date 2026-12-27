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
      paid({ what: 'higgsfield', model: 'a/model/text-to-image', usd: 0.5, file: 'docs/design/home.png' })
      paid({ what: 'higgsfield', model: 'a/model/edit', usd: 0.25, file: 'docs/design/list.png' })
      paid({
        what: 'higgsfield',
        model: 'a/model/edit',
        usd: null,
        unpriced: 'the estimate answered 404: {"detail":"Not Found"}',
        file: 'docs/design/form.png',
      })
      // In all, and the same by the tool and what it asked: what a page that takes the cost apart shows.
      assert.deepEqual(newSpend(clone), {
        count: 3,
        sum: 0.75,
        unknown: 1,
        why: 'the estimate answered 404: {"detail":"Not Found"}',
        lines: [
          { tool: 'higgsfield', asked: 'a/model/text-to-image', count: 1, sum: 0.5, unknown: 0 },
          { tool: 'higgsfield', asked: 'a/model/edit', count: 2, sum: 0.25, unknown: 1, why: 'the estimate answered 404: {"detail":"Not Found"}' },
        ],
      })
      // Asked again, nothing is new.
      assert.equal(newSpend(clone), undefined)
      // A line that is no payment is passed over, a negative amount is none, and one payment is never taken for a fortune.
      paid('not a line of JSON')
      paid({ what: 'higgsfield', usd: -3 })
      paid({ what: 'higgsfield', usd: 100000 })
      // A payment that names no tool is one all the same.
      assert.deepEqual(newSpend(clone), { count: 2, sum: 50, unknown: 1, lines: [{ tool: 'higgsfield', asked: null, count: 2, sum: 50, unknown: 1 }] })
      assert.equal(newSpend(clone), undefined)
    } finally {
      rmSync(clone, { recursive: true, force: true })
    }
  })
})
