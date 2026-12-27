import { lazy, Suspense, useEffect, useId, useRef, useState } from "react"

import { AppShell } from "@/app/app-shell"
import { Brand } from "@/components/page"
import { Toaster } from "@/components/ui/sonner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { FactoryProvider } from "@/hooks/use-factory"
import { useRoute } from "@/hooks/use-route"
import { HomePage } from "@/features/tasks/home"
import { Skeleton } from "@/components/ui/skeleton"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { t } from "@/i18n"
import { api } from "@/lib/api"

// Home opens at once; the other pages are fetched when first visited, and ahead of that once the browser is idle.
const pages = {
  task: () => import("@/features/task/page").then(module => ({ default: module.TaskPage })),
  goal: () => import("@/features/goal/page").then(module => ({ default: module.GoalPage })),
  board: () => import("@/features/tasks/board").then(module => ({ default: module.BoardPage })),
  improve: () => import("@/features/improve/page").then(module => ({ default: module.ImprovePage })),
  journal: () => import("@/features/journal/page").then(module => ({ default: module.JournalPage })),
  factory: () => import("@/features/factory/page").then(module => ({ default: module.FactoryPage })),
}
const TaskPage = lazy(pages.task)
const GoalPage = lazy(pages.goal)
const BoardPage = lazy(pages.board)
const ImprovePage = lazy(pages.improve)
const JournalPage = lazy(pages.journal)
const FactoryPage = lazy(pages.factory)

/** Shown in place of the app when the server asks for its access token. */
function Login() {
  const id = useId()
  const [token, setToken] = useState("")
  const [error, setError] = useState<string>()
  return (
    <main className="grid h-dvh place-items-center px-6">
      <form
        className="flex w-full max-w-sm flex-col gap-3"
        onSubmit={event => {
          event.preventDefault()
          api.login(token.trim()).then(
            () => window.location.reload(),
            cause => setError((cause as Error).message),
          )
        }}
      >
        <Brand heading className="self-center text-3xl" />
        <label htmlFor={id} className="text-sm">
          {t("shell.login.token")}
        </label>
        <Input
          id={id}
          type="password"
          autoComplete="current-password"
          autoFocus
          value={token}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : `${id}-help`}
          onChange={event => (setToken(event.target.value), setError(undefined))}
        />
        {error && (
          <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {t("shell.login.help")}
        </p>
        <Button type="submit">{t("shell.login.open")}</Button>
      </form>
    </main>
  )
}

export function App() {
  const route = useRoute()
  const [locked, setLocked] = useState(false)
  useEffect(() => {
    const lock = () => setLocked(true)
    window.addEventListener("actor:locked", lock)
    return () => window.removeEventListener("actor:locked", lock)
  }, [])
  // After a navigation, focus moves to the new page's heading so keyboard and screen reader users land in it.
  const target = route.page === "task" || route.page === "goal" ? route.id : route.page
  const first = useRef(true)
  useEffect(() => {
    if (first.current) return void (first.current = false)
    if (route.page === "home") return
    const focus = () => document.querySelector<HTMLElement>("main h1[tabindex]")?.focus({ preventScroll: true })
    // A page that is still being fetched has no heading yet.
    const timer = setTimeout(focus, 300)
    focus()
    return () => clearTimeout(timer)
  }, [target, route.page])
  useEffect(() => {
    const warm = () => Object.values(pages).forEach(load => void load().catch(() => {}))
    if (!window.requestIdleCallback) return void setTimeout(warm, 2000)
    const handle = requestIdleCallback(warm, { timeout: 5000 })
    return () => cancelIdleCallback(handle)
  }, [])
  if (locked) return <Login />
  return (
    <TooltipProvider>
      <FactoryProvider>
        <AppShell route={route}>
          <Suspense
            fallback={
              <div className="flex flex-col gap-3 p-6">
                <Skeleton className="h-7 w-1/2" />
                <Skeleton className="h-7 w-2/3" />
              </div>
            }
          >
            {route.page === "task" ? (
              <TaskPage key={route.id} id={route.id} step={route.step} />
            ) : route.page === "goal" ? (
              <GoalPage key={route.id} id={route.id} />
            ) : route.page === "board" ? (
              <BoardPage />
            ) : route.page === "improve" ? (
              <ImprovePage />
            ) : route.page === "journal" ? (
              <JournalPage />
            ) : route.page === "factory" ? (
              <FactoryPage />
            ) : (
              <HomePage />
            )}
          </Suspense>
        </AppShell>
        <Toaster position="bottom-right" />
      </FactoryProvider>
    </TooltipProvider>
  )
}

export default App
