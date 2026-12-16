/**
 * What stands over a part of the home page: its number, its name, how many it holds, and a few words on
 * them at the far end. Only the name is the heading, so a list of the page's headings reads as names.
 */
export function Heading({ index, count, note, children }: { index: string; count: number; note?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
      <span aria-hidden className="label">
        {index}
      </span>
      <h2 className="text-sm">{children}</h2>
      <span className="label tabular-nums">{count}</span>
      {note && <p className="ml-auto text-xs text-muted-foreground tabular-nums">{note}</p>}
    </div>
  )
}
