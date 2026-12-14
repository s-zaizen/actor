import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from "react"
import { cn } from "cn"
import { CheckIcon, ChevronRightIcon, SearchIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { CodeBlock, CodeBlockContent, CodeBlockLine } from "@/components/ui/code-block"
import { Input } from "@/components/ui/input"
import type { DiffFile } from "@/features/task/changes/diff"
import { usePolling } from "@/hooks/use-polling"
import { t } from "@/i18n"
import { api } from "@/lib/api"
import { languageOf, loadHighlighter } from "@/lib/highlighter"
import type { Task } from "@/lib/types"
import { isActive } from "@/lib/status"

/** Past this many lines a file is cut: a lockfile should not freeze the page. */
const MAX_LINES = 1200

const LINE_CLASS = {
  added: "bg-added/10 after:text-added",
  removed: "bg-destructive/10",
  context: "",
  hunk: "bg-muted/70 text-muted-foreground",
} as const

/** The task's changes: the reviewed snapshot, or the checkout as it is while the agent works. */
export function useDiff(task: Task): string | null | undefined {
  const [diff, setDiff] = useState<string | null>()
  const live = isActive(task.status) || task.status === "failed"
  const id = task.id
  const load = useCallback(() => {
    api.diff(id).then(
      result => setDiff(current => (current === result.diff ? current : result.diff)),
      () => undefined,
    )
  }, [id])
  // Once when the task settles into a state; every few seconds while its checkout still changes.
  useEffect(load, [load, task.status])
  usePolling(load, 5000, { enabled: live })
  return diff
}

/**
 * The lines of a file's diff with syntax colors. Each hunk is read as one piece of code, removed and
 * added lines together: not what a compiler sees, but enough to color strings, comments and keywords.
 */
function useHighlightedDiff(file: DiffFile): React.ReactNode[] | undefined {
  const language = languageOf(file.path)
  const [lines, setLines] = useState<React.ReactNode[]>()
  useEffect(() => {
    if (!language) return
    let cancelled = false
    void loadHighlighter(language).then(highlighter => {
      if (!highlighter || cancelled) return
      const shown = file.lines.slice(0, MAX_LINES)
      const result: React.ReactNode[] = []
      for (let start = 0; start < shown.length;) {
        if (shown[start].kind === "hunk") {
          result[start++] = undefined
          continue
        }
        let end = start
        while (end < shown.length && shown[end].kind !== "hunk") end++
        const code = shown.slice(start, end).map(line => line.text)
        highlighter.highlight(code.join("\n")).lines.forEach((line, offset) => (result[start + offset] = line))
        start = end
      }
      setLines(result)
    })
    return () => void (cancelled = true)
  }, [file, language])
  return language ? lines : undefined
}

/** A file's lines, colored, with the lines that have `mark` in them set off. Only rendered while its file is open. */
const FileLines = memo(function FileLines({ file, mark }: { file: DiffFile; mark: string }) {
  const highlighted = useHighlightedDiff(file)
  if (file.binary) return <p className="px-3 py-3 text-xs text-muted-foreground">{t("task.changes.binaryFile")}</p>
  if (file.lines.length === 0) return <p className="px-3 py-3 text-xs text-muted-foreground">{t("task.changes.noLines")}</p>
  return (
    <CodeBlock size="sm" className="rounded-none border-0">
      <CodeBlockContent>
        {file.lines.slice(0, MAX_LINES).map((line, index) => (
          <CodeBlockLine
            key={index}
            variant={line.kind === "added" ? "added" : line.kind === "removed" ? "removed" : "default"}
            className={cn("pl-7!", LINE_CLASS[line.kind], mark && line.kind !== "hunk" && line.text.toLowerCase().includes(mark) && "bg-brand/20")}
          >
            {highlighted?.[index] ?? line.text}
          </CodeBlockLine>
        ))}
        {file.lines.length > MAX_LINES && (
          <CodeBlockLine className="pl-7! text-muted-foreground">{t("task.changes.clipped", { count: file.lines.length - MAX_LINES })}</CodeBlockLine>
        )}
      </CodeBlockContent>
    </CodeBlock>
  )
})

/** `+12 −3`, or what the file is when it has no lines to count. */
function Counts({ file }: { file: Pick<DiffFile, "added" | "removed" | "binary"> }) {
  if (file.binary) return <span className="shrink-0 text-xs text-muted-foreground">{t("task.changes.binary")}</span>
  return (
    <span className="shrink-0 text-xs tabular-nums">
      <span className="text-added">+{file.added}</span> <span className="text-destructive">−{file.removed}</span>
    </span>
  )
}

/** A path with its folder dimmed; when there is no room, the folder gives way and the name stays. */
function Path({ path }: { path: string }) {
  const cut = path.lastIndexOf("/") + 1
  return (
    <span className="flex min-w-0 flex-1 font-mono text-xs">
      {cut > 0 && <span className="truncate text-muted-foreground">{path.slice(0, cut)}</span>}
      <span className="shrink-0">{path.slice(cut)}</span>
    </span>
  )
}

interface Folder {
  name: string
  folders: Folder[]
  files: DiffFile[]
  /** Every file under it, however deep. */
  all: DiffFile[]
}

/** The files as the folders they are in. A folder with nothing but one folder in it is shown joined to it. */
function treeOf(files: DiffFile[]): Folder {
  const root: Folder = { name: "", folders: [], files: [], all: [] }
  for (const file of files) {
    const parts = file.path.split("/")
    let at = root
    at.all.push(file)
    for (const part of parts.slice(0, -1)) {
      let next = at.folders.find(folder => folder.name === part)
      if (!next) at.folders.push((next = { name: part, folders: [], files: [], all: [] }))
      next.all.push(file)
      at = next
    }
    at.files.push(file)
  }
  const join = (folder: Folder): Folder => {
    let joined = { ...folder, folders: folder.folders.map(join) }
    while (joined.files.length === 0 && joined.folders.length === 1 && joined.name) {
      const only = joined.folders[0]
      joined = { ...only, name: `${joined.name}/${only.name}` }
    }
    return joined
  }
  return join(root)
}

/** Marks every file of a folder as viewed, or none: generated files by the hundred are not gone through one at a time. */
function FolderMark({ folder, viewed, onMark }: { folder: Folder; viewed: Set<string>; onMark: (files: DiffFile[], viewed: boolean) => void }) {
  const done = folder.all.filter(file => viewed.has(file.path)).length
  const all = done === folder.all.length
  return (
    <input
      type="checkbox"
      className="shrink-0 cursor-pointer"
      aria-label={t("task.changes.folderViewed", { folder: folder.name })}
      title={t("task.changes.folderViewed", { folder: folder.name })}
      checked={all}
      ref={input => {
        if (input) input.indeterminate = done > 0 && !all
      }}
      // In a `summary`, a click would open or close the folder as well.
      onClick={event => event.stopPropagation()}
      onChange={() => onMark(folder.all, !all)}
    />
  )
}

function Tree({
  folder,
  depth,
  expanded,
  viewed,
  onPick,
  onMark,
}: {
  folder: Folder
  depth: number
  /** Folders past this depth start closed. */
  expanded: number
  viewed: Set<string>
  onPick: (path: string) => void
  /** Left out while the task still works, when nothing is marked. */
  onMark?: (files: DiffFile[], viewed: boolean) => void
}) {
  return (
    <ul className={cn("flex flex-col", depth > 0 && "ml-3 border-l pl-1")}>
      {folder.folders.map(child => (
        <li key={child.name}>
          <details open={depth < expanded} className="group/folder">
            <summary className="flex cursor-pointer list-none items-center gap-1 rounded-md px-1.5 py-1 font-mono text-xs hover:bg-muted [&::-webkit-details-marker]:hidden">
              <ChevronRightIcon className="size-3 shrink-0 text-muted-foreground transition-[rotate] group-open/folder:rotate-90" />
              <span className="min-w-0 flex-1 truncate">{child.name}/</span>
              <span className="shrink-0 text-muted-foreground tabular-nums">{child.all.length}</span>
              {onMark && <FolderMark folder={child} viewed={viewed} onMark={onMark} />}
            </summary>
            <Tree folder={child} depth={depth + 1} expanded={expanded} viewed={viewed} onPick={onPick} onMark={onMark} />
          </details>
        </li>
      ))}
      {folder.files.map(file => (
        <li key={file.path}>
          <button
            type="button"
            onClick={() => onPick(file.path)}
            className="flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left font-mono text-xs hover:bg-muted"
          >
            <CheckIcon
              aria-label={viewed.has(file.path) ? t("task.changes.viewed") : undefined}
              className={cn("size-3 shrink-0 text-added", !viewed.has(file.path) && "invisible")}
            />
            <span className={cn("min-w-0 flex-1 truncate", viewed.has(file.path) && "text-muted-foreground")}>{file.path.split("/").pop()}</span>
            <Counts file={file} />
          </button>
        </li>
      ))}
    </ul>
  )
}

/** What a file looked like when it was marked as viewed: a change to it afterwards unmarks it. */
const signature = (file: DiffFile) => `${file.added}:${file.removed}:${file.lines.length}`

/** Which files the operator has been through, kept in this browser per task. */
function useViewed(taskId: string, files: DiffFile[]) {
  const key = `actor.viewed.${taskId}`
  const [marks, setMarks] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "{}") as Record<string, string>
    } catch {
      return {}
    }
  })
  const viewed = useMemo(() => new Set(files.filter(file => marks[file.path] === signature(file)).map(file => file.path)), [files, marks])
  /** Mark files as viewed or not. */
  const mark = useCallback(
    (changed: DiffFile[], viewed: boolean) =>
      setMarks(current => {
        const next = { ...current }
        for (const file of changed) {
          if (viewed) next[file.path] = signature(file)
          else delete next[file.path]
        }
        try {
          localStorage.setItem(key, JSON.stringify(next))
        } catch {
          // Without storage the marks last as long as the page.
        }
        return next
      }),
    [key],
  )
  return { viewed, mark }
}

/** With this many files or fewer, every file starts open. */
const OPEN_ALL = 30

export function ChangesPanel({
  taskId,
  files,
  loading,
  live,
}: {
  taskId: string
  files: DiffFile[]
  /** The changes have not arrived yet. */ loading: boolean
  live: boolean
}) {
  const { viewed, mark } = useViewed(taskId, files)
  const [typed, setQuery] = useState("")
  // Looking through every line takes a moment on a large change; typing does not wait for it.
  const query = useDeferredValue(typed)
  const needle = query.trim().toLowerCase()
  // What the operator opened or closed by hand; the rest follows the default for the number of files.
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  // A file is shown for its name, every word of the query in it, or for its lines, the query as it is in one of them.
  const { shown, hits } = useMemo(() => {
    const hits = new Map<string, number>()
    if (!needle) return { shown: files, hits }
    const words = needle.split(/\s+/)
    const shown = files.filter(file => {
      const lines = file.lines.reduce((sum, line) => sum + (line.kind !== "hunk" && line.text.toLowerCase().includes(needle) ? 1 : 0), 0)
      if (lines) hits.set(file.path, lines)
      return lines > 0 || words.every(word => file.path.toLowerCase().includes(word))
    })
    return { shown, hits }
  }, [files, needle])
  const tree = useMemo(() => treeOf(shown), [shown])
  const isOpen = (file: DiffFile) => toggled[file.path] ?? (files.length <= OPEN_ALL && !viewed.has(file.path))
  const setOpen = (path: string, open: boolean) => setToggled(current => (current[path] === open ? current : { ...current, [path]: open }))
  const reveal = (path: string) => {
    setOpen(path, true)
    // After the file has opened, so that it is its top that lands in view.
    requestAnimationFrame(() => document.getElementById(`file-${path}`)?.scrollIntoView({ behavior: "smooth", block: "start" }))
  }

  if (files.length === 0) {
    return (
      <p className="px-6 py-10 text-center text-sm text-muted-foreground">
        {loading ? t("task.changes.loading") : live ? t("task.changes.noneYet") : t("task.changes.none")}
      </p>
    )
  }
  const added = files.reduce((sum, file) => sum + file.added, 0)
  const removed = files.reduce((sum, file) => sum + file.removed, 0)
  const next = shown.find(file => !viewed.has(file.path))
  return (
    <div className="flex flex-col gap-4 px-4 py-4 sm:px-5 sm:py-5">
      <div className="flex flex-col gap-2 border p-2">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1.5 pt-0.5 text-xs text-muted-foreground">
          <span className="text-foreground">{t("task.changes.files", { count: files.length })}</span>
          <span className="text-added tabular-nums">+{added}</span>
          <span className="text-destructive tabular-nums">−{removed}</span>
          {live ? (
            <span className="ml-auto">{t("task.changes.live")}</span>
          ) : (
            <span className="ml-auto tabular-nums" role="status">
              {t("task.changes.progress", { viewed: viewed.size, total: files.length })}
            </span>
          )}
        </p>
        {files.length > 8 && (
          <div className="relative">
            <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={typed}
              onChange={event => setQuery(event.target.value)}
              placeholder={t("task.changes.filter")}
              aria-label={t("task.changes.filter")}
              spellCheck={false}
              className="h-7 pl-7 font-mono text-xs"
            />
          </div>
        )}
        <div className="max-h-72 overflow-y-auto">
          {shown.length === 0 ? (
            <p className="px-1.5 py-2 text-xs text-muted-foreground">{t("task.changes.noMatch", { query })}</p>
          ) : (
            // Remade when the filter changes, so the folders open for what was searched.
            <Tree
              key={query}
              folder={tree}
              depth={0}
              expanded={query || shown.length <= OPEN_ALL ? 99 : 2}
              viewed={viewed}
              onPick={reveal}
              onMark={live ? undefined : mark}
            />
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 border-t pt-2">
          {!live && next && (
            <Button size="xs" variant="outline" onClick={() => reveal(next.path)}>
              {t("task.changes.next")}
            </Button>
          )}
          <Button size="xs" variant="ghost" onClick={() => setToggled(Object.fromEntries(shown.map(file => [file.path, true])))}>
            {t("task.changes.openAll")}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setToggled(Object.fromEntries(files.map(file => [file.path, false])))}>
            {t("task.changes.closeAll")}
          </Button>
        </div>
      </div>
      <div className="flex flex-col gap-2">
        {shown.map(file => {
          const open = isOpen(file)
          const done = viewed.has(file.path)
          return (
            <details
              key={file.path}
              id={`file-${file.path}`}
              open={open}
              onToggle={event => setOpen(file.path, event.currentTarget.open)}
              // Laid out as it comes near: with every file open, a large change is thousands of lines.
              className="group/file scroll-mt-2 border [contain-intrinsic-size:auto_2.25rem] [content-visibility:auto]"
            >
              <summary className="sticky top-0 z-10 flex cursor-pointer list-none items-center gap-2 bg-background px-2.5 py-2 group-open/file:border-b hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-[rotate] group-open/file:rotate-90" />
                <Path path={file.path} />
                {hits.has(file.path) && (
                  <span className="shrink-0 text-xs text-brand tabular-nums">{t("task.changes.hits", { count: hits.get(file.path) })}</span>
                )}
                <Counts file={file} />
                {!live && (
                  <label
                    className="flex shrink-0 cursor-pointer items-center gap-1.5 pl-1 text-xs text-muted-foreground"
                    onClick={event => event.stopPropagation()}
                  >
                    <input
                      type="checkbox"
                      checked={done}
                      onChange={() => {
                        mark([file], !done)
                        // Marked as seen, it gets out of the way; unmarked, it comes back.
                        setOpen(file.path, done)
                      }}
                    />
                    {t("task.changes.viewed")}
                  </label>
                )}
              </summary>
              {open && <FileLines file={file} mark={needle} />}
            </details>
          )
        })}
      </div>
    </div>
  )
}
