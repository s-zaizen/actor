import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { heatOf, loadOf } from "../src/features/tasks/load.ts"
import type { Node } from "../src/lib/types.ts"

/** A machine that answers, with what it has for tasks and what the tasks at work were given. */
const node = (capacity: Node["capacity"], used: Node["used"], answers = true) => ({ status: answers ? ({} as Node["status"]) : null, capacity, used })

describe("loadOf", () => {
  it("is nothing for a factory with no machine, and for one where no task is at work", () => {
    assert.equal(loadOf([]), 0)
    assert.equal(loadOf([node({ cpus: 8, memory: 32 }, { cpus: 0, memory: 0 })]), 0)
  })

  it("is the fuller of the two shares, CPUs or memory", () => {
    assert.equal(loadOf([node({ cpus: 8, memory: 32 }, { cpus: 4, memory: 8 })]), 0.5)
    assert.equal(loadOf([node({ cpus: 8, memory: 32 }, { cpus: 2, memory: 24 })]), 0.75)
  })

  it("counts the machines together, so one full machine among idle ones is a part of the whole", () => {
    assert.equal(loadOf([node({ cpus: 8, memory: 16 }, { cpus: 8, memory: 16 }), node({ cpus: 24, memory: 48 }, { cpus: 0, memory: 0 })]), 0.25)
  })

  it("leaves out a machine that does not answer", () => {
    assert.equal(loadOf([node({ cpus: 8, memory: 16 }, { cpus: 4, memory: 4 }), node({ cpus: 8, memory: 16 }, { cpus: 8, memory: 16 }, false)]), 0.5)
    assert.equal(loadOf([node(null, { cpus: 0, memory: 0 })]), 0)
  })

  it("never says more than everything", () => {
    assert.equal(loadOf([node({ cpus: 4, memory: 8 }, { cpus: 6, memory: 8 })]), 1)
  })
})

describe("heatOf", () => {
  it("is nothing while nothing works, and one step as soon as anything does", () => {
    assert.equal(heatOf(0), 0)
    assert.equal(heatOf(0.02), 0.2)
  })

  it("goes up a step with every tenth of the load, two tenths of its own each", () => {
    assert.deepEqual([0.1, 0.13, 0.2, 0.3, 0.4].map(heatOf), [0.2, 0.2, 0.4, 0.6, 0.8])
  })

  it("is all there is from half the load on", () => {
    assert.deepEqual([0.5, 0.75, 1].map(heatOf), [1, 1, 1])
  })
})
