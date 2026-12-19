import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { blocksOf, countOf, headOf, outlineOf, sectionOpens, wantsEye } from "../src/features/task/record/blocks.ts"
import type { Block } from "../src/features/task/record/blocks.ts"
import { toItems } from "../src/features/task/record/items.ts"
import type { ReportSection } from "../src/features/task/record/items.ts"
import type { TaskEvent } from "../src/lib/types.ts"

let seq = 0
const event = (data: Record<string, unknown>, stage: string | null = "plan"): TaskEvent => ({ seq: ++seq, at: "2026-01-01T00:00:00.000Z", stage, data })
const note = (level: string, text = "") => event({ type: "actor", level, text })
const said = (text: string) => event({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text }] } })
const call = (id: string) => event({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id, name: "Bash", input: {} }] } })
const result = () => event({ type: "result", total_cost_usd: 0.1, duration_ms: 2000, num_turns: 3 })
const report = (sections: ReportSection[] = []) => event({ type: "actor", level: "report", text: "Plan", sections })

const LOG = [
  { key: "step", title: "Step" },
  { key: "found", title: "Found" },
]

/** The blocks as their kinds, and for a run's work what was counted in it. */
const shape = (blocks: Block[]): unknown[] =>
  blocks.map(block =>
    block.kind === "work"
      ? ["work", block.run, block.items.map(item => item.kind), block.steps, block.calls, block.reported]
      : block.kind === "item"
        ? [block.item.kind]
        : ["report"],
  )

describe("blocksOf", () => {
  it("puts the work a stage's line started behind one block, without that line, and counts its steps and their calls", () => {
    const blocks = blocksOf(
      toItems([note("stage", "Plan"), said("[step] Read the code"), call("a"), call("b"), said("[step] Decide"), result(), report()], { log: LOG }),
    )
    assert.deepEqual(shape(blocks), [["work", 1, ["step", "step", "result"], 2, 2, true], ["report"]])
  })

  it("leaves a run that has no report yet open to be told from one that has, and numbers the runs of a stage sent back", () => {
    const blocks = blocksOf(
      toItems([note("stage", "Plan"), call("a"), result(), report(), note("feedback", "Again, please"), note("stage", "Plan"), call("b")], { log: LOG }),
    )
    assert.deepEqual(shape(blocks), [["work", 1, ["tool", "result"], 0, 1, true], ["report"], ["feedback"], ["work", 2, ["tool"], 0, 1, false]])
  })

  it("puts the notes a report followed behind a block, and leaves notes nothing frames the lines they are", () => {
    assert.deepEqual(shape(blocksOf(toItems([note("info", "Cloning"), note("info", "Starting"), report()]))), [
      ["work", 0, ["note", "note"], 0, 0, true],
      ["report"],
    ])
    assert.deepEqual(shape(blocksOf(toItems([note("info", "Committing"), note("info", "Pushing")]))), [["note"], ["note"]])
  })

  it("keeps a failure out of the work before it, where it is read without opening anything", () => {
    const blocks = blocksOf(toItems([note("info", "Cloning"), note("error", "A warning"), note("info", "Starting"), report()]))
    assert.deepEqual(shape(blocks), [["note"], ["note"], ["work", 0, ["note"], 0, 0, true], ["report"]])
    const failed = blocksOf(toItems([note("stage", "Plan"), call("a"), note("error", "The call failed")]))
    assert.deepEqual(shape(failed), [["work", 1, ["tool"], 0, 1, false], ["note"]])
  })

  it("keeps the answer to a question out of the work, whole, where the stage's record is drawn in steps", () => {
    const events = [note("stage", "Plan"), said("[step] Read"), result(), report(), note("question", "Why?"), note("answer", "[step] is how a step starts.")]
    const blocks = blocksOf(toItems(events, { log: LOG }))
    assert.deepEqual(shape(blocks), [["work", 1, ["step", "result"], 1, 0, true], ["report"], ["feedback"], ["text"]])
    const last = blocks.at(-1)
    assert.ok(last?.kind === "item" && last.item.kind === "text" && last.item.answer && last.item.text === "[step] is how a step starts.")
  })
})

const SECTIONS: ReportSection[] = [
  { title: "Existing work", type: "list", value: ["- **Commit** `abc` did [this](https://example.com)\nand more", "Another"] },
  { title: "Reproduction", type: "text", value: "" },
  { title: "Open questions", type: "list", value: ["Which base?"], attention: true },
  {
    title: "Checks",
    type: "checks",
    value: [
      { command: "npm test", result: "passed", detail: "" },
      { command: "npm run lint\n# second line", result: "failed", detail: "1 error" },
    ],
  },
]

describe("outlineOf", () => {
  it("lists the last run's work and the last report's sections in the order they stand in, with what marks each", () => {
    const blocks = blocksOf(toItems([note("stage", "Plan"), said("[step] Read"), result(), report(SECTIONS)], { log: LOG }))
    const [work, ...sections] = outlineOf(blocks)
    assert.deepEqual([work.title, work.count], [undefined, 1])
    assert.deepEqual(
      sections.map(entry => [entry.title, entry.count, entry.empty, entry.attention, entry.failed]),
      [
        ["Existing work", 2, false, false, false],
        ["Reproduction", undefined, true, false, false],
        ["Open questions", 1, false, true, false],
        ["Checks", 2, false, false, true],
      ],
    )
    assert.deepEqual(new Set(outlineOf(blocks).map(entry => entry.id)).size, 5)
  })

  it("is empty for a record without a report, or whose report has one section: there is nowhere to go", () => {
    assert.deepEqual(outlineOf(blocksOf(toItems([note("stage", "Plan"), call("a")]))), [])
    assert.deepEqual(outlineOf(blocksOf(toItems([note("stage", "Plan"), report([SECTIONS[0]])]))), [])
  })

  it("puts the work of a run that started after the last report after its sections", () => {
    const blocks = blocksOf(toItems([note("stage", "Plan"), report(SECTIONS), note("feedback", "Again"), note("stage", "Plan"), call("a")]))
    assert.deepEqual(
      outlineOf(blocks).map(entry => entry.title ?? "work"),
      ["Existing work", "Reproduction", "Open questions", "Checks", "work"],
    )
  })
})

describe("a section", () => {
  const say = (text: unknown) => String(text)

  it("shows of itself, closed, where it starts: one line without Markdown's marks, and a failed check before the others", () => {
    assert.deepEqual(
      SECTIONS.map(section => headOf(section, say)),
      ["Commit abc did this", "", "Which base?", "npm run lint"],
    )
    assert.equal(headOf({ title: "Files", type: "files", value: [{ path: "src/a.ts", change: "New" }] }, say), "src/a.ts")
    assert.equal(headOf({ title: "Table", type: "table", columns: ["a", "b"], value: [["1", "2"]] }, say), "1 — 2")
  })

  it("counts its entries where it is a list of them", () => {
    assert.deepEqual(SECTIONS.map(countOf), [2, undefined, 1, 2])
  })

  it("asks to be looked at when it is marked and filled, or holds a failed check, and then opens whatever was chosen for all", () => {
    assert.deepEqual(SECTIONS.map(wantsEye), [false, false, true, true])
    assert.equal(wantsEye({ title: "Open questions", type: "list", value: [], attention: true }), false)
    assert.deepEqual(
      SECTIONS.map(section => sectionOpens(section, true)),
      [false, false, true, true],
    )
    assert.ok(SECTIONS.every(section => sectionOpens(section, false)))
  })
})
