import { cn } from "cn"
import { useEffect, useRef, useState } from "react"
import { ActivityIcon, Columns3Icon, FactoryIcon, InboxIcon, MenuIcon, MoonIcon, SunIcon, TrendingUpIcon, XIcon } from "lucide-react"

import { StatusIcon } from "@/components/status"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { useFactory } from "@/hooks/use-factory"
import { href } from "@/hooks/use-route"
import type { Route } from "@/hooks/use-route"
import { LANGUAGES, language, setLanguage, t } from "@/i18n"
import type { Language } from "@/i18n"
import { needsAttention } from "@/lib/status"
import type { Task } from "@/lib/types"

function NavLink({
  to,
  current,
  icon: Icon,
  children,
  count,
}: {
  to: Route
  current: boolean
  icon: typeof InboxIcon
  children: React.ReactNode
  count?: number
}) {
  return (
    <a
      href={href(to)}
      aria-current={current ? "page" : undefined}
      className="flex h-8 items-center gap-2.5 px-2.5 text-sm text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground aria-[current=page]:bg-brand aria-[current=page]:text-brand-foreground forced-colors:aria-[current=page]:bg-[Highlight] forced-colors:aria-[current=page]:text-[HighlightText]"
    >
      <Icon className="size-4" />
      <span className="flex-1">{children}</span>
      {count ? <span className="bg-highlight px-1.5 font-mono text-xs font-medium text-highlight-foreground tabular-nums">{count}</span> : null}
    </a>
  )
}

/** A task among the recent ones. Its title keeps to one line; where that cuts it, pointing at the line or reaching it by keyboard shows all of it. */
function RecentTask({ task, current }: { task: Task; current: boolean }) {
  const [open, setOpen] = useState(false)
  const title = useRef<HTMLSpanElement>(null)
  const cut = () => title.current !== null && title.current.scrollWidth > title.current.clientWidth
  return (
    <Tooltip open={open} onOpenChange={next => setOpen(next && cut())}>
      <TooltipTrigger
        delay={400}
        render={
          <a
            href={href({ page: "task", id: task.id })}
            aria-current={current ? "page" : undefined}
            className="flex h-8 shrink-0 items-center gap-2.5 px-2.5 text-sm text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground aria-[current=page]:bg-foreground/[0.08] aria-[current=page]:text-foreground forced-colors:aria-[current=page]:bg-[Highlight] forced-colors:aria-[current=page]:text-[HighlightText]"
          />
        }
      >
        <StatusIcon status={task.status} className="size-2" />
        <span ref={title} className="truncate">
          {task.title}
        </span>
      </TooltipTrigger>
      {/* The link's own words again, so for the eye only. */}
      <TooltipContent side="right" aria-hidden className="max-w-sm text-balance">
        {task.title}
      </TooltipContent>
    </Tooltip>
  )
}

export function AppShell({ route, children }: { route: Route; children: React.ReactNode }) {
  const { config, tasks, error, proposals } = useFactory()
  const { theme, setTheme } = useTheme()
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches)
  const waiting = tasks.filter(needsAttention).length
  // On a narrow screen the sidebar is a drawer: a popover, so Escape and a tap outside close it.
  const drawer = useRef<HTMLElement>(null)
  const target = route.page === "task" ? route.id : route.page
  useEffect(() => {
    if (drawer.current?.matches(":popover-open")) drawer.current.hidePopover()
  }, [target])
  // The tab says where it is, and carries the count so a waiting review shows from another tab.
  const page =
    route.page === "task"
      ? tasks.find(task => task.id === route.id)?.title
      : route.page === "board"
        ? t("shell.frame.board")
        : route.page === "improve"
          ? t("shell.frame.improve")
          : route.page === "journal"
            ? t("shell.frame.journal")
            : route.page === "factory"
              ? t("shell.frame.factory")
              : undefined
  useEffect(() => {
    document.title = `${waiting ? `(${waiting}) ` : ""}${page ? `${page} — ` : ""}actor`
  }, [waiting, page])

  return (
    <div className="dots flex h-dvh min-h-0 bg-canvas text-foreground max-md:flex-col">
      {/* The keyboard's first stop, out of sight until it is reached: past the navigation and the tasks, to the page's heading. Not a link, since the address is the route. */}
      <button
        type="button"
        onClick={() => document.querySelector<HTMLElement>("main h1[tabindex]")?.focus()}
        className="fixed top-2 left-2 z-50 -translate-y-16 bg-foreground px-3 py-2 text-sm text-background transition-[translate] focus-visible:translate-y-0 motion-reduce:transition-none"
      >
        {t("shell.frame.skip")}
      </button>
      <header className="flex h-12 shrink-0 items-center gap-2 px-2 md:hidden">
        <Button variant="ghost" size="icon-sm" aria-label={t("shell.frame.openMenu")} popoverTarget="sidebar">
          <MenuIcon />
        </Button>
        <a href={href({ page: "home" })} className="flex items-center gap-2 font-mono font-medium tracking-tight">
          <img src="/favicon.svg" alt="" className="size-6" />
          actor
        </a>
        {waiting > 0 && (
          <a href={href({ page: "home" })} className="ml-auto bg-highlight px-2 py-0.5 font-mono text-xs font-medium text-highlight-foreground tabular-nums">
            {t("shell.frame.waiting", { count: waiting })}
          </a>
        )}
      </header>
      <aside ref={drawer} id="sidebar" popover="auto" className="sidebar w-60 shrink-0 flex-col md:flex">
        {/* The drawer's own head. Beside the page the column starts with the navigation: the mark and the name stand on the home page. */}
        <div className="flex h-14 shrink-0 items-center md:hidden">
          <a href={href({ page: "home" })} className="flex h-full flex-1 items-center gap-2.5 px-4">
            <img src="/favicon.svg" alt="" className="size-6" />
            <span className="font-mono font-medium tracking-tight">actor</span>
          </a>
          <Button variant="ghost" size="icon-sm" aria-label={t("shell.frame.closeMenu")} popoverTarget="sidebar" popoverTargetAction="hide" className="mr-2">
            <XIcon />
          </Button>
        </div>
        {/* Down from the window's corner, where a pointer overshoots: its first line is level with the page's heading. */}
        <nav aria-label={t("shell.frame.pages")} className="flex flex-col gap-0.5 px-2 md:pt-5">
          <NavLink to={{ page: "home" }} current={route.page === "home"} icon={InboxIcon} count={waiting}>
            {t("shell.frame.home")}
          </NavLink>
          <NavLink to={{ page: "factory" }} current={route.page === "factory"} icon={FactoryIcon}>
            {t("shell.frame.factory")}
          </NavLink>
          <NavLink to={{ page: "board" }} current={route.page === "board"} icon={Columns3Icon}>
            {t("shell.frame.board")}
          </NavLink>
          <NavLink to={{ page: "improve" }} current={route.page === "improve"} icon={TrendingUpIcon} count={proposals}>
            {t("shell.frame.improve")}
          </NavLink>
          <NavLink to={{ page: "journal" }} current={route.page === "journal"} icon={ActivityIcon}>
            {t("shell.frame.journal")}
          </NavLink>
        </nav>

        <p id="recent-tasks" className="label mt-6 px-4.5 pb-1.5">
          {t("shell.frame.recent")}
        </p>
        <nav aria-labelledby="recent-tasks" className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
          {tasks.slice(0, 30).map(task => (
            <RecentTask key={task.id} task={task} current={route.page === "task" && route.id === task.id} />
          ))}
        </nav>

        {/* What runs the tasks, on a line of its own: a model's name is long, and it is the thing to read here. */}
        <p className="label flex gap-2 px-4 pt-3 normal-case">
          <span aria-hidden className={cn("mt-[0.3125rem] size-1.5 shrink-0", config?.signedIn ? "bg-added" : "bg-destructive")} />
          <span className="min-w-0 wrap-anywhere">
            {config ? (
              config.signedIn ? (
                <>
                  {/* The name goes to the next line whole when the two do not fit on one. */}
                  Claude Code <span className="inline-block">· {config.model ?? t("common.defaultModel")}</span>
                </>
              ) : (
                t("shell.frame.signedOut")
              )
            ) : (
              t("shell.frame.connecting")
            )}
          </span>
        </p>
        <div className="flex items-center gap-3 py-2 pr-2.5 pl-4">
          <div role="group" aria-label={t("shell.frame.language")} className="label flex flex-1 items-center gap-3 normal-case">
            {(Object.keys(LANGUAGES) as Language[]).map(code => (
              <button
                key={code}
                type="button"
                lang={code}
                aria-pressed={code === language()}
                onClick={() => setLanguage(code)}
                className="cursor-pointer transition-colors hover:text-foreground aria-pressed:text-foreground aria-pressed:underline aria-pressed:underline-offset-4"
              >
                {LANGUAGES[code]}
              </button>
            ))}
          </div>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button variant="ghost" size="icon-sm" aria-label={t("shell.frame.toggleTheme")} onClick={() => setTheme(dark ? "light" : "dark")}>
                  {dark ? <SunIcon /> : <MoonIcon />}
                </Button>
              }
            />
            <TooltipContent>{dark ? t("shell.frame.toLight") : t("shell.frame.toDark")}</TooltipContent>
          </Tooltip>
        </div>
      </aside>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden border-t bg-background md:my-2 md:mr-2 md:border">
        {error && (
          <p role="alert" className="border-b bg-destructive/5 px-6 py-2 text-sm text-destructive">
            {t("shell.frame.unreachable", { error })}
          </p>
        )}
        {children}
      </main>
    </div>
  )
}
