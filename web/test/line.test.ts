import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { lineOf, withOwn, withShared } from "../src/lib/line.ts"
import type { Stage } from "../src/lib/types.ts"

const stage = (id: string, prompt = `Do ${id}.`) => ({ id, title: id, prompt }) as Stage
const STAGES = [stage("plan"), stage("implement"), stage("verify")]

describe("a repository's line", () => {
  it("is the factory's where the repository has none of its own", () => {
    assert.deepEqual(
      lineOf(null, STAGES).map(entry => [entry.stage.id, entry.own]),
      [
        ["plan", false],
        ["implement", false],
        ["verify", false],
      ],
    )
    assert.deepEqual(lineOf([], STAGES), lineOf(null, STAGES))
  })

  it("has the factory's workflows it names and its own in its own order, and passes over a name the factory no longer has", () => {
    const own = stage("verify", "Check twice.")
    assert.deepEqual(
      lineOf(["implement", own, "gone"], STAGES).map(entry => [entry.stage.id, entry.own, entry.stage.prompt]),
      [
        ["implement", false, "Do implement."],
        ["verify", true, "Check twice."],
      ],
    )
  })

  it("gets a workflow of its own in the place of the factory's, and keeps the rest by name", () => {
    const own = stage("verify", "Check twice.")
    assert.deepEqual(withOwn(null, STAGES, own), ["plan", "implement", own])
    // Changed again, it is the same entry with what was typed.
    const again = stage("verify", "Check three times.")
    assert.deepEqual(withOwn(["plan", "implement", own], STAGES, again), ["plan", "implement", again])
  })

  it("is no line of its own again once its last own workflow is the factory's", () => {
    const own = stage("verify", "Check twice.")
    assert.equal(withShared(["plan", "implement", own], STAGES, "verify"), null)
    assert.equal(withShared(null, STAGES, "verify"), null)
    // Another of its own, or another order, is still a line of its own.
    const other = stage("plan", "Plan less.")
    assert.deepEqual(withShared([other, "implement", own], STAGES, "verify"), [other, "implement", "verify"])
    assert.deepEqual(withShared(["implement", "plan", own], STAGES, "verify"), ["implement", "plan", "verify"])
  })
})
