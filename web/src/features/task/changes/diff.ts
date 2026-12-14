export interface DiffFile {
  path: string
  added: number
  removed: number
  /** Git shows no lines for it. */
  binary?: boolean
  lines: { kind: "added" | "removed" | "context" | "hunk"; text: string }[]
}

/**
 * The path a `diff --git` line names. Git quotes a path with anything but plain ASCII in it and
 * writes those bytes as octal escapes; this reads them back as the UTF-8 they are.
 */
function pathOf(header: string): string {
  const quoted = header.match(/ "b\/((?:[^"\\]|\\.)*)"$/)
  if (!quoted) return header.split(" b/").pop() ?? header
  const bytes: number[] = []
  const text = quoted[1]
  const escapes: Record<string, string> = { n: "\n", t: "\t", r: "\r" }
  for (let index = 0; index < text.length; index++) {
    if (text[index] !== "\\") {
      bytes.push(...new TextEncoder().encode(text[index]))
      continue
    }
    const octal = text.slice(index + 1, index + 4)
    if (/^[0-7]{3}$/.test(octal)) {
      bytes.push(parseInt(octal, 8))
      index += 3
    } else {
      bytes.push(...new TextEncoder().encode(escapes[text[index + 1]] ?? text[index + 1]))
      index += 1
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}

/** The files of a diff as Git writes it, each with its lines and how many were added and removed. */
export function parseDiff(diff: string): DiffFile[] {
  const files: DiffFile[] = []
  let file: DiffFile | undefined
  let inHunk = false
  // Git ends a diff with a newline; what follows it is the end of the diff, not one more line of the last file.
  for (const line of diff.replace(/\n$/, "").split("\n")) {
    if (line.startsWith("diff --git ")) {
      file = { path: pathOf(line), added: 0, removed: 0, lines: [] }
      files.push(file)
      inHunk = false
    } else if (!file) {
      continue
    } else if (line.startsWith("@@")) {
      inHunk = true
      file.lines.push({ kind: "hunk", text: line })
    } else if (!inHunk) {
      if (line.startsWith("Binary files")) file.binary = true
    } else if (line.startsWith("+")) {
      file.added++
      file.lines.push({ kind: "added", text: line.slice(1) })
    } else if (line.startsWith("-")) {
      file.removed++
      file.lines.push({ kind: "removed", text: line.slice(1) })
    } else if (!line.startsWith("\\")) {
      file.lines.push({ kind: "context", text: line.slice(1) })
    }
  }
  return files
}
