import type { Stage } from "@/lib/types"

/** A repository's line as the definition has it: a stage of the factory by its ID, or a stage of the repository's own. */
export type Line = (string | Stage)[]

/** The stages a repository's tasks go through, each with whether it is the repository's own: the factory's where it has no line. */
export function lineOf(line: Line | null, stages: Stage[]): { stage: Stage; own: boolean }[] {
  if (!line?.length) return stages.map(stage => ({ stage, own: false }))
  return line.flatMap((entry): { stage: Stage; own: boolean }[] =>
    typeof entry === "string" ? stages.filter(stage => stage.id === entry).map(stage => ({ stage, own: false })) : [{ stage: entry, own: true }],
  )
}

/** The line with one stage as the repository's own: in the place of the factory's of that ID, or of the one it had. */
export function withOwn(line: Line | null, stages: Stage[], own: Stage): Line {
  const now = line?.length ? line : stages.map(stage => stage.id)
  return now.map(entry => ((typeof entry === "string" ? entry : entry.id) === own.id ? own : entry))
}

/** The line with one stage the factory's again; no line at all (null) once it names the factory's stages one for one. */
export function withShared(line: Line | null, stages: Stage[], id: string): Line | null {
  if (!line?.length) return null
  const next = line.map(entry => (typeof entry !== "string" && entry.id === id ? id : entry))
  return next.length === stages.length && next.every((entry, at) => entry === stages[at].id) ? null : next
}

const idOf = (entry: string | Stage) => (typeof entry === "string" ? entry : entry.id)

/**
 * A repository's line after the factory's workflows changed from `before` to `after`. A line that named the
 * factory's workflows one for one, some of them as the repository's own, goes with the change: a workflow that
 * was added is in it, one that was taken out is gone from it, and the order is the factory's. Any other line (one
 * written by hand, with a choice or an order of its own) only loses the names the factory no longer has. A
 * workflow of the repository's own stays in either: nothing that was typed is thrown away. No line at all (null)
 * once it names the factory's workflows one for one again.
 */
export function followed(line: Line | null, before: Stage[], after: Stage[]): Line | null {
  if (!line?.length) return null
  const had = new Set(before.map(stage => stage.id))
  const has = new Set(after.map(stage => stage.id))
  // What the factory has no workflow for is the repository's alone, and stands apart from the comparison.
  const shared = line.filter(entry => typeof entry === "string" || had.has(entry.id))
  const mirrors = shared.length === before.length && shared.every((entry, at) => idOf(entry) === before[at].id)
  let next: Line
  if (!mirrors) next = line.filter(entry => typeof entry !== "string" || has.has(entry))
  else {
    next = after.map(stage => line.find(entry => typeof entry !== "string" && entry.id === stage.id) ?? stage.id)
    // The repository's alone, and its own of a workflow the factory took out: each after what stood before it.
    line.forEach((entry, at) => {
      if (typeof entry === "string" || has.has(entry.id)) return
      const earlier = line.slice(0, at).findLast(other => next.some(kept => idOf(kept) === idOf(other)))
      next.splice(earlier ? next.findIndex(kept => idOf(kept) === idOf(earlier)) + 1 : 0, 0, entry)
    })
  }
  if (!next.length) return null
  return next.length === after.length && next.every((entry, at) => entry === after[at].id) ? null : next
}

/**
 * The repositories as a save sends them: a line that is as it was read is left out, and the server keeps the one
 * the definition has by then. That one may have changed since the page read it (Self Improvement rewrites a
 * repository's own instructions by itself), and a save of something else must not put the old one back.
 */
export function withChangedLines<Repository extends { name: string; github: string; line: Line | null }>(
  draft: Repository[],
  read: Repository[],
): (Omit<Repository, "line"> & { line?: Line | null })[] {
  return draft.map(repository => {
    const was = read.find(other => other.name === repository.name && other.github === repository.github)
    if (!was || JSON.stringify(was.line) !== JSON.stringify(repository.line)) return repository
    const { line: _line, ...rest } = repository
    return rest
  })
}
