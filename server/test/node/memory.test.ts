import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import type { Upstream } from '../../src/core/protocol.ts'
import type { Task } from '../../src/core/task.ts'
import { begin, underway } from '../../src/node/job.ts'
import { STILL, bytes, observe, reading, still } from '../../src/node/memory.ts'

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

describe('reading', () => {
  const task = { id: 'T1abc' } as Task
  const stats = ['actor-t1abc-shop\t1.5GiB / 8GiB\t212.40%', 'actor-t1abc-db\t512MiB / 8GiB\t0.35%', 'actor-t2xyz-shop\t6GiB / 8GiB\t90.00%', ''].join('\n')

  it("takes the most memory one of the task's containers holds, and the CPU they use together", () => {
    const found = reading(stats, task)!
    assert.equal(found.memory, 1.5 * 2 ** 30)
    assert.ok(Math.abs(found.cpu - 212.75) < 1e-9)
  })

  it("leaves the other tasks' containers out", () => {
    assert.deepEqual(reading(stats, { id: 'T2xyz' } as Task), { memory: 6 * 2 ** 30, cpu: 90 })
  })

  it('has no figure for the CPU when Docker has none for one of the containers', () => {
    const found = reading('actor-t1abc-shop\t1.5GiB / 8GiB\t0.20%\nactor-t1abc-db\t-- / --\t--', task)!
    assert.equal(found.memory, 1.5 * 2 ** 30)
    assert.ok(Number.isNaN(found.cpu))
  })

  it("is undefined when none of the task's containers is named", () => {
    assert.equal(reading('', task), undefined)
    assert.equal(reading('actor-t2xyz-shop\t6GiB / 8GiB\t90.00%', task), undefined)
  })
})

describe('still', () => {
  const now = Date.parse('2026-01-01T12:00:00Z')
  const ago = (ms: number) => now - ms

  it('is a command that began long ago with the containers not at work since', () => {
    const command = { text: 'npm test', since: ago(STILL + 60_000) }
    assert.deepEqual(still([command], ago(STILL), now), [command])
  })

  it('is not one whose containers were at work a moment ago', () => {
    assert.deepEqual(still([{ text: 'npm test', since: ago(3 * STILL) }], ago(STILL - 1), now), [])
  })

  it('is not one that began a moment ago, however long the containers did nothing before it', () => {
    assert.deepEqual(still([{ text: 'npm test', since: ago(STILL - 1) }], ago(3 * STILL), now), [])
  })

  it('is told of once', () => {
    assert.deepEqual(still([{ text: 'npm test', since: ago(2 * STILL), told: true }], ago(2 * STILL), now), [])
  })
})

describe('observe', () => {
  const task = { id: 'T1abc', repo: 'shop', stage: 'verify' } as Task
  const idle = { memory: 2 ** 30, cpu: 1.5 }
  const busy = { memory: 2 ** 30, cpu: 180 }
  let sent: Upstream[]

  /** What the operator was told, in English. */
  const told = () =>
    sent.flatMap(message => {
      const data = message.type === 'event' ? (message.data as { type?: string; level?: string; text?: { en: string } }) : undefined
      return data?.type === 'actor' && data.text ? [`${data.level} ${message.type === 'event' && message.stage}: ${data.text.en}`] : []
    })

  /** A watch that looks every 20 seconds, for this long, and sees the same thing each time. */
  function watch(seen: { most: number; worked: number }, found: Parameters<typeof observe>[2], ms: number): void {
    for (let passed = 0; passed < ms; passed += 20_000) {
      mock.timers.tick(20_000)
      observe(task, seen, found)
    }
  }

  beforeEach(() => {
    mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T12:00:00Z') })
    sent = []
    begin(message => sent.push(message), task)
    underway.clear()
  })

  afterEach(() => mock.timers.reset())

  it('tells the operator, once, of a command that sits there while the containers use next to no CPU', () => {
    const seen = { most: 2 ** 30, worked: Date.now() }
    underway.set('call-1', { text: 'npm test', since: Date.now() })
    watch(seen, idle, STILL - 20_000)
    assert.deepEqual(told(), [])
    watch(seen, idle, 20_000)
    assert.deepEqual(told(), [
      'info verify: A command has been running for 10 minutes, and the containers of the environment have used next to no CPU for the last 10. It may be stuck: npm test',
    ])
    watch(seen, idle, 3 * STILL)
    assert.equal(told().length, 1)
  })

  it("names the command's own time limit, for the operator to know how long the stage would wait by itself", () => {
    const seen = { most: 2 ** 30, worked: Date.now() }
    underway.set('call-1', { text: 'npm test', since: Date.now(), limit: 1800 })
    watch(seen, idle, STILL)
    assert.match(told()[0], / for the last 10\. It may be stuck \(its time limit is 30 minutes\): npm test$/)
  })

  it('counts from when the containers were last at work, and says how long the command has run', () => {
    const seen = { most: 2 ** 30, worked: Date.now() }
    underway.set('call-1', { text: 'npm run build', since: Date.now() })
    watch(seen, busy, 5 * 60_000)
    watch(seen, idle, STILL - 20_000)
    assert.deepEqual(told(), [])
    watch(seen, idle, 20_000)
    assert.match(told()[0], /^info verify: A command has been running for 15 minutes, .* for the last 10\. It may be stuck: npm run build$/)
  })

  it('says nothing of a command whose result came back, nor of one that began while nothing ran', () => {
    const seen = { most: 2 ** 30, worked: Date.now() }
    underway.set('call-1', { text: 'npm test', since: Date.now() })
    watch(seen, idle, STILL - 20_000)
    underway.delete('call-1')
    underway.set('call-2', { text: 'npm run lint', since: Date.now() })
    watch(seen, idle, STILL - 20_000)
    assert.deepEqual(told(), [])
  })

  it('takes a look without figures as work, so that no command is called still on a guess', () => {
    const seen = { most: 2 ** 30, worked: Date.now() }
    underway.set('call-1', { text: 'npm test', since: Date.now() })
    watch(seen, undefined, 2 * STILL)
    watch(seen, { memory: 2 ** 30, cpu: Number.NaN }, 2 * STILL)
    assert.deepEqual(told(), [])
    watch(seen, idle, STILL)
    assert.equal(told().length, 1)
  })

  it('reports each new high of the memory the largest container holds', () => {
    const seen = { most: 0, worked: Date.now() }
    for (const gib of [1, 1.01, 3, 2]) observe(task, seen, { memory: gib * 2 ** 30, cpu: 180 })
    assert.deepEqual(sent, [
      { type: 'usage', memory: 2 ** 30 },
      { type: 'usage', memory: 3 * 2 ** 30 },
    ])
  })
})
