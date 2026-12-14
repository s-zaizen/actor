import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { bytes } from '../../src/node/memory.ts'

describe('bytes', () => {
  it('reads a size the way Docker prints it, in decimal or binary units', () => {
    assert.equal(bytes('462MB'), 462_000_000)
    assert.equal(bytes('12.3kB'), 12_300)
    assert.equal(bytes('2TB'), 2_000_000_000_000)
    assert.equal(bytes('1.5GiB'), 1.5 * 2 ** 30)
    assert.equal(bytes('512KiB'), 512 * 2 ** 10)
    assert.equal(bytes('0B'), 0)
  })

  it('reads a size with spaces around it or before its unit', () => {
    // `docker stats` prints "1.5GiB / 7.6GiB", and what is held is the part before the slash.
    assert.equal(bytes('1.5GiB / 7.6GiB'.split('/')[0]), 1.5 * 2 ** 30)
    assert.equal(bytes(' 100 MiB '), 100 * 2 ** 20)
  })

  it('counts whole bytes', () => {
    assert.equal(bytes('1.0001kB'), 1000)
    assert.equal(bytes('1.9999kB'), 2000)
  })

  it('is null for what is not a size', () => {
    for (const text of ['', 'N/A', '--', '512', 'MB', '1.5 parsecs']) assert.equal(bytes(text), null, text)
  })

  it('is null for what only looks like a number', () => {
    for (const text of ['1.2.3GB', '.GB', '5.GB', '.5GB']) assert.equal(bytes(text), null, text)
  })
})
