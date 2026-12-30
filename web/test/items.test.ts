import assert from "node:assert/strict"
import { describe, it } from "node:test"

import {
  callsOf,
  fileViewOf,
  isFilled,
  reportOf,
  shortPath,
  stageRuns,
  toItems,
  toolTitle,
  unmarked,
  wholeOf,
  workedTime,
} from "../src/features/task/record/items.ts"
import type { Item } from "../src/features/task/record/items.ts"
import type { TaskEvent } from "../src/lib/types.ts"

let seq = 0
const event = (data: Record<string, unknown>, stage: string | null = "plan", at = "2026-01-01T00:00:00.000Z"): TaskEvent => ({ seq: ++seq, at, stage, data })
const said = (text: string, parent?: string) => event({ type: "assistant", parent_tool_use_id: parent ?? null, message: { content: [{ type: "text", text }] } })
const call = (id: string, name: string, input: Record<string, unknown>, parent?: string) =>
  event({ type: "assistant", parent_tool_use_id: parent ?? null, message: { content: [{ type: "tool_use", id, name, input }] } })
const answer = (id: string, content: string, error = false) =>
  event({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content, is_error: error }] } })

/** The items as kinds and their main text, to compare the shape of a record. */
const shape = (items: Item[]): unknown[] =>
  items.map(item =>
    item.kind === "tool"
      ? ["tool", item.name, item.done, item.output ?? null, shape(item.children)]
      : item.kind === "step"
        ? ["step", item.title, item.notes.map(note => note.text), shape(item.items), item.done]
        : item.kind === "text" || item.kind === "thinking"
          ? [item.kind, item.text]
          : [item.kind],
  )

describe("toItems", () => {
  it("draws actor's notes, what Claude Code said and did, and how the call ended", () => {
    const items = toItems([
      event({ type: "actor", level: "stage", text: "Plan" }),
      said("Looking at the code."),
      event({ type: "assistant", message: { content: [{ type: "thinking", thinking: "Hmm." }] } }),
      call("c1", "Read", { file_path: "/workspaces/app/src/a.ts" }),
      answer("c1", "1\tconst a = 1"),
      call("c2", "StructuredOutput", {}),
      event({ type: "actor", level: "report", text: "Plan", sections: [] }),
      event({ type: "actor", level: "feedback", text: "Also the docs", queued: true }),
      event({ type: "result", is_error: false, total_cost_usd: 0.5, duration_ms: 61_000, num_turns: 4 }),
    ])
    assert.deepEqual(shape(items), [
      ["stage"],
      ["text", "Looking at the code."],
      ["thinking", "Hmm."],
      ["tool", "Read", true, "1\tconst a = 1", []],
      ["report"],
      ["feedback"],
      ["result"],
    ])
    assert.deepEqual(items.at(-1), { kind: "result", key: String(seq), error: false, cost: 0.5, seconds: 61, turns: 4 })
  })

  it("draws a question as the operator's words, waiting until its answer comes, and the answer as what the task says", () => {
    const asked = event({ type: "actor", level: "question", text: "How much faster?" }, null)
    const waiting = toItems([asked])
    assert.deepEqual(waiting, [{ kind: "feedback", key: String(asked.seq), text: "How much faster?", queued: false, waiting: true }])
    const items = toItems([
      asked,
      event({ type: "actor", level: "answer", text: "About **twice**." }, null),
      event({ type: "actor", level: "question", text: "And by hand?" }, null),
      event({ type: "actor", level: "answer", error: true, text: { ja: "混んでいます", en: "Overloaded" } }, null),
    ])
    assert.deepEqual(shape(items), [["feedback"], ["text", "About **twice**."], ["feedback"], ["note"]])
    assert.deepEqual(
      items.map(item => (item.kind === "feedback" ? item.waiting : item.kind === "note" ? item.error : null)),
      [false, null, false, true],
    )
  })

  it("names the files that came with the operator's words, and draws words alone as before", () => {
    const items = toItems([
      event({ type: "actor", level: "feedback", text: "Like this.", attachments: [{ path: "shot.png", size: 3 }] }, null),
      event({ type: "actor", level: "feedback", text: "Louder." }, null),
    ])
    assert.deepEqual(
      items.map(item => (item.kind === "feedback" ? [item.text, item.attachments ?? null] : null)),
      [
        ["Like this.", ["shot.png"]],
        ["Louder.", null],
      ],
    )
  })

  it("counts the time at work, and not the waits for the operator, for a node or after a failure", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString()
    const events = [
      // Waiting for a node, then two minutes of preparation and a stage of three.
      event({ type: "actor", level: "info", text: "Waiting for a node" }, null, at(0)),
      event({ type: "actor", level: "info", text: "Starting the environment" }, "prepare", at(5)),
      event({ type: "actor", level: "report", text: "Environment", sections: [] }, "prepare", at(7)),
      event({ type: "actor", level: "stage", text: "Plan" }, "plan", at(7)),
      event({ type: "result", total_cost_usd: 0.1 }, "plan", at(10)),
      event({ type: "actor", level: "info", text: "Plan is waiting for review" }, "plan", at(10)),
      // An hour in review, then the line goes on and fails after a minute.
      event({ type: "actor", level: "info", text: "Reviewed. Going on", after: "plan" }, "plan", at(70)),
      event({ type: "actor", level: "info", text: "Starting the environment" }, "prepare", at(70)),
      event({ type: "actor", level: "stage", text: "Implement" }, "implement", at(71)),
      event({ type: "actor", level: "error", text: "Stopped." }, "implement", at(72)),
      // Run again a day later: a minute more.
      event({ type: "actor", level: "info", text: "Starting the environment" }, "prepare", at(1500)),
      event({ type: "actor", level: "stage", text: "Implement" }, "implement", at(1500)),
      event({ type: "result", total_cost_usd: 0.1 }, "implement", at(1501)),
      event({ type: "actor", level: "info", text: "Waiting for review" }, null, at(1501)),
    ]
    assert.equal(workedTime(events) / 60_000, 2 + 3 + 2 + 1)
    // At work still: the run it is in counts up to now.
    assert.equal(workedTime(events.slice(0, 4), new Date(at(9)).getTime()) / 60_000, 4)
  })

  it("counts a stage actor runs itself up to its report: it has no call whose result would end it", () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString()
    const events = [
      event({ type: "actor", level: "stage", text: "Implement" }, "implement", at(0)),
      event({ type: "result", total_cost_usd: 0.1 }, "implement", at(3)),
      event({ type: "actor", level: "stage", text: "Check" }, "check", at(3)),
      event({ type: "actor", level: "info", text: "Check: npm test" }, "check", at(4)),
      event({ type: "actor", level: "report", text: "Check", sections: [] }, "check", at(5)),
      event({ type: "actor", level: "info", text: "Waiting for review" }, null, at(5)),
      // Approved an hour later: the wait is no work.
      event({ type: "actor", level: "info", text: "Pushing" }, "publish", at(65)),
      event({ type: "actor", level: "report", text: "PR", sections: [] }, "publish", at(66)),
    ]
    assert.equal(workedTime(events) / 60_000, 3 + 2 + 1)
  })

  it("puts what a subagent did under the call that started it, and ends its open calls with it", () => {
    const items = toItems([
      call("task", "Task", { description: "Search" }),
      said("Searching.", "task"),
      call("inner", "Grep", { pattern: "x" }, "task"),
      answer("task", "Found it"),
    ])
    assert.deepEqual(shape(items), [
      [
        "tool",
        "Task",
        true,
        "Found it",
        [
          ["text", "Searching."],
          ["tool", "Grep", true, null, []],
        ],
      ],
    ])
  })

  it("groups the record in steps where the stage has kinds of lines", () => {
    const log = [
      { key: "step", title: "Step" },
      { key: "found", title: "Found" },
    ]
    const items = toItems(
      [
        said("Starting.\n[step] Read the code\nfree words"),
        call("c1", "Read", { file_path: "a.ts" }),
        said("- **[found]** It is small.\n[step] Write the plan"),
        event({ type: "actor", level: "info", text: "Done" }),
      ],
      { log },
    )
    assert.deepEqual(shape(items), [
      ["text", "Starting."],
      [
        "step",
        "Read the code",
        ["It is small."],
        [
          ["text", "free words"],
          ["tool", "Read", false, null, []],
        ],
        true,
      ],
      ["step", "Write the plan", [], [], true],
      ["note"],
    ])
  })

  it("leaves a note of another kind, or one before any step, where it was said", () => {
    const items = toItems([said("[found] Too early\n[other] Not a kind")], {
      log: [
        { key: "step", title: "Step" },
        { key: "found", title: "Found" },
      ],
    })
    assert.deepEqual(shape(items), [["text", "[found] Too early\n[other] Not a kind"]])
  })

  it("marks a call that failed, keeps the event its result came in, and adds up what the record left out of the call and of its result", () => {
    const use = event({ type: "assistant", message: { content: [{ type: "tool_use", id: "f1", name: "Bash", input: { command: "npm test" }, omitted: 120 }] } })
    const result = event({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "f1", content: "1 failing", is_error: true, omitted: 3000 }] },
    })
    const [tool] = toItems([use, result])
    assert.ok(tool.kind === "tool")
    const { done, error, output, seq, resultSeq, omitted } = tool
    assert.deepEqual(
      { done, error, output, seq, resultSeq, omitted },
      { done: true, error: true, output: "1 failing", seq: use.seq, resultSeq: result.seq, omitted: 3120 },
    )
  })

  it("leaves out what Claude Code said with nothing in it, and a result of a call it never saw", () => {
    const items = toItems([said(" \n"), event({ type: "assistant", message: { content: [{ type: "thinking", thinking: "" }] } }), answer("unseen", "stray")])
    assert.deepEqual(items, [])
  })
})

describe("the labels of a tool call", () => {
  it("names a call by what it touched", () => {
    assert.equal(toolTitle("Bash", { command: "npm test\nnpm run lint" }), "Bash npm test")
    assert.equal(toolTitle("Edit", { file_path: "/workspaces/app/src/a.ts" }), "Edit src/a.ts")
    assert.equal(toolTitle("Grep", { pattern: "TODO" }), "Grep TODO")
    assert.equal(toolTitle("Other", {}), "Other")
    assert.equal(shortPath("/workspace/app/b.ts"), "b.ts")
    assert.equal(shortPath("/etc/hosts"), "/etc/hosts")
  })

  it("shows a file tool's call as the file", () => {
    const language = (path: string) => (path.endsWith(".ts") ? "typescript" : null)
    assert.deepEqual(fileViewOf("Read", { file_path: "a.ts" }, "    12\tconst a = 1\n    13→const b = 2", language), {
      path: "a.ts",
      code: "const a = 1\nconst b = 2",
      language: "typescript",
      startLine: 12,
    })
    assert.equal(fileViewOf("Read", { file_path: "a.ts" }, "not numbered", language), undefined)
    assert.deepEqual(fileViewOf("Edit", { file_path: "a.md", old_string: "old\n", new_string: "new" }, undefined, language), {
      path: "a.md",
      code: "-old\n+new",
      language: "diff",
    })
    assert.deepEqual(fileViewOf("Write", { file_path: "a.md", content: "# A" }, undefined, language), { path: "a.md", code: "# A", language: "text" })
  })

  it("shows a text Edit put where there was none as added lines, and nothing for a call without a file or a Read not answered yet", () => {
    const language = () => null
    assert.deepEqual(fileViewOf("Edit", { file_path: "a.md", old_string: "", new_string: "one\ntwo\n" }, undefined, language), {
      path: "a.md",
      code: "+one\n+two",
      language: "diff",
    })
    assert.equal(fileViewOf("Read", { path: "src" }, "     1\tx", language), undefined)
    assert.equal(fileViewOf("Read", { file_path: "a.md" }, undefined, language), undefined)
  })
})

describe("stageRuns", () => {
  it("times each stage and gives it its share of the session's cost; a stage that ran again counts as its last run", () => {
    const runs = stageRuns([
      event({ type: "actor", level: "info", text: "Cloning" }, "prepare", "2026-01-01T00:00:00.000Z"),
      event({ type: "actor", level: "stage", text: "Plan" }, "plan", "2026-01-01T00:01:00.000Z"),
      event({ type: "result", session_id: "s", total_cost_usd: 1 }, "plan", "2026-01-01T00:02:00.000Z"),
      event({ type: "actor", level: "stage", text: "Implement" }, "implement", "2026-01-01T00:03:00.000Z"),
      event({ type: "result", session_id: "s", total_cost_usd: 3, is_error: true }, "implement", "2026-01-01T00:05:00.000Z"),
    ])
    assert.deepEqual([...runs.keys()], ["prepare", "plan", "implement"])
    assert.deepEqual(runs.get("plan"), {
      id: "plan",
      startedAt: Date.parse("2026-01-01T00:01:00.000Z"),
      endedAt: Date.parse("2026-01-01T00:02:00.000Z"),
      cost: 1,
      failed: false,
      times: 1,
      broke: 0,
      broken: false,
    })
    assert.equal(runs.get("implement")?.cost, 2)
    assert.equal(runs.get("implement")?.failed, true)
  })

  it("counts a stage that ran again, as after a send-back, by its last run", () => {
    const runs = stageRuns([
      event({ type: "actor", level: "stage", text: "Plan" }, "plan", "2026-01-01T00:00:00.000Z"),
      event({ type: "result", session_id: "again", total_cost_usd: 1 }, "plan", "2026-01-01T00:01:00.000Z"),
      event({ type: "actor", level: "stage", text: "Plan" }, "plan", "2026-01-01T00:10:00.000Z"),
      event({ type: "result", session_id: "again", total_cost_usd: 1.5 }, "plan", "2026-01-01T00:12:00.000Z"),
    ])
    assert.deepEqual(runs.get("plan"), {
      id: "plan",
      startedAt: Date.parse("2026-01-01T00:10:00.000Z"),
      endedAt: Date.parse("2026-01-01T00:12:00.000Z"),
      cost: 0.5,
      failed: false,
      times: 2,
      broke: 0,
      broken: false,
    })
  })

  it("ends the run of a stage actor runs itself at its report, and counts the reports that held a failed check", () => {
    const report = (result: string, at: string) =>
      event(
        {
          type: "actor",
          level: "report",
          text: "Check",
          sections: [{ title: "Checks", type: "checks", value: [{ command: "npm test", result, detail: "" }] }],
        },
        "check",
        at,
      )
    const runs = stageRuns([
      event({ type: "actor", level: "stage", text: "Implement" }, "implement", "2026-01-01T00:00:00.000Z"),
      event({ type: "result", session_id: "s", total_cost_usd: 1 }, "implement", "2026-01-01T00:05:00.000Z"),
      event({ type: "actor", level: "stage", text: "Check" }, "check", "2026-01-01T00:05:00.000Z"),
      report("failed", "2026-01-01T00:07:00.000Z"),
      event({ type: "actor", level: "stage", text: "Implement" }, "implement", "2026-01-01T00:07:00.000Z"),
    ])
    assert.deepEqual(runs.get("check"), {
      id: "check",
      startedAt: Date.parse("2026-01-01T00:05:00.000Z"),
      endedAt: Date.parse("2026-01-01T00:07:00.000Z"),
      cost: 0,
      failed: false,
      times: 1,
      broke: 1,
      broken: true,
    })
    assert.equal(runs.get("implement")?.times, 2)
    // It ran again and passed: what it sent the work back for stays counted, and its last report holds no failure.
    const mended = stageRuns([
      event({ type: "actor", level: "stage", text: "Check" }, "check", "2026-01-01T00:05:00.000Z"),
      report("failed", "2026-01-01T00:07:00.000Z"),
      event({ type: "actor", level: "stage", text: "Check" }, "check", "2026-01-01T00:20:00.000Z"),
      report("passed", "2026-01-01T00:22:00.000Z"),
    ])
    assert.deepEqual([mended.get("check")?.times, mended.get("check")?.broke, mended.get("check")?.broken], [2, 1, false])
    // One that fails without the change too is no failure of the work.
    const known = stageRuns([event({ type: "actor", level: "stage", text: "Check" }, "check"), report("known", "2026-01-01T00:07:00.000Z")])
    assert.equal(known.get("check")?.broken, false)
  })

  it("ends a run as failed at actor's error note, and leaves a run still at work without an end", () => {
    const failed = stageRuns([
      event({ type: "actor", level: "info", text: "Cloning" }, "prepare", "2026-01-01T00:00:00.000Z"),
      event({ type: "actor", level: "error", text: "The environment did not start" }, "prepare", "2026-01-01T00:03:00.000Z"),
    ])
    assert.deepEqual(failed.get("prepare"), {
      id: "prepare",
      startedAt: Date.parse("2026-01-01T00:00:00.000Z"),
      endedAt: Date.parse("2026-01-01T00:03:00.000Z"),
      cost: 0,
      failed: true,
      times: 1,
      broke: 0,
      broken: false,
    })
    const running = stageRuns([event({ type: "actor", level: "stage", text: "Plan" }, "plan"), said("Reading the code.")])
    assert.equal(running.get("plan")?.endedAt, undefined)
  })

  it("counts in whole a cost lower than its session reported before: the session's count started again", () => {
    const runs = stageRuns([
      event({ type: "actor", level: "stage", text: "Plan" }, "plan"),
      event({ type: "result", session_id: "restarted", total_cost_usd: 2 }, "plan"),
      event({ type: "actor", level: "stage", text: "Implement" }, "implement"),
      event({ type: "result", session_id: "restarted", total_cost_usd: 0.5 }, "implement"),
    ])
    assert.deepEqual([runs.get("plan")?.cost, runs.get("implement")?.cost], [2, 0.5])
  })
})

describe("isFilled", () => {
  it("counts a text as filled when it says something in a language, and a section of any other kind when it has an entry", () => {
    assert.equal(isFilled({ title: "Approach", type: "text", value: " \n" }), false)
    assert.equal(isFilled({ title: "Approach", type: "text", value: { ja: "", en: "Split the parser." } }), true)
    assert.equal(isFilled({ title: "Changes", type: "files", value: [] }), false)
    assert.equal(isFilled({ title: "Checks", type: "checks", value: [{ command: "npm test", result: "passed", detail: "" }] }), true)
  })
})

describe("reportOf", () => {
  it("reads a step's closing report from actor's note, and nothing from a note without sections or any other event", () => {
    const sections = [{ title: { ja: "方針", en: "Approach" }, type: "text", value: "Split the parser." }]
    assert.deepEqual(reportOf(event({ type: "actor", level: "report", text: { ja: "計画", en: "Plan" }, sections })), {
      title: { ja: "計画", en: "Plan" },
      sections,
    })
    assert.equal(reportOf(event({ type: "actor", level: "report", text: "Plan" })), undefined)
    assert.equal(reportOf(event({ type: "actor", level: "info", text: "Cloning", sections: [] })), undefined)
    assert.equal(reportOf(said("Done.")), undefined)
  })
})

describe("wholeOf", () => {
  it("finds a tool call's whole input and output among the events fetched one by one", () => {
    const events = [call("w1", "Bash", { command: "npm test" }), answer("w1", "12 passing")]
    assert.deepEqual(wholeOf("w1", events), { input: { command: "npm test" }, output: "12 passing" })
    assert.deepEqual(wholeOf("w1", events.slice(0, 1)), { input: { command: "npm test" }, output: undefined })
    assert.deepEqual(wholeOf("other", events), { input: undefined, output: undefined })
  })

  it("writes an output in parts as their texts one under the other, and a picture as its kind", () => {
    const result = event({
      type: "user",
      message: { content: [{ type: "tool_result", tool_use_id: "w2", content: [{ type: "text", text: "Saved." }, { type: "image" }] }] },
    })
    assert.equal(wholeOf("w2", [result]).output, "Saved.\n[image]")
  })
})

describe("callsOf", () => {
  it("counts the tool calls among the items, not those of the subagents they started", () => {
    const items = toItems([
      call("k1", "Task", { description: "Search" }),
      call("k2", "Grep", { pattern: "x" }, "k1"),
      said("Found it."),
      call("k3", "Read", { file_path: "a.ts" }),
    ])
    assert.equal(callsOf(items), 2)
  })
})

describe("unmarked", () => {
  it("takes the mark for the operator's attention off every section of every report, and leaves the rest of the record as it was", () => {
    const open = { title: "Open decisions", type: "list", value: ["Which colour"], attention: true }
    const plain = { title: "Summary", type: "text", value: "Done." }
    const marked = event({ type: "actor", level: "report", text: "Triage", sections: [plain, open] }, "triage")
    const other = event({ type: "actor", level: "report", text: "Plan", sections: [plain] })
    const note = event({ type: "actor", level: "info", text: "Waiting for review" }, null)
    const [first, second, third] = unmarked([marked, other, note])
    assert.deepEqual(reportOf(first)?.sections, [plain, { title: "Open decisions", type: "list", value: ["Which colour"] }])
    assert.deepEqual([first.seq, first.stage, (first.data as { text: string }).text], [marked.seq, "triage", "Triage"])
    // What had no mark is the very same event.
    assert.deepEqual([second === other, third === note], [true, true])
  })
})
