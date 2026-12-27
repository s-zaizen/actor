import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react"

import { api } from "@/lib/api"
import type { FactoryConfig, Goal, Task } from "@/lib/types"
import { usePolling } from "@/hooks/use-polling"

interface Factory {
  config?: FactoryConfig
  tasks: Task[]
  /** The goals, newest first; a task says itself which one it is a part of. */
  goals: Goal[]
  /** False until the first list arrives, so a page can tell "empty" from "loading". */
  loaded: boolean
  /** The same of the goals, which are asked for apart from the tasks: until they are here, a goal that is not among them may still be there. */
  goalsLoaded: boolean
  error?: string
  refresh: () => void
  /** How many of self improvement's proposals wait for an answer. */
  proposals: number
  /** Count them again, after one was answered. */
  refreshProposals: () => void
  /** Read the configuration again, after a change on the settings page. */
  refreshConfig: () => void
}

const FactoryContext = createContext<Factory | undefined>(undefined)

export function FactoryProvider({ children }: { children: React.ReactNode }) {
  const [config, setConfig] = useState<FactoryConfig>()
  const [tasks, setTasks] = useState<Task[]>([])
  const [goals, setGoals] = useState<Goal[]>([])
  const [loaded, setLoaded] = useState(false)
  const [goalsLoaded, setGoalsLoaded] = useState(false)
  const [error, setError] = useState<string>()
  const [proposals, setProposals] = useState(0)

  const refresh = useCallback(() => {
    api.tasks().then(
      list => {
        setTasks(list.filter(task => task.status !== "discarded"))
        setLoaded(true)
        setError(undefined)
      },
      cause => setError((cause as Error).message),
    )
    // Without them the tasks are still all there, each standing alone: a failure to read them says nothing.
    api.goals().then(
      list => {
        setGoals(list)
        setGoalsLoaded(true)
      },
      () => {},
    )
  }, [])

  const refreshConfig = useCallback(() => {
    api.config().then(setConfig, cause => setError((cause as Error).message))
  }, [])

  // The count only: a failure to read it leaves the last one standing, and says nothing.
  const refreshProposals = useCallback(() => {
    api.waitingImprovements().then(
      ({ waiting }) => setProposals(waiting),
      () => {},
    )
  }, [])

  useEffect(refreshConfig, [refreshConfig])
  // A hidden tab keeps asking, slowly: its title carries the count of what waits on the operator.
  usePolling(refresh, 4000, { hiddenMs: 30000 })
  // The factory makes proposals by itself: the navigation says when some have come.
  usePolling(refreshProposals, 30000)

  const value = useMemo(
    () => ({ config, tasks, goals, loaded, goalsLoaded, error, refresh, proposals, refreshProposals, refreshConfig }),
    [config, tasks, goals, loaded, goalsLoaded, error, refresh, proposals, refreshProposals, refreshConfig],
  )
  return <FactoryContext.Provider value={value}>{children}</FactoryContext.Provider>
}

export function useFactory(): Factory {
  const factory = useContext(FactoryContext)
  if (!factory) throw new Error("useFactory needs a FactoryProvider")
  return factory
}

/** Re-renders on a timer, for elapsed times that keep counting. */
export function useNow(intervalMs = 1000, enabled = true): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!enabled) return
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs, enabled])
  return now
}
