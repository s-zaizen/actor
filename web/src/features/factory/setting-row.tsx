import { useEffect, useId } from "react"
import { cn } from "cn"
import { ChevronDownIcon } from "lucide-react"

/**
 * One setting as a line: what it is and how it stands. The way to change it stays folded away
 * unless it needs the operator; within a `group`, only one row is open at a time.
 */
export function Row({
  group,
  title,
  status,
  ok,
  children,
}: {
  group: string
  title: string
  status: React.ReactNode
  /** Leave out for a setting that cannot be wrong, only different. */
  ok?: boolean
  children: (close: () => void) => React.ReactNode
}) {
  // Found by its id rather than a ref: the row is opened and closed outside of rendering, by the browser and by its children.
  const id = useId()
  const close = () => {
    const details = document.getElementById(id) as HTMLDetailsElement | null
    if (details) details.open = false
  }
  // Open by itself when it turns out to need attention, without fighting the operator's own toggling.
  useEffect(() => {
    const details = document.getElementById(id) as HTMLDetailsElement | null
    if (ok === false && details) details.open = true
  }, [ok, id])
  return (
    <details id={id} name={group} className="group disclosure">
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2.5 hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden
          className={cn("size-2.5 shrink-0", ok === undefined ? "border border-foreground/40" : ok ? "bg-added" : "border border-foreground/60 bg-highlight")}
        />
        <span className="w-24 shrink-0 truncate text-sm font-medium @xl/page:w-32">{title}</span>
        <span role="status" className={cn("min-w-0 flex-1 truncate text-sm", ok === false ? "text-foreground" : "text-muted-foreground")}>
          {status}
        </span>
        <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-[rotate] group-open:rotate-180" />
      </summary>
      <div className="flex flex-col gap-3 px-4 pt-1 pb-4 @xl/page:pl-[2.625rem]">{children(close)}</div>
    </details>
  )
}
