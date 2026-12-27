import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { followed, lineOf, withChangedLines, withOwn, withShared } from "../src/lib/line.ts"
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
  describe("when the factory's workflows change", () => {
    const own = stage("verify", "Check twice.")
    const mirrored = ["plan", "implement", own]

    it("goes with them where it named them one for one: a new one is in it, in the factory's order", () => {
      const more = [STAGES[0], stage("triage"), STAGES[1], STAGES[2]]
      assert.deepEqual(followed(mirrored, STAGES, more), ["plan", "triage", "implement", own])
      // Moved, it is in the factory's order.
      assert.deepEqual(followed(mirrored, STAGES, [STAGES[2], STAGES[0], STAGES[1]]), [own, "plan", "implement"])
      assert.equal(followed(null, STAGES, more), null)
    })

    it("loses the name of a workflow the factory took out, and keeps what the repository wrote of its own", () => {
      // A name that stayed would be refused when the definition is saved, and the page could not mend it.
      assert.deepEqual(followed(mirrored, STAGES, [STAGES[1], STAGES[2]]), ["implement", own])
      // Its own of the workflow that was taken out is the repository's alone from then on, where it stood.
      assert.deepEqual(followed(mirrored, STAGES, [STAGES[0], STAGES[1]]), ["plan", "implement", own])
      // And it still goes with the factory's workflows after that.
      assert.deepEqual(followed(["plan", "implement", own], [STAGES[0], STAGES[1]], [STAGES[0], stage("triage"), STAGES[1]]), [
        "plan",
        "triage",
        "implement",
        own,
      ])
    })

    it("only loses names where it has a choice or an order of its own", () => {
      const byHand = ["implement", "plan"]
      assert.deepEqual(followed(byHand, STAGES, [...STAGES, stage("ready")]), byHand)
      assert.deepEqual(followed(byHand, STAGES, [STAGES[1], STAGES[2]]), ["implement"])
      assert.equal(followed(["plan"], STAGES, [STAGES[1]]), null)
    })

    it("is no line of its own once it names the factory's workflows one for one", () => {
      assert.equal(followed(["plan", "implement"], STAGES.slice(0, 2), STAGES.slice(0, 2)), null)
    })
  })

  describe("as a save sends it", () => {
    const own = stage("verify", "Check twice.")
    const read = [
      { name: "app", github: "acme/app", line: ["plan", own] as (string | Stage)[] | null },
      { name: "site", github: "acme/site", line: null as (string | Stage)[] | null },
    ]

    it("is left out where it is as it was read, so that the server keeps the one it has by then", () => {
      const sent = withChangedLines(structuredClone(read), read)
      assert.deepEqual(
        sent.map(repository => "line" in repository),
        [false, false],
      )
      assert.deepEqual(sent[0], { name: "app", github: "acme/app" })
    })

    it("is sent where it was changed here, taken back, or belongs to a repository that is new or renamed", () => {
      const changed = stage("verify", "Check three times.")
      const sent = withChangedLines(
        [
          { ...read[0], line: ["plan", changed] },
          { ...read[1], name: "pages" },
          { name: "new", github: "acme/new", line: null },
        ],
        read,
      )
      assert.deepEqual(
        sent.map(repository => ("line" in repository ? repository.line : "left out")),
        [["plan", changed], null, null],
      )
      // Its own taken back: no line is said, which is not the same as saying nothing.
      assert.deepEqual(withChangedLines([{ ...read[0], line: null }], read), [{ ...read[0], line: null }])
    })
  })
})
