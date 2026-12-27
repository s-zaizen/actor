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
