import { useEffect } from "react"

/**
 * Call `load` now and then every `ms`, as long as someone can see the page.
 * A hidden tab stops asking, or asks every `hiddenMs` when that is given; a tab that comes back asks at once.
 */
export function usePolling(load: () => void, ms: number, { enabled = true, hiddenMs }: { enabled?: boolean; hiddenMs?: number } = {}) {
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setInterval> | undefined
    const start = () => {
      clearInterval(timer)
      const every = document.hidden ? hiddenMs : ms
      if (!document.hidden) load()
      timer = every ? setInterval(load, every) : undefined
    }
    start()
    document.addEventListener("visibilitychange", start)
    return () => {
      clearInterval(timer)
      document.removeEventListener("visibilitychange", start)
    }
  }, [load, ms, enabled, hiddenMs])
}
