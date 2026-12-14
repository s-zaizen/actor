import { DATA } from '../support/data.ts'
import assert from 'node:assert/strict'
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { save } from '../../src/core/paths.ts'

/** A folder of the data folder for one test. */
const folder = (name: string) => join(DATA, 'paths', name)

describe('save', () => {
  it('makes the folders the file goes in', () => {
    const file = join(folder('new'), 'deep', 'down', 'note.txt')
    save(file, 'hello')
    assert.equal(readFileSync(file, 'utf8'), 'hello')
  })

  it('replaces a file whole, and leaves nothing else beside it', () => {
    const file = join(folder('replace'), 'state.json')
    save(file, 'the first, and longer than the second')
    save(file, 'the second')
    assert.equal(readFileSync(file, 'utf8'), 'the second')
    assert.deepEqual(readdirSync(folder('replace')), ['state.json'])
  })

  it('puts the new file in place of the old one rather than writing into it', () => {
    const file = join(folder('open'), 'state.json')
    save(file, 'old')
    // Whoever has the old file open goes on reading it whole: the new one only takes its name.
    const reader = openSync(file, 'r')
    try {
      save(file, 'new')
      const buffer = Buffer.alloc(16)
      assert.equal(buffer.toString('utf8', 0, readSync(reader, buffer, 0, buffer.length, 0)), 'old')
    } finally {
      closeSync(reader)
    }
    assert.equal(readFileSync(file, 'utf8'), 'new')
  })

  it('writes bytes as they are', () => {
    const file = join(folder('bytes'), 'image.png')
    save(file, new Uint8Array([0, 1, 254, 255]))
    assert.deepEqual([...readFileSync(file)], [0, 1, 254, 255])
  })

  it('gives the file the mode it is given, also in place of one that had another', () => {
    const file = join(folder('mode'), 'secrets.json')
    save(file, '{}', 0o644)
    save(file, '{"token":"x"}', 0o600)
    assert.equal(statSync(file).mode & 0o777, 0o600)
  })
})
