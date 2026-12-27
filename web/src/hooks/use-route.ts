import { useEffect, useState } from "react"
import { flushSync } from "react-dom"

export type Route =
  | { page: "home" }
  | { page: "board" }
  | { page: "improve" }
  | { page: "journal" }
  | { page: "factory" }
  | { page: "task"; id: string; step?: string }
  | { page: "goal"; id: string }

function read(): Route {
  const hash = window.location.hash
  const task = hash.match(/^#\/tasks\/([\w-]+)(?:\/([\w-]+))?/)
  if (task) return { page: "task", id: task[1], step: task[2] }
  const goal = hash.match(/^#\/goals\/([\w-]+)/)
  if (goal) return { page: "goal", id: goal[1] }
  if (hash.startsWith("#/board")) return { page: "board" }
  if (hash.startsWith("#/improve")) return { page: "improve" }
  if (hash.startsWith("#/journal")) return { page: "journal" }
  if (hash.startsWith("#/factory")) return { page: "factory" }
  return { page: "home" }
}

export const href = (route: Route) =>
  route.page === "task"
    ? `#/tasks/${route.id}${route.step ? `/${route.step}` : ""}`
    : route.page === "goal"
      ? `#/goals/${route.id}`
      : route.page === "home"
        ? "#/"
        : `#/${route.page}`

export function useRoute(): Route {
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const onChange = () => {
      // The browser cross-fades between the two states; without the API the route just changes.
      if (!document.startViewTransition) return setRoute(read())
      // A route changed again before its cross-fade began has that one skipped, which is nothing to report.
      document.startViewTransition(() => flushSync(() => setRoute(read()))).ready.catch(() => undefined)
    }
    window.addEventListener("hashchange", onChange)
    return () => window.removeEventListener("hashchange", onChange)
  }, [])
  return route
}
