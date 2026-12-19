import { createContext, useContext, useMemo, useState } from "react"

/**
 * Which parts of a record are open: a run's work and each section of a report can be closed to one line. A part
 * follows the operator's own choice for it, else, where it is a section, what they last chose for all sections, else
 * what it opens as.
 */
export interface Folds {
  /** `alone` for a part that what was chosen for all does not reach: a run's work, which is not a section. */
  isOpen: (id: string, byDefault: boolean, alone?: boolean) => boolean
  setOpen: (id: string, open: boolean) => void
  /** Open or close every section at once. The choice is remembered for the records opened after this one. */
  setAll: (open: boolean) => void
  /** Whether the operator last closed all sections: they then open closed, but for those that ask to be looked at. */
  prefersClosed: boolean
}

const KEY = "actor.sections"

export const FoldsContext = createContext<Folds | null>(null)

/** The open parts of one record, for the record's view to hand to its parts and its contents bar. */
export function useFolds(): Folds {
  const [prefersClosed, setPrefersClosed] = useState(() => localStorage.getItem(KEY) === "closed")
  const [state, setState] = useState<{ chosen: Map<string, boolean>; all?: boolean }>({ chosen: new Map() })
  return useMemo(
    () => ({
      prefersClosed,
      isOpen: (id, byDefault, alone = false) => state.chosen.get(id) ?? (alone ? undefined : state.all) ?? byDefault,
      setOpen: (id, open) => setState(current => ({ ...current, chosen: new Map(current.chosen).set(id, open) })),
      setAll: open => {
        localStorage.setItem(KEY, open ? "open" : "closed")
        setPrefersClosed(!open)
        setState({ chosen: new Map(), all: open })
      },
    }),
    [prefersClosed, state],
  )
}

/** Whether one part is open, and how to open or close it. Outside a record's view, where no one keeps the parts, a part keeps its own state. */
export function useFold(id: string, opens: (prefersClosed: boolean) => boolean, alone = false): [boolean, (open: boolean) => void] {
  const shared = useContext(FoldsContext)
  const [own, setOwn] = useState<boolean>()
  if (shared) return [shared.isOpen(id, opens(shared.prefersClosed), alone), open => shared.setOpen(id, open)]
  return [own ?? opens(false), setOwn]
}
