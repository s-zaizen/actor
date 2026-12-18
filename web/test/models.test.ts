import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { effortsOf, effortsOfTask, listedAs, takes } from "../src/lib/models.ts"
import type { ListedModel } from "../src/lib/types.ts"

/** The list as the server gives it: the local model's, OpenRouter's, then the account's, newest first. */
const MODELS: ListedModel[] = [
  { id: "local-coder", name: "local-coder", efforts: null },
  { id: "openrouter/acme/coder-1", name: "Acme: Coder 1", efforts: ["low", "medium", "high"] },
  { id: "claude-opus-9", name: "Claude Opus 9", efforts: ["low", "medium", "high", "xhigh", "max"] },
  { id: "claude-opus-8", name: "Claude Opus 8", efforts: ["low", "medium", "high", "max"] },
  { id: "claude-haiku-9", name: "Claude Haiku 9", efforts: [] },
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
