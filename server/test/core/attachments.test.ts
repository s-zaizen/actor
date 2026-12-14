import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ATTACHMENTS, attachmentsOf } from '../../src/core/attachments.ts'

describe('attachmentsOf', () => {
  it('reads the files handed over with a request, as the task keeps them', () => {
    const files = [
      { path: 'sales/2026.xlsx', size: 20_480 },
      { path: 'bug.png', size: 512 },
    ]
    assert.deepEqual(attachmentsOf({ attachments: JSON.stringify(files) }), files)
  })

  it('is none for a task without attachments', () => {
    assert.deepEqual(attachmentsOf({ attachments: null }), [])
  })
})

describe('ATTACHMENTS', () => {
  it('is a folder of the clone under .actor/, which git there ignores, so the files are no part of the change', () => {
    assert.match(ATTACHMENTS, /^\.actor\/[^/]+$/)
  })
})
