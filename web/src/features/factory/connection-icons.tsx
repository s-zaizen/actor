/**
 * actor's own icons for the connections that have no mark to show: Claude Code (whose owner allows its marks only
 * where it approved them beforehand), the local model and the harness. Drawn as actor's own mark is, square by square
 * on a grid of 16, so that a square is a pixel at the size of a line; in inks that read on a light page and a dark one.
 */
const INK: Record<string, string> = {
  v: "#6a5cff",
  y: "#e6f55e",
  g: "#3fa34d",
  p: "#d9a520",
  d: "#33383d",
  r: "#ff6166",
  s: "#8a9092",
  t: "#26a69a",
}

const ICONS = {
  // A cube: the models, whichever place they are asked in.
  models: [
    "................",
    ".......vv.......",
    ".....vvvvvv.....",
    "...vvvvvvvvvv...",
    ".vvvvvvvvvvvvvv.",
    ".ggvvvvvvvvvvpp.",
    ".ggggvvvvvvpppp.",
    ".ggggggvvpppppp.",
    ".gggggggppppppp.",
    ".gggggggppppppp.",
    ".gggggggppppppp.",
    ".gggggggppppppp.",
    ".gggggggppppppp.",
    "...gggggppppp...",
    ".....gggppp.....",
    ".......gp.......",
  ],
  // A terminal's window, and the prompt it waits at.
  claude: [
    "................",
    "................",
    ".vvvvvvvvvvvvvv.",
    ".vyvyvyvvvvvvvv.",
    ".v............v.",
    ".v............v.",
    ".v.gg.........v.",
    ".v..gg........v.",
    ".v...gg.......v.",
    ".v..gg........v.",
    ".v.gg..ggggg..v.",
    ".v............v.",
    ".v............v.",
    ".vvvvvvvvvvvvvv.",
    "................",
    "................",
  ],
  // A chip: the machine the model runs on is the operator's own.
  local: [
    "................",
    ".....pp..pp.....",
    ".....pp..pp.....",
    "...gggggggggg...",
    "...gggggggggg...",
    ".ppggydddddggpp.",
    ".ppggddddddggpp.",
    "...ggddddddgg...",
    "...ggddddddgg...",
    ".ppggddddddggpp.",
    ".ppggddddddggpp.",
    "...gggggggggg...",
    "...gggggggggg...",
    ".....pp..pp.....",
    ".....pp..pp.....",
    "................",
  ],
  // The letter pi, for the harness of that name: drawn here, not taken from its project's logo.
  pi: [
    "................",
    "................",
    "................",
    "..tttttttttttt..",
    "..tttttttttttt..",
    ".....tt...tt....",
    ".....tt...tt....",
    ".....tt...tt....",
    ".....tt...tt....",
    ".....tt...tt....",
    "....tt....tt....",
    "....tt....tt.t..",
    "...tt.....tttt..",
    "................",
    "................",
    "................",
  ],
  // Braces, for Codex: drawn here, and taking nothing from OpenAI's marks.
  codex: [
    "................",
    "................",
    "....pp....pp....",
    "...pp......pp...",
    "...pp......pp...",
    "...pp......pp...",
    "...pp......pp...",
    ".pp..........pp.",
    "...pp......pp...",
    "...pp......pp...",
    "...pp......pp...",
    "...pp......pp...",
    "....pp....pp....",
    "................",
    "................",
    "................",
  ],
  // A plug: what puts an agent to a model.
  harness: [
    "................",
    "....ss....ss....",
    "....ss....ss....",
    "....ss....ss....",
    "...rrrrrrrrrr...",
    "...rrrrrrrrrr...",
    "...rrrrrrrrrr...",
    "...rrrrrrrrrr...",
    "....rrrrrrrr....",
    ".....rrrrrr.....",
    ".......ss.......",
    ".......ss.......",
    ".......ss.......",
    ".......ss.......",
    ".......ss.......",
    "................",
  ],
} as const

export type ConnectionIcon = keyof typeof ICONS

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

export function PixelIcon({ name, className }: { name: ConnectionIcon; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" shapeRendering="crispEdges" className={className}>
      {ICONS[name].flatMap((row, y) => runs(row).map(([x, length, ink]) => <rect key={`${x}-${y}`} x={x} y={y} width={length} height="1" fill={INK[ink]} />))}
    </svg>
  )
}
