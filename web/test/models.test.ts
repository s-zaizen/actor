import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { effortsOf, effortsOfTask, harnessFits, listedAs, placeOf, takes } from "../src/lib/models.ts"
import type { ListedModel } from "../src/lib/types.ts"

/** The list as the server gives it: the local model's, OpenRouter's, then the account's, newest first. */
const MODELS: ListedModel[] = [
  { id: "local-coder", name: "local-coder", place: "own", efforts: null },
  { id: "openrouter/acme/coder-1", name: "Acme: Coder 1", place: "openrouter", efforts: ["low", "medium", "high"] },
  { id: "claude-opus-9", name: "Claude Opus 9", place: "claude", efforts: ["low", "medium", "high", "xhigh", "max"] },
  { id: "claude-opus-8", name: "Claude Opus 8", place: "claude", efforts: ["low", "medium", "high", "max"] },
  { id: "claude-haiku-9", name: "Claude Haiku 9", place: "claude", efforts: [] },
]

describe("listedAs", () => {
  it("finds a model by its name, and an alias as the newest of its family in the account", () => {
    assert.equal(listedAs("claude-opus-8", MODELS)?.name, "Claude Opus 8")
    assert.equal(listedAs("opus", MODELS)?.name, "Claude Opus 9")
    assert.equal(listedAs("sonnet", MODELS), undefined)
    assert.equal(listedAs(null, MODELS), undefined)
  })
})

describe("effortsOf", () => {
  it("gives what a model takes, and nothing to go by where that is not known", () => {
    assert.deepEqual(effortsOf("openrouter/acme/coder-1", MODELS), ["low", "medium", "high"])
    assert.equal(effortsOf("local-coder", MODELS), null)
    // The agent's own default, a model not in the list, and a list that has not come.
    assert.equal(effortsOf(null, MODELS), null)
    assert.equal(effortsOf("claude-sonnet-1", MODELS), null)
    assert.equal(effortsOf("opus", undefined), null)
    assert.equal(takes(null, "max"), true)
    assert.equal(takes(["low"], "max"), false)
  })
})

describe("effortsOfTask", () => {
  const stages = [{}, { model: "openrouter/acme/coder-1" }, {}]

  it("takes the efforts every stage takes on the model it would run on", () => {
    assert.deepEqual(effortsOfTask(stages, undefined, "opus", MODELS), ["low", "medium", "high"])
    // The task's own model is every stage's.
    assert.deepEqual(effortsOfTask(stages, "claude-opus-8", "opus", MODELS), ["low", "medium", "high", "max"])
    assert.deepEqual(effortsOfTask(stages, "claude-haiku-9", "opus", MODELS), [])
  })

  it("lets any effort be chosen where no model says", () => {
    assert.equal(effortsOfTask([{}, {}], undefined, null, MODELS), null)
    assert.equal(effortsOfTask([], "local-coder", null, MODELS), null)
  })
})

describe("harnessFits", () => {
  it("lets Claude Code alone run Claude's models, anything but Codex the local model, and anything OpenRouter's", () => {
    assert.deepEqual(
      (["pi", "claude-code", "codex"] as const).map(harness => [
        harnessFits("opus", MODELS, harness),
        harnessFits("local-coder", MODELS, harness),
        harnessFits("openrouter/acme/coder-1", MODELS, harness),
      ]),
      [
        [false, true, true],
        [true, true, true],
        [false, false, true],
      ],
    )
    // The agent's default model is Claude's; a provider chosen for OpenRouter's model leaves it to pi.
    assert.equal(placeOf(null, MODELS), "claude")
    assert.equal(harnessFits("openrouter/acme/coder-1@swift", MODELS, "claude-code"), false)
    assert.equal(harnessFits("openrouter/acme/coder-1@swift", MODELS, "pi"), true)
  })

  it("lets any agent be chosen while the list has not come", () => {
    assert.equal(placeOf("opus", undefined), undefined)
    assert.equal(harnessFits("opus", undefined, "codex"), true)
  })
})
