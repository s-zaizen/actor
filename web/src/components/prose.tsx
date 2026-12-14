import type { ComponentProps } from "react"
import { Streamdown } from "streamdown"
import { cn } from "cn"

/** Code longer than this inside a sentence is a command or a line of a file: it gets a line of its own. */
const LONG = 44

/** Code in running text: a short name stays in the sentence, a long one is set on its own line and wraps where it must. */
function InlineCode({ children, className, node: _node, ...props }: ComponentProps<"code"> & { node?: unknown }) {
  const text = typeof children === "string" ? children : ""
  return (
    <code data-code={text.length > LONG ? "line" : "name"} className={className} {...props}>
      {children}
    </code>
  )
}

const components = { inlineCode: InlineCode }

/** What Claude Code wrote, as text to read: Markdown in the page's own type (`.markdown` in index.css). */
export function Prose({ children, className }: { children: string; className?: string }) {
  return (
    <Streamdown components={components} className={cn("markdown text-sm leading-relaxed", className)}>
      {children}
    </Streamdown>
  )
}
