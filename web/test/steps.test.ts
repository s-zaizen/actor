import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { positionOf, stepOfEvent, stepsOf } from "../src/features/task/steps.ts"
import { setLanguage } from "../src/i18n.ts"
import type { FactoryConfig, Stage, Status, Task } from "../src/lib/types.ts"

const stage = (id: string, title: Stage["title"]): Stage => ({ id, title, prompt: "" })
const LINE = [stage("plan", { ja: "計画", en: "Plan" }), stage("implement", { ja: "実装", en: "Implement" })]

/** The factory's line, which `app` goes through, and `docs` with a line of its own. The server gives each repository the stages it goes through. */
const config = {
  stages: LINE,
  workflow: stage("factory", { ja: "ファクトリー", en: "Factory" }),
  repositories: [
    { name: "app", stages: LINE, ownStages: false },
    { name: "docs", stages: [stage("write", "Write")], ownStages: true },
  ],
} as FactoryConfig

const task = (status: Status, stage: string | null = null) => ({ status, stage }) as Task

/** A task of a repository, as far as its steps go. */
const of = (repo: string, role: Task["role"] = null) => ({ repo, role })

describe("stepsOf", () => {
  it("puts the repository's stages between actor's own steps: the environment first, the review and the pull request last", () => {
    setLanguage("en")
    assert.deepEqual(stepsOf(config, of("app")), [
      { id: "prepare", title: "Environment" },
      { id: "plan", title: "Plan" },
      { id: "implement", title: "Implement" },
      { id: "review", title: "Review" },
      { id: "publish", title: "PR" },
    ])
  })

  it("takes a repository's own line where it has one, and the factory's for a repository the definition no longer names", () => {
    setLanguage("en")
    assert.deepEqual(
      stepsOf(config, of("docs")).map(step => step.id),
      ["prepare", "write", "review", "publish"],
    )
    assert.deepEqual(
      stepsOf(config, of("removed")).map(step => step.id),
      ["prepare", "plan", "implement", "review", "publish"],
    )
  })

  it("gives a goal's own run its one workflow, whatever its repository's line, and no pull request", () => {
    setLanguage("en")
    assert.deepEqual(stepsOf(config, of("docs", "factory")), [
      { id: "prepare", title: "Environment" },
      { id: "factory", title: "Factory" },
      { id: "review", title: "Review" },
    ])
  })

  it("titles the steps in the language in use", () => {
    setLanguage("ja")
    assert.deepEqual(
      stepsOf(config, of("app")).map(step => step.title),
      ["環境", "計画", "実装", "確認", "PR"],
    )
    assert.deepEqual(
      stepsOf(config, of("docs")).map(step => step.title),
      ["環境", "Write", "確認", "PR"],
    )
  })
})

describe("positionOf", () => {
  const steps = ["prepare", "plan", "implement", "review", "publish"].map(id => ({ id, title: id }))

  it("stands before the first step while the task is queued, and past the last once it is done", () => {
    assert.equal(positionOf(task("queued"), steps), -1)
    assert.equal(positionOf(task("done", "implement"), steps), steps.length)
  })

  it("stands at no step once the task is discarded, wherever it was", () => {
    assert.equal(positionOf(task("discarded"), steps), -1)
    assert.equal(positionOf(task("discarded", "plan"), steps), -1)
  })

  it("stands at the environment until the task is in a stage, then at that stage, also when it failed there", () => {
    assert.equal(positionOf(task("preparing"), steps), 0)
    assert.equal(positionOf(task("running", "implement"), steps), 2)
    assert.equal(positionOf(task("failed", "plan"), steps), 1)
  })

  it("stands at the review once every stage is done, and at the stage the task was held after when it waits early", () => {
    assert.equal(positionOf(task("review"), steps), 3)
    assert.equal(positionOf(task("review", "plan"), steps), 1)
  })

  it("stands at the pull request while it is being made", () => {
    assert.equal(positionOf(task("publishing", "implement"), steps), 4)
  })

  it("keeps a task at work on the line when its stage has left the definition", () => {
    assert.equal(positionOf(task("running", "removed"), steps), 0)
  })
})

describe("stepOfEvent", () => {
  it("files an event under its stage, and one outside any stage under the review", () => {
    assert.equal(stepOfEvent({ seq: 1, at: "2026-01-01T00:00:00.000Z", stage: "plan", data: {} }), "plan")
    assert.equal(stepOfEvent({ seq: 2, at: "2026-01-01T00:00:00.000Z", stage: null, data: { type: "actor", level: "feedback" } }), "review")
  })
})
