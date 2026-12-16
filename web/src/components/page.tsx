import { cn } from "cn"

import { TabsList, TabsTrigger } from "@/components/ui/tabs"

/**
 * The frame the pages share: one scrolling column, centred. It is the container its parts measure
 * (`@xl/page:` and the like), since the room a page has depends on the sidebar as much as on the window.
 */
export function Page({ wide, children }: { wide?: boolean; children: React.ReactNode }) {
  return (
    <div className="@container/page h-full [scrollbar-gutter:stable] overflow-y-auto">
      <div className={cn("mx-auto flex w-full flex-col gap-10 px-4 py-8 @xl/page:px-6 @xl/page:py-12", wide ? "max-w-5xl" : "max-w-3xl")}>{children}</div>
    </div>
  )
}

/**
 * The views of a page by name, on a rule as wide as the page; inside the page's `Tabs`. Too many for a narrow
 * page to hold side by side: the row scrolls rather than wraps, and fades at the end that has more.
 */
export function ViewTabs({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="-mx-4 no-scrollbar scroll-fade-x overflow-x-auto px-4 @xl/page:-mx-6 @xl/page:px-6">
      <TabsList variant="line" aria-label={label} className="min-w-full justify-start border-b pb-1">
        {children}
      </TabsList>
    </div>
  )
}

export function ViewTab({ className, ...props }: React.ComponentProps<typeof TabsTrigger>) {
  return <TabsTrigger className={cn("flex-none px-2.5", className)} {...props} />
}

/** A table wider than its column scrolls sideways in here, by keyboard too; the page itself never does. */
export function TableRegion({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="overflow-x-auto border outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {children}
    </div>
  )
}

/** The banner's letters: each a few squares on a grid nine rows high, so the name looks the same with any font. */
const GLYPHS: Record<string, string[]> = {
  f: ["..##", ".#..", "###.", ".#..", ".#..", ".#..", ".#.."],
  a: ["", "", ".###.", "....#", ".####", "#...#", ".####"],
  c: ["", "", ".###.", "#...#", "#....", "#...#", ".###."],
  t: [".#..", ".#..", "####", ".#..", ".#..", ".#..", "..##"],
  o: ["", "", ".###.", "#...#", "#...#", "#...#", ".###."],
  r: ["", "", "#.##.", "##...", "#....", "#....", "#...."],
  y: ["", "", "#...#", "#...#", "#...#", ".####", "....#", "#...#", ".###."],
}
const WIDTH: Record<string, number> = { f: 4, t: 4 }

/** Where the squares of some letters go, from `from` on, and where the next letter starts. */
function squares(text: string, from: number) {
  const at: [number, number][] = []
  let x = from
  for (const letter of text) {
    GLYPHS[letter].forEach((row, y) => [...row].forEach((mark, column) => mark === "#" && at.push([x + column, y])))
    x += (WIDTH[letter] ?? 5) + 1
  }
  return { at, end: x - 1 }
}

// f, a bar, actor, a bar, y: two squares of air on each side of a bar, as in the banner.
const BAR = 0.25
const F = squares("f", 0)
const ACTOR = squares("actor", F.end + 4 + BAR)
const Y = squares("y", ACTOR.end + 4 + BAR)

/** The name as it sits in the word it comes from: f|actor|y, in the banner's letters. Its height follows the font size. */
export function Wordmark({ className }: { className?: string }) {
  const dots = (at: [number, number][]) => at.map(([x, y]) => <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" />)
  return (
    <svg role="img" aria-label="actor" viewBox={`0 -1 ${Y.end} 10`} shapeRendering="crispEdges" className={cn("h-[1.25em] w-auto select-none", className)}>
      <g className="fill-muted-foreground/70">
        {dots(F.at)}
        {dots(Y.at)}
      </g>
      <g className="fill-foreground/35">
        <rect x={F.end + 2} y="-1" width={BAR} height="10" />
        <rect x={ACTOR.end + 2} y="-1" width={BAR} height="10" />
      </g>
      <g className="fill-foreground">{dots(ACTOR.at)}</g>
    </svg>
  )
}

/** The factory's mark beside its name, as on the banner: at the head of the home page and of the sign-in. */
export function Brand({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-[0.4em]", className)}>
      <img src="/favicon.svg" alt="" className="size-[1.25em]" />
      <Wordmark />
    </span>
  )
}
