import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { setLanguage } from "../src/i18n.ts"
import { STATUS_LABEL, awaitsMerge, isActive, needsAttention, statusLabel, toneOf } from "../src/lib/status.ts"
import type { Status, Task } from "../src/lib/types.ts"

const STATUSES: Status[] = ["queued", "preparing", "running", "review", "publishing", "done", "failed", "discarded"]

const PR = "https://github.com/owner/app/pull/7"
/** A task as far as its pull request goes. */
const task = (status: Status, pr_url: string | null = null, pr_state: Task["pr_state"] = null) => ({ status, pr_url, pr_state })

describe("STATUS_LABEL", () => {
  it("names a state in the language in use when the name is read, not when the page was loaded", () => {
    setLanguage("en")
    assert.equal(STATUS_LABEL.review, "Waiting for review")
    setLanguage("ja")
    assert.equal(STATUS_LABEL.review, "確認待ち")
  })

  it("gives every state a name of its own in each language", () => {
    for (const language of ["ja", "en"] as const) {
      setLanguage(language)
      assert.equal(new Set(STATUSES.map(status => STATUS_LABEL[status])).size, STATUSES.length, language)
    }
  })
})

describe("statusLabel", () => {
  it("says of a done task what became of its pull request", () => {
    setLanguage("en")
    assert.equal(statusLabel(task("done", PR, "open")), "Awaiting merge")
    assert.equal(statusLabel(task("done", PR, null)), "Awaiting merge")
    assert.equal(statusLabel(task("done", PR, "merged")), "Merged")
    assert.equal(statusLabel(task("done", PR, "closed")), "Closed unmerged")
  })

  it("names the state alone where there is no pull request to speak of", () => {
    setLanguage("en")
    assert.equal(statusLabel(task("done")), "Done")
    assert.equal(statusLabel(task("publishing", PR, "open")), "Creating the PR")
    assert.equal(statusLabel(task("failed")), "Failed")
  })

  it("speaks the language in use", () => {
    setLanguage("ja")
    assert.equal(statusLabel(task("done", PR, "merged")), "マージ済み")
    assert.equal(statusLabel(task("running")), "実行中")
  })
})

describe("awaitsMerge", () => {
  it("holds for a done task whose pull request nobody has merged or closed yet", () => {
    assert.equal(awaitsMerge(task("done", PR, "open")), true)
    // The server has not looked at the pull request yet.
    assert.equal(awaitsMerge(task("done", PR, null)), true)
    assert.equal(awaitsMerge(task("done", PR, "merged")), false)
    assert.equal(awaitsMerge(task("done", PR, "closed")), false)
    assert.equal(awaitsMerge(task("done")), false)
    assert.equal(awaitsMerge(task("publishing", PR, "open")), false)
  })
})

describe("the kinds of state", () => {
  it("tells a task on its way from one the operator has to act on; done and discarded are neither", () => {
    assert.deepEqual(STATUSES.filter(isActive), ["queued", "preparing", "running", "publishing"])
    assert.deepEqual(
      STATUSES.filter(status => needsAttention({ status })),
      ["review", "failed"],
    )
  })

  it("gives each state the tone it is drawn in: at work, waiting on the operator, failed, done, or still", () => {
    // A queued task is on its way, but nothing works on it yet.
    assert.deepEqual(Object.fromEntries(STATUSES.map(status => [status, toneOf(status)])), {
      queued: "idle",
      preparing: "active",
      running: "active",
      review: "attention",
      publishing: "active",
      done: "success",
      failed: "danger",
      discarded: "idle",
    })
  })
})
