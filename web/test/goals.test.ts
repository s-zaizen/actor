import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { accountOf, conditionParts, figuresOf, leadOf, recentOf, runsItself, tokensOf, waitsOnOperator, workedOn } from "../src/lib/goals.ts"
import type { Goal, GoalDetail, GoalPart, Spent, StageCost, Status, Task, ToolCost } from "../src/lib/types.ts"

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

describe("what waits on the operator", () => {
  const carried = (id: string, status: Goal["status"], handed: string[] = []) => ({ ...goal(id, status), carried: true, handed }) as Goal

  it("is a task that waits for its review or has failed, where it stands alone or in a group started by hand", () => {
    const waits = waitsOnOperator([goal("group")])
    assert.deepEqual(
      [task("a", "review"), task("b", "failed"), task("c", "running"), task("d", "review", "group"), task("e", "review", "not-arrived")].map(waits),
      [true, true, false, true, true],
    )
  })

  it("is not a task of a goal the factory carries through: it approves, merges in turn and runs again by itself", () => {
    const waits = waitsOnOperator([carried("g1", "active", ["left"])])
    // In its review until the pull request before it has merged, or failed half a minute before it is run again.
    assert.deepEqual([task("a", "review", "g1"), task("b", "failed", "g1")].map(waits), [false, false])
    // Unless the factory has left it to the operator.
    assert.equal(waits(task("left", "review", "g1")), true)
  })

  it("is the goal's own run where the goal waits for the operator, and whatever is left of a goal that has ended", () => {
    const run = task("run", "failed", "g1", "factory")
    assert.equal(waitsOnOperator([carried("g1", "active")])(run), false)
    assert.equal(waitsOnOperator([carried("g1", "waiting")])(run), true)
    // Stopped, it is the goal that is let go on, and its tasks with it.
    assert.equal(waitsOnOperator([carried("g1", "stopped")])(task("a", "failed", "g1")), false)
    assert.equal(waitsOnOperator([carried("g1", "done")])(task("a", "review", "g1")), true)
  })
})

describe("a goal whose only run was discarded", () => {
  it("is still worked on: it is stopped, and can be let go on, though the list of tasks has nothing of it", () => {
    const stopped = { ...goal("g1", "stopped"), carried: true } as Goal
    assert.equal(runsItself([], stopped), true)
    assert.deepEqual(
      workedOn([], [stopped, goal("group")]).map(({ goal: found, parts }) => [found.id, parts.length]),
      [["g1", 0]],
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
      spent: null,
      held: null,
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

  it("counts a task that will never start neither among what is to come nor among its tasks", () => {
    const planned = (title: string, barred: boolean) => ({ round: 1, title, task: null, own: false, status: null, cost: 0, after: [], worked: 0, barred })
    const detail = {
      cost: { all: 0, own: 0 },
      conditions: [],
      rounds: [{ passed: 0 }],
      parts: [planned("later", false), planned("never", true)],
    } as unknown as GoalDetail
    const figures = figuresOf(detail, [])
    assert.deepEqual([figures.queued, figures.total], [1, 1])
  })

  it("keeps a stage called as one of its own lines apart from that line", () => {
    const stage = (id: string, cost: number) => ({
      stage: id,
      title: id,
      model: "m",
      runs: 1,
      cost,
      again: 0,
      input: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
    })
    const spent = { stages: [stage("other", 1), stage("tools", 2)], tools: [], other: 0.5 }
    const account = accountOf({ parts: [{ round: 1, cost: 3.5, spent }] } as unknown as GoalDetail)
    assert.deepEqual(
      account.stages.map(line => [line.key, line.cost]),
      [
        ["stage:other", 1],
        ["stage:tools", 2],
        ["other", 0.5],
      ],
    )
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

describe("a goal's cost, taken apart", () => {
  const stage = (id: string, cost: number, more: Partial<StageCost> = {}): StageCost => ({
    stage: id,
    title: { ja: id, en: id },
    model: "small",
    runs: 1,
    cost,
    again: 0,
    input: 10,
    cacheRead: 100,
    cacheWrite: 0,
    output: 5,
    ...more,
  })
  const paid = (asked: string, count: number, cost: number, more: Partial<ToolCost> = {}): ToolCost => ({
    tool: "pictures",
    title: "Pictures",
    asked,
    count,
    cost,
    unknown: 0,
    ...more,
  })
  const part = (round: number, cost: number, spent: Spent | null): GoalPart =>
    ({
      round,
      title: `r${round}`,
      task: spent ? `t${round}${cost}` : null,
      own: false,
      status: "done",
      cost,
      after: [],
      worked: 0,
      retries: 0,
      sentBack: 0,
      spent,
      held: null,
    }) as GoalPart
  const detail = {
    parts: [
      // The goal's own run: its environment and its one workflow.
      part(1, 0.75, { stages: [stage("prepare", 0.25), stage("factory", 0.5)], tools: [], other: 0 }),
      part(1, 2.5, {
        stages: [stage("plan", 0.5, { model: "large" }), stage("implement", 1.5, { runs: 2, again: 0.5 })],
        tools: [paid("a/make", 1, 0.25), paid("a/edit", 2, 0.25, { unknown: 1, why: "no price" })],
        other: 0,
      }),
      part(2, 1.25, {
        stages: [stage("plan", 0.25, { model: "large" }), stage("implement", 0.5, { model: null })],
        tools: [paid("a/edit", 1, 0.25)],
        other: 0.25,
      }),
      // One that has not been started has cost nothing.
      part(2, 0, null),
    ],
  }

  it("comes to the same sum by stage, by round and by model", () => {
    const account = accountOf(detail)
    assert.equal(account.total, 4.5)
    for (const lines of [account.stages, account.rounds, account.models])
      assert.equal(
        lines.reduce((sum, line) => sum + line.cost, 0),
        4.5,
      )
  })

  it("lists the stages in the order they were first gone through, then what the tools paid and what nothing accounts for", () => {
    assert.deepEqual(
      accountOf(detail).stages.map(line => [line.key, line.cost, line.again]),
      [
        ["stage:prepare", 0.25, 0],
        ["stage:factory", 0.5, 0],
        ["stage:plan", 0.75, 0],
        ["stage:implement", 2, 0.5],
        ["tools", 0.75, 0],
        ["other", 0.25, 0],
      ],
    )
    // A stage keeps the name the record has for it; the two the page has the word for carry none.
    assert.deepEqual(
      accountOf(detail).stages.map(line => line.label),
      [{ ja: "prepare", en: "prepare" }, { ja: "factory", en: "factory" }, { ja: "plan", en: "plan" }, { ja: "implement", en: "implement" }, null, null],
    )
  })

  it("lists the rounds in their order, and the models with the dearest first, a tool beside them", () => {
    const account = accountOf(detail)
    assert.deepEqual(
      account.rounds.map(line => [line.key, line.cost, line.again]),
      [
        ["round:1", 3.25, 0.5],
        ["round:2", 1.25, 0],
      ],
    )
    assert.deepEqual(
      account.models.map(line => [line.key, line.label, line.cost]),
      [
        ["model:small", "small", 2.25],
        ["model:large", "large", 0.75],
        ["tool:pictures", "Pictures", 0.75],
        ["model:", null, 0.5],
        ["other", null, 0.25],
      ],
    )
  })

  it("puts the payments of one tool for one thing in one line, and adds up what was run again and the tokens", () => {
    const account = accountOf(detail)
    assert.deepEqual(account.tools, [
      { tool: "pictures", title: "Pictures", asked: "a/make", count: 1, cost: 0.25, unknown: 0 },
      { tool: "pictures", title: "Pictures", asked: "a/edit", count: 3, cost: 0.5, unknown: 1, why: "no price" },
    ])
    assert.equal(account.again, 0.5)
    assert.deepEqual(account.tokens, { input: 60, cacheRead: 600, cacheWrite: 0, output: 30 })
    assert.deepEqual(tokensOf(detail.parts[1].spent!), { input: 20, cacheRead: 200, cacheWrite: 0, output: 10 })
  })

  it("is nothing for a goal that has cost nothing", () => {
    const account = accountOf({ parts: [part(1, 0, null)] })
    assert.deepEqual([account.total, account.stages, account.rounds, account.models, account.tools, account.again], [0, [], [], [], [], 0])
  })
})
