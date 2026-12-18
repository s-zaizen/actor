import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { dropAt, lined, moved } from "../src/lib/order.ts"

describe("moved", () => {
  it("takes the entry out and puts it in at its new place", () => {
    assert.deepEqual(moved(["a", "b", "c", "d"], 1, 3), ["a", "c", "d", "b"])
    assert.deepEqual(moved(["a", "b", "c", "d"], 3, 1), ["a", "d", "b", "c"])
    assert.deepEqual(moved(["a", "b"], 0, 0), ["a", "b"])
  })
})

describe("dropAt", () => {
  // Entries 1 to 4 can move (the first stays where it is), 40 high from 40 down.
  const middles = [60, 100, 140, 180]

  it("puts the entry before the first whose middle is below the pointer", () => {
    assert.equal(dropAt(middles, 85, 3, 1), 2)
    assert.equal(dropAt(middles, 125, 1, 1), 2)
    assert.equal(dropAt(middles, 200, 1, 1), 4)
  })

  it("never above the entries that can move, and where it was when the pointer is still in its half", () => {
    assert.equal(dropAt(middles, 0, 4, 1), 1)
    assert.equal(dropAt(middles, 110, 2, 1), 2)
    assert.equal(dropAt(middles, 90, 2, 1), 2)
  })
})

describe("lined", () => {
  it("takes the skip of the stage that has come first, and leaves the others", () => {
    const line = lined([
      { id: "plan", skip: "small" },
      { id: "verify", skip: "docs only" },
    ])
    assert.equal(line[0].skip, undefined)
    assert.equal(line[1].skip, "docs only")
    const kept = [{ id: "triage" }, { id: "plan", skip: "small" }]
    assert.equal(lined(kept), kept)
  })
})
