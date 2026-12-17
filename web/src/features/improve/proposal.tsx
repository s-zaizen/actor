import type { ReactNode } from "react"
import { cn } from "cn"

import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import type { Improvement } from "@/lib/types"

/**
 * A proposed change to the factory's definition as the operator reads it, whether it waits for an answer or was
 * answered: why, what is there now beside what would be there, and the tasks it comes from.
 */

/** A line of one side: as it stays, or as it goes or comes. */
interface Line {
  text: string
  changed: boolean
}

/** An edit of the definition as what is on both sides of it. */
interface Edit {
  before: Line[]
  after: Line[]
}

/** An edit as the lines that go and the lines that come, between the lines both sides have at its start and end. */
function editOf(edit: Improvement["edits"][number]): Edit {
  const before = edit.old.split("\n")
  const after = edit.new.split("\n")
  let head = 0
  while (head < before.length && head < after.length && before[head] === after[head]) head++
  let tail = 0
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  // One line of what stays, on each side, shows where in the definition this is; an empty one shows nothing.
  const lead = before.slice(Math.max(0, head - 1), head).filter(line => line.trim())
  const trail = before.slice(before.length - tail, before.length - tail + 1).filter(line => line.trim())
  const removed = before.slice(head, before.length - tail)
  const added = after.slice(head, after.length - tail)
  // The definition's own indentation says nothing here: the lines start at the edge.
  const indent = Math.min(...[...lead, ...removed, ...added, ...trail].filter(line => line.trim()).map(line => line.length - line.trimStart().length), Infinity)
  const lines = (part: string[], changed: boolean) => part.map(line => ({ text: Number.isFinite(indent) ? line.slice(indent) : line, changed }))
  return {
    before: [...lines(lead, false), ...lines(removed, true), ...lines(trail, false)],
    after: [...lines(lead, false), ...lines(added, true), ...lines(trail, false)],
  }
}

/**
 * One side of a change: what is there now, or what would be there. Its rows are the rows of the other side (a
 * subgrid), so an edit stands at the same height on both however many lines it has. A line that goes or comes is
 * told by its sign and its element as well as by its colour.
 */
function Side({ title, edits, side }: { title: string; edits: Edit[]; side: "before" | "after" }) {
  const Changed = side === "before" ? "del" : "ins"
  return (
    <section style={{ gridRow: `span ${edits.length + 1}` }} className="grid min-w-0 grid-rows-subgrid border bg-background p-4">
      <h3 className={cn("label", side === "after" && "text-foreground")}>{title}</h3>
      {edits.map((edit, at) => (
        <div key={at} className="code-text flex min-w-0 flex-col gap-0.5 text-xs leading-relaxed">
          {edit[side].length === 0 && <div className="px-2 py-0.5 font-sans text-muted-foreground">{t("improve.nothing")}</div>}
          {edit[side].map((line, index) =>
            line.changed ? (
              <Changed
                key={index}
                className={cn(
                  "grid grid-cols-[1rem_minmax(0,1fr)] px-2 py-0.5 no-underline",
                  side === "before" ? "bg-destructive/10 text-destructive" : "bg-added/10 text-added",
                )}
              >
                <span aria-hidden className="select-none">
                  {side === "before" ? "−" : "+"}
                </span>
                <span className="wrap-anywhere whitespace-pre-wrap">{line.text || " "}</span>
              </Changed>
            ) : (
              <div key={index} className="px-2 py-0.5 wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                {line.text || " "}
              </div>
            ),
          )}
        </div>
      ))}
    </section>
  )
}

/** What is there now beside what would be there. Side by side where there is the room, one under the other where there is not. */
function Sides({ edits }: { edits: Edit[] }) {
  return (
    <div className="grid gap-x-4 gap-y-3.5 @xl:grid-cols-2">
      <Side title={t("improve.now")} edits={edits} side="before" />
      <Side title={t("improve.then")} edits={edits} side="after" />
    </div>
  )
}

/** One part of a proposal under its name. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="label">{title}</h3>
      {children}
    </section>
  )
}

function TaskLinks({ tasks }: { tasks: { id: string; title: string | null }[] }) {
  return (
    <ul role="list" className="flex flex-col gap-1.5 text-sm">
      {tasks.map(task => (
        <li key={task.id} className="flex min-w-0 items-baseline gap-2">
          <a href={href({ page: "task", id: task.id })} className="code-text shrink-0 text-xs underline underline-offset-4 hover:text-foreground">
            {task.id}
          </a>
          {task.title && <span className="min-w-0 truncate text-muted-foreground">{task.title}</span>}
        </li>
      ))}
    </ul>
  )
}

/** What the operator needs to decide, in the order they ask it: why, what is there now and what would be, and where it comes from. */
export function Body({ proposal }: { proposal: Improvement }) {
  return (
    <div className="flex flex-col gap-5">
      <Part title={t("improve.problem")}>
        <p className="max-w-prose text-sm leading-relaxed">{localize(proposal.problem)}</p>
      </Part>
      {localize(proposal.change) && (
        <Part title={t("improve.change")}>
          <p className="max-w-prose text-sm leading-relaxed">{localize(proposal.change)}</p>
        </Part>
      )}
      <Sides edits={proposal.edits.map(editOf)} />
      <Part title={t("improve.expected")}>
        <p className="max-w-prose text-sm leading-relaxed">{localize(proposal.expected)}</p>
      </Part>
      {proposal.tasks.length > 0 && (
        <Part title={t("improve.tasks")}>
          <TaskLinks tasks={proposal.tasks} />
        </Part>
      )}
    </div>
  )
}
