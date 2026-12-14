import '../support/data.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { attachmentFile, copyAttachments, removeAttachments, saveAttachment } from '../../src/control/attachments.ts'
import type { Attachment } from '../../src/core/attachments.ts'
import type { Task } from '../../src/core/task.ts'

const bytes = (text: string) => new TextEncoder().encode(text)

/** A task as these functions see it: its id, and the files its request lists. */
const task = (id: string, attachments: Attachment[]) => ({ id, attachments: attachments.length ? JSON.stringify(attachments) : null }) as Task

/** What a file of a task holds, as text; undefined when the task has no such file. */
const content = (of: Task, path: string) => {
  const file = attachmentFile(of, path)
  return file && readFileSync(file, 'utf8')
}

describe('saveAttachment', () => {
  it('keeps a file under its task, in the folders its path names, and says what it kept', () => {
    const kept = saveAttachment('save-1', 'docs/spec/login.md', bytes('# Login'))
    assert.deepEqual(kept, { path: 'docs/spec/login.md', size: 7 })
    assert.equal(content(task('save-1', [kept]), 'docs/spec/login.md'), '# Login')
  })

  it('keeps the bytes as they came', () => {
    const picture = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
    const kept = saveAttachment('save-2', 'bug.png', picture)
    assert.equal(kept.size, 6)
    assert.deepEqual(new Uint8Array(readFileSync(attachmentFile(task('save-2', [kept]), 'bug.png')!)), picture)
  })
})

describe('attachmentFile', () => {
  it('gives nothing for a path the task does not list, even where such a file is kept', () => {
    const listed = saveAttachment('file-1', 'a.txt', bytes('a'))
    saveAttachment('file-1', 'b.txt', bytes('b'))
    saveAttachment('file-2', 'secret.txt', bytes('s'))
    const asked = task('file-1', [listed])
    assert.equal(content(asked, 'a.txt'), 'a')
    assert.equal(attachmentFile(asked, 'b.txt'), undefined)
    assert.equal(attachmentFile(asked, '../file-2/secret.txt'), undefined)
    assert.equal(attachmentFile(task('file-1', []), 'a.txt'), undefined)
  })

  it('gives nothing for a listed path whose file is gone, or that is a folder', () => {
    saveAttachment('file-3', 'docs/inner.txt', bytes('x'))
    const listing = task('file-3', [
      { path: 'gone.txt', size: 4 },
      { path: 'docs', size: 0 },
    ])
    assert.equal(attachmentFile(listing, 'gone.txt'), undefined)
    assert.equal(attachmentFile(listing, 'docs'), undefined)
  })
})

describe('copyAttachments', () => {
  it('gives another task the same files, and leaves them with the first', () => {
    const files = [saveAttachment('copy-1', 'a.txt', bytes('a')), saveAttachment('copy-1', 'docs/b.md', bytes('# B'))]
    assert.equal(copyAttachments(task('copy-1', files), 'copy-2'), true)
    assert.deepEqual(
      files.map(file => content(task('copy-2', files), file.path)),
      ['a', '# B'],
    )
    assert.deepEqual(
      files.map(file => content(task('copy-1', files), file.path)),
      ['a', '# B'],
    )
  })

  it('copies nothing, and says so, when the files are no longer all there', () => {
    const kept = saveAttachment('copy-3', 'a.txt', bytes('a'))
    assert.equal(copyAttachments(task('copy-3', [kept, { path: 'gone.txt', size: 4 }]), 'copy-4'), false)
    assert.equal(attachmentFile(task('copy-4', [kept]), 'a.txt'), undefined)
  })

  it('copies nothing from a task whose files went with it', () => {
    const kept = saveAttachment('copy-5', 'a.txt', bytes('a'))
    removeAttachments('copy-5')
    assert.equal(copyAttachments(task('copy-5', [kept]), 'copy-6'), false)
  })
})

describe('removeAttachments', () => {
  it("removes a task's files and no other task's", () => {
    const first = saveAttachment('remove-1', 'a.txt', bytes('first'))
    const second = saveAttachment('remove-2', 'a.txt', bytes('second'))
    removeAttachments('remove-1')
    assert.equal(attachmentFile(task('remove-1', [first]), 'a.txt'), undefined)
    assert.equal(content(task('remove-2', [second]), 'a.txt'), 'second')
  })

  it('does nothing for a task that has no files', () => {
    assert.doesNotThrow(() => removeAttachments('remove-3'))
  })
})
