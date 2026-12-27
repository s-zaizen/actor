import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { conditionParts, figuresOf, leadOf, recentOf, runsItself, workedOn } from "../src/lib/goals.ts"
import type { Goal, GoalDetail, GoalPart, Status, Task } from "../src/lib/types.ts"

const task = (id: string, status: Status, goal: string | null = null, role: Task["role"] = null) => ({ id, status, goal, role }) as Task
const goal = (id: string, status: Goal["status"] = "waiting") => ({ id, title: id, status }) as Goal

describe("the recent tasks", () => {
  it("stand as they came where none is a part of a goal", () => {
    const tasks = [task("c", "running"), task("b", "review"), task("a", "done")]
    assert.deepEqual(recentOf(tasks, []), [{ task: tasks[0] }, { task: tasks[1] }, { task: tasks[2] }])
  })

  it("stand together under their goal, where the newest of them would stand alone", () => {
    const tasks = [task("e", "running"), task("d", "running", "g1"), task("c", "review"), task("b", "done", "g1"), task("a", "done", "g2")]
    assert.deepEqual(recentOf(tasks, [goal("g2"), goal("g1")]), [
      { task: tasks[0] },
      { goal: goal("g1"), parts: [tasks[1], tasks[3]] },
      { task: tasks[2] },
      { goal: goal("g2"), parts: [tasks[4]] },
    ])
  })

  it("stand alone while their goal has not arrived", () => {
    const tasks = [task("a", "running", "g-new")]
    assert.deepEqual(recentOf(tasks, []), [{ task: tasks[0] }])
  })
})

describe("a goal's tasks", () => {
  it("lead with one that waits for the operator, else one at work, else the newest", () => {
    const [done, running, review, failed] = [task("a", "done"), task("b", "running"), task("c", "review"), task("d", "failed")]
    assert.equal(leadOf([done, running, review, failed]), review)
    assert.equal(leadOf([done, running]), running)
    assert.equal(leadOf([done, task("z", "done")]), done)
  })

  it("make it a goal that is worked on while one of them has not come to its end", () => {
    const tasks = [task("a", "done", "g1"), task("b", "review", "g1"), task("c", "done", "g2")]
    assert.deepEqual(
      workedOn(tasks, [goal("g1"), goal("g2"), goal("g3")]).map(({ goal: found, parts }) => [found.id, parts.length]),
      [["g1", 2]],
    )
  })

  it("say whether the factory carries the goal through, which then is worked on until it says it is done, stopped or not", () => {
    const tasks = [
      task("f", "done", "g3", "factory"),
      task("e", "done", "g2", "factory"),
      task("d", "done", "g2"),
      task("c", "done", "g1", "factory"),
      task("b", "review", "g1"),
    ]
    assert.deepEqual([runsItself(tasks.filter(part => part.goal === "g1")), runsItself([tasks[2]])], [true, false])
    assert.deepEqual(
      workedOn(tasks, [goal("g1", "done"), goal("g2", "stopped"), goal("g3", "active")]).map(({ goal: found }) => found.id),
      ["g2", "g3"],
    )
  })
})

describe("a goal's own page", () => {
  it("reads a condition as what has to hold and how that is checked", () => {
    assert.deepEqual(conditionParts("greet.js greets in English | check: node --test test/greet.test.js"), {
      text: "greet.js greets in English",
      check: "node --test test/greet.test.js",
    })
    // A command with a pipe of its own stays whole; full-width signs, as a model may write them, are read too.
    assert.deepEqual(conditionParts("The build passes ｜ check： pnpm build | tail -1"), { text: "The build passes", check: "pnpm build | tail -1" })
    assert.deepEqual(conditionParts("The page opens"), { text: "The page opens", check: undefined })
  })

  it("adds up what its runs and tasks came to", () => {
    const part = (round: number, id: string | null, status: Status | null = id ? "done" : null): GoalPart => ({
      round,
      title: id ?? "later",
      task: id,
      own: Boolean(id?.startsWith("run")),
      status,
      cost: 0,
      after: [],
      worked: id ? 60_000 : 0,
      retries: 0,
      sentBack: 0,
    })
    const standing = (id: string, status: Status, more: Partial<Task> = {}) => ({ ...task(id, status, "g1"), pr_state: null, ...more }) as Task
    const detail = {
      cost: { all: 2.7, own: 0.8 },
      conditions: [{ id: "C1" }, { id: "C2" }, { id: "C3" }],
      rounds: [{ passed: 1 }, { passed: 2 }],
      // The list of tasks is ahead of what the page was told: `b` runs there, and counts as running.
      parts: [part(1, "run1"), part(1, "a"), part(2, "run2"), part(2, "b", "queued"), part(2, "c", "failed"), part(2, null), part(2, "gone", "discarded")],
    } as unknown as GoalDetail
    const parts = [
      standing("run1", "done", { role: "factory" }),
      standing("a", "done", { pr_state: "merged" }),
      standing("run2", "done", { role: "factory" }),
      standing("b", "running"),
      // `c` is not in the list: it stands as the page was told. A task the page does not list is not counted.
      standing("other", "done"),
    ]
    assert.deepEqual(figuresOf(detail, parts), {
      passed: 2,
      conditions: 3,
      round: 2,
      done: 1,
      // The discarded one is no longer a task of the goal's; what it cost and took stays in the sums.
      total: 4,
      active: 1,
      waiting: 1,
      queued: 1,
      merged: 1,
      spent: 2.7,
      own: 0.8,
      worked: 6 * 60_000,
    })
  })

  it("is in its first round before its first run has looked", () => {
    const detail = {
      cost: { all: 0, own: 0 },
      conditions: [],
      rounds: [],
      parts: [{ round: 1, title: "run", task: "run1", own: true, status: "running", cost: 0, after: [], worked: 0, retries: 0, sentBack: 0 }],
    } as unknown as GoalDetail
    const figures = figuresOf(detail, [])
    assert.deepEqual([figures.round, figures.passed, figures.conditions, figures.total, figures.spent], [1, 0, 0, 0, 0])
  })
})
