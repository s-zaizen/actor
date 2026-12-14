import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { parseDiff } from "../src/features/task/changes/diff.ts"

const diff = `diff --git a/src/total.ts b/src/total.ts
index 1111111..2222222 100644
--- a/src/total.ts
+++ b/src/total.ts
@@ -1,3 +1,3 @@
 export function total(items) {
-  return items.length
+  return items.reduce((sum, item) => sum + item.price, 0)
 }
\\ No newline at end of file
diff --git a/logo.png b/logo.png
index 3333333..4444444 100644
Binary files a/logo.png and b/logo.png differ
diff --git "a/docs/\\346\\227\\245\\346\\234\\254\\350\\252\\236.md" "b/docs/\\346\\227\\245\\346\\234\\254\\350\\252\\236.md"
new file mode 100644
--- /dev/null
+++ "b/docs/\\346\\227\\245\\346\\234\\254\\350\\252\\236.md"
@@ -0,0 +1 @@
+# Title`

describe("parseDiff", () => {
  const files = parseDiff(diff)

  it("finds every file, with what was added and removed in it", () => {
    assert.deepEqual(
      files.map(file => [file.path, file.added, file.removed, Boolean(file.binary)]),
      [
        ["src/total.ts", 1, 1, false],
        ["logo.png", 0, 0, true],
        ["docs/日本語.md", 1, 0, false],
      ],
    )
  })

  it("keeps the lines of each hunk as they go, without git's own remarks", () => {
    assert.deepEqual(files[0].lines, [
      { kind: "hunk", text: "@@ -1,3 +1,3 @@" },
      { kind: "context", text: "export function total(items) {" },
      { kind: "removed", text: "  return items.length" },
      { kind: "added", text: "  return items.reduce((sum, item) => sum + item.price, 0)" },
      { kind: "context", text: "}" },
    ])
  })

  it("reads nothing before the first file", () => {
    assert.deepEqual(parseDiff("warning: something\n"), [])
  })

  it("names a renamed file by its new path and a deleted one by the path it had, and gives a change of mode no lines", () => {
    const [renamed, deleted, mode] = parseDiff(
      [
        "diff --git a/src/old.ts b/src/new.ts",
        "similarity index 100%",
        "rename from src/old.ts",
        "rename to src/new.ts",
        "diff --git a/gone.ts b/gone.ts",
        "deleted file mode 100644",
        "--- a/gone.ts",
        "+++ /dev/null",
        "@@ -1,2 +0,0 @@",
        "-one",
        "-two",
        "diff --git a/run.sh b/run.sh",
        "old mode 100644",
        "new mode 100755",
      ].join("\n"),
    )
    assert.deepEqual(renamed, { path: "src/new.ts", added: 0, removed: 0, lines: [] })
    assert.deepEqual([deleted.path, deleted.added, deleted.removed], ["gone.ts", 0, 2])
    assert.deepEqual(mode, { path: "run.sh", added: 0, removed: 0, lines: [] })
  })

  it("reads back the escapes Git writes in a quoted path", () => {
    assert.equal(parseDiff('diff --git "a/say \\"hi\\".txt" "b/say \\"hi\\".txt"')[0].path, 'say "hi".txt')
    assert.equal(parseDiff('diff --git "a/one\\ttwo.txt" "b/one\\ttwo.txt"')[0].path, "one\ttwo.txt")
  })

  it("keeps every hunk of a file under its own header, and counts the lines of all of them", () => {
    const [file] = parseDiff(
      ["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1 +1 @@", "-one", "+uno", "@@ -10 +10 @@", "-ten", "+diez"].join("\n"),
    )
    assert.deepEqual(
      file.lines.map(line => line.kind),
      ["hunk", "removed", "added", "hunk", "removed", "added"],
    )
    assert.deepEqual([file.added, file.removed], [2, 2])
  })

  it("reads a diff that ends in a newline, as Git writes it, without an empty line at its end", () => {
    const [file] = parseDiff(["diff --git a/a.ts b/a.ts", "--- a/a.ts", "+++ b/a.ts", "@@ -1 +1 @@", "-x", "+y", ""].join("\n"))
    assert.deepEqual(file.lines.at(-1), { kind: "added", text: "y" })
  })
})
