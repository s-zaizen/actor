/** Putting the entries of a list in another order. */

/** A list with the entry at `from` moved to `to`, the others keeping their order. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const next = [...list]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

/**
 * Where an entry dragged to `y` goes: before the first of the entries that can move whose middle is below `y`, or after
 * the last of them. `middles` are those entries' middles in order, the first of them at `first` in the list; the answer
 * is the place the entry ends at, `from` where it stays.
 */
export function dropAt(middles: number[], y: number, from: number, first: number): number {
  const below = middles.findIndex(middle => middle > y)
  const before = first + (below < 0 ? middles.length : below)
  return before > from ? before - 1 : before
}

/** A line of stages as it can be saved: the stage before judges a `skip`, so the one that comes first loses its own. */
export function lined<T extends { skip?: string }>(stages: T[]): T[] {
  return stages[0]?.skip ? [{ ...stages[0], skip: undefined }, ...stages.slice(1)] : stages
}
