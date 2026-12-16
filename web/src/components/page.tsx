import { useState } from "react"
import { cn } from "cn"

import { TabsList, TabsTrigger } from "@/components/ui/tabs"
import { t } from "@/i18n"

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

/**
 * The factory's mark as the icon draws it, on the icon's grid: paper and its shade, two greys of smoke, the fire's
 * two reds, and ink for the windows. Four pictures shown in turn make it breathe and smoke: the body stands a
 * square taller in the middle two, and a puff leaves the chimney, grows, pales and drifts off over eight of them,
 * two puffs in the air at a time. The last picture is the icon itself, and the one that stands when nothing moves.
 */
const INK: Record<string, string> = { e: "#fafafa", s: "#8a9092", d: "#33383d", f: "#08090a", r: "#c2363c", R: "#ff6166" }
const BODY = [
  "..............ees",
  "..............ees",
  "..............ees",
  "..e...e...e...ees",
  "..es..es..es..ees",
  "..ess.ess.ess.ees",
  "..esssesssesssees",
  "..eeeeeeeeeeeeees",
  "..eeeefeeefeeeees",
  "..eeeefeeefeeeees",
  "..eeeeeefeeeeeees",
  ".sssssssssssssssss",
]
/** A square taller: the chimney and the roof go up, and one more row of wall stands under them. */
const TALL = [...BODY.slice(0, 7), BODY[7], ...BODY.slice(7)]
/** What is over the body in each picture: the smoke and the fire, which sits a row higher on the taller body. */
const SKIES = [
  [".......ssss", ".......sdds", "........ss....r", "............drRr", "..............RR"],
  ["......ss.s", "......sss....rr", "........s..ddrRR", "..........dd..RR"],
  [".....ss", ".....s.s..ss..r", ".........sdd.rRr", "..........dd..RR"],
  ["......s..ss", "........sssd", "........sddd.rr", ".........dd.drRR", "..............RR"],
]
const PICTURES = SKIES.map(sky => [...sky, ...(sky.length === 5 ? BODY : TALL)])
// The icon's own measures: squares of 3.25 on a field of 64, the first row and column left empty.
const SQUARE = 3.25
const EDGE = 1.125

/** A row as its runs of one ink: where each starts, how long it is, and the ink. */
function runs(row: string) {
  const found: [number, number, string][] = []
  for (let x = 0; x < row.length; x++) {
    if (row[x] === ".") continue
    const last = found.at(-1)
    if (last && last[2] === row[x] && last[0] + last[1] === x) last[1]++
    else found.push([x, 1, row[x]])
  }
  return found
}

function Mark({ still }: { still: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 64 64" shapeRendering="crispEdges" data-still={still || undefined} className="factory-mark size-full">
      <rect width="64" height="64" fill={INK.f} />
      {PICTURES.map((rows, at) => (
        <g key={at} className="picture" style={{ "--at": at } as React.CSSProperties}>
          {rows.flatMap((row, y) =>
            runs(row).map(([x, length, ink]) => (
              <rect key={`${x}-${y}`} x={EDGE + x * SQUARE} y={EDGE + (y + 1) * SQUARE} width={length * SQUARE} height={SQUARE} fill={INK[ink]} />
            )),
          )}
        </g>
      ))}
    </svg>
  )
}

const STILL = "actor.mark.still"

/**
 * The factory's mark beside its name, as on the banner: at the head of the home page and of the sign-in, where
 * the name is the heading. The mark moves for as long as the page is open, so a click on it stops it, and it stays
 * stopped on this browser until it is clicked again.
 */
export function Brand({ heading, className }: { heading?: boolean; className?: string }) {
  const [still, setStill] = useState(() => {
    try {
      return localStorage.getItem(STILL) === "1"
    } catch {
      return false
    }
  })
  const turn = () => {
    setStill(!still)
    try {
      if (still) localStorage.removeItem(STILL)
      else localStorage.setItem(STILL, "1")
    } catch {
      // Without storage the choice lasts as long as the page.
    }
  }
  const label = still ? t("shell.frame.markMove") : t("shell.frame.markStill")
  return (
    <span className={cn("flex items-center gap-[0.4em]", className)}>
      {/* Where the reader's own setting already keeps things still, there is nothing to stop. */}
      {window.matchMedia("(prefers-reduced-motion: reduce)").matches ? (
        <span className="size-[1.25em]">
          <Mark still />
        </span>
      ) : (
        <button type="button" aria-label={label} title={label} onClick={turn} className="size-[1.25em] cursor-pointer">
          <Mark still={still} />
        </button>
      )}
      {heading ? (
        <h1>
          <Wordmark />
        </h1>
      ) : (
        <Wordmark />
      )}
    </span>
  )
}
