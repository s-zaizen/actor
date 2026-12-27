import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'
import { alone } from '../../src/node/git.ts'

/**
 * One worker at a time in a place: the lock that keeps two tasks of a repository from fetching into the same copy,
 * and from making the same environment at once. Each task has a worker process of its own, so the lock is a file.
 */
describe('one worker at a time in a place', () => {
  const dir = mkdtempSync(join(tmpdir(), 'actor-alone-'))
  let places = 0
  const place = () => join(dir, `place-${++places}`)
  const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
  /** The ID of a process that has ended. */
  const gone = () => spawnSync(process.execPath, ['-e', '']).pid!

  after(() => rmSync(dir, { recursive: true, force: true }))

  it('lets the next one in once the one inside is done, and leaves no lock behind', async () => {
    const path = place()
    const order: string[] = []
    const first = alone(path, async () => {
      order.push('first in')
      await sleep(100)
      order.push('first out')
    })
    const second = alone(
      path,
      async () => void order.push('second in'),
      () => order.push('second waits'),
    )
    await Promise.all([first, second])
    assert.deepEqual(order, ['first in', 'second waits', 'first out', 'second in'])
    assert.equal(existsSync(`${path}.lock`), false)
  })

  it("takes a lock that was made and is yet to be written for its owner's, and waits", async () => {
    // A lock is made and then written. A worker that looked in between and took it for nobody's would be inside
    // together with its owner.
    const path = place()
    writeFileSync(`${path}.lock`, '')
    let waited = false
    let inside = false
    const entered = alone(
      path,
      async () => void (inside = true),
      () => (waited = true),
    )
    await sleep(700)
    assert.deepEqual([waited, inside], [true, false])
    // Its owner is done.
    rmSync(`${path}.lock`)
    await entered
    assert.equal(inside, true)
  })

  it('takes over a lock whose owner is gone, and one that was never written', async () => {
    const dead = place()
    writeFileSync(`${dead}.lock`, String(gone()))
    assert.equal(await alone(dead, async () => 'in'), 'in')
    // Left empty by a worker that died before it wrote: old by now.
    const empty = place()
    writeFileSync(`${empty}.lock`, '')
    const then = new Date(Date.now() - 60_000)
    utimesSync(`${empty}.lock`, then, then)
    assert.equal(await alone(empty, async () => 'in'), 'in')
  })

  it("leaves a lock that is another worker's by the time it is done", async () => {
    const path = place()
    const other = String(process.ppid)
    await alone(path, async () => writeFileSync(`${path}.lock`, other))
    assert.equal(readFileSync(`${path}.lock`, 'utf8'), other)
  })

  it('gives up waiting when it is told to', async () => {
    const path = place()
    writeFileSync(`${path}.lock`, String(process.ppid))
    await assert.rejects(
      alone(
        path,
        async () => 'in',
        undefined,
        () => true,
      ),
      /Stopped\./,
    )
  })
})
