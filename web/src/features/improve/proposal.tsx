import type { ReactNode } from "react"
import { cn } from "cn"

import { partLabel, recipeChanges, untouchedParts } from "@/features/improve/recipe-changes"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { recipeText } from "@/lib/recipe"
import type { Improvement, Improvements } from "@/lib/types"

/**
 * A proposal as the operator reads it, whether it waits for an answer or was answered: why, what is there now
 * beside what would be there, and the tasks it comes from.
 */

type RecipeProposal = Improvements["recipes"][number]

/** Something that waits for the operator: a change to the definition, or a correction to a repository's recipe. */
export type Item = { key: string; kind: "definition"; proposal: Improvement } | { key: string; kind: "recipe"; proposal: RecipeProposal }

export const titleOf = (item: Item) => (item.kind === "definition" ? localize(item.proposal.title) : t("improve.recipe.heading", { name: item.proposal.name }))
export const createdOf = (item: Item) => (item.kind === "definition" ? item.proposal.created_at : item.proposal.at)

/** The parts of the recipe a correction changes, by name. Nothing where the recipe it is read against is not known. */
export const changedParts = (proposal: RecipeProposal) =>
  proposal.current === undefined
    ? ""
    : recipeChanges(proposal.current, proposal.recipe)
        .map(change => partLabel(change.part))
        .join(t("improve.comma"))

/** The parts of the recipe a correction leaves as they are, by name. */
export const untouched = (proposal: RecipeProposal) =>
  proposal.current === undefined ? "" : untouchedParts(proposal.current, proposal.recipe).map(partLabel).join(t("improve.comma"))

/** Which of the two things a proposal changes. */
export function Kind({ kind }: { kind: Item["kind"] }) {
  return <span className="label shrink-0 border px-1.5 py-0.5 normal-case">{t(`improve.kind.${kind}`)}</span>
}

/** A line of one side: as it stays, or as it goes or comes. */
interface Line {
  text: string
  changed: boolean
}

/** What is on both sides of a change, under a name where it has one: a part of a recipe, or an edit of the definition. */
interface Row {
  name?: string
  before: Line[]
  after: Line[]
}

/** An edit as the lines that go and the lines that come, between the lines both sides have at its start and end. */
function editRow(edit: Improvement["edits"][number]): Row {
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

/** A correction to a recipe as the parts it changes: each whole on both sides, with the entries that go and come marked. */
const recipeRows = (proposal: RecipeProposal): Row[] =>
  recipeChanges(proposal.current ?? null, proposal.recipe).map(change => ({
    name: partLabel(change.part),
    before: change.before.map(text => ({ text, changed: change.removed.includes(text) })),
    after: change.after.map(text => ({ text, changed: change.added.includes(text) })),
  }))

/**
 * One side of a change: what is there now, or what would be there. Its rows are the rows of the other side
 * (a subgrid), so a part stands at the same height on both however many lines it has. A line that goes or comes
 * is told by its sign and its element as well as by its colour.
 */
function Side({ title, rows, side }: { title: string; rows: Row[]; side: "before" | "after" }) {
  const Changed = side === "before" ? "del" : "ins"
  return (
    <section style={{ gridRow: `span ${rows.length + 1}` }} className="grid min-w-0 grid-rows-subgrid border bg-background p-4">
      <h3 className={cn("label", side === "after" && "text-foreground")}>{title}</h3>
      {rows.map((row, at) => (
        <div key={at} className="flex min-w-0 flex-col gap-1.5">
          {row.name && <div className="text-sm">{row.name}</div>}
          <div className="code-text flex flex-col gap-0.5 text-xs leading-relaxed">
            {row[side].length === 0 && <div className="px-2 py-0.5 font-sans text-muted-foreground">{t("improve.nothing")}</div>}
            {row[side].map((line, index) =>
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
        </div>
      ))}
    </section>
  )
}

/** What is there now beside what would be there. Side by side where there is the room, one under the other where there is not. */
function Sides({ rows }: { rows: Row[] }) {
  return (
    <div className="grid gap-x-4 gap-y-3.5 @xl:grid-cols-2">
      <Side title={t("improve.now")} rows={rows} side="before" />
      <Side title={t("improve.then")} rows={rows} side="after" />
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

/**
 * What the operator needs to decide, in the order they ask it: why, what is there now and what would be, and
 * where it comes from. A correction answered before the recipe it was read against was kept shows the corrected
 * recipe alone.
 */
export function Body({ item }: { item: Item }) {
  if (item.kind === "recipe") {
    const { proposal } = item
    const rows = proposal.current === undefined ? undefined : recipeRows(proposal)
    return (
      <div className="flex flex-col gap-5">
        <Part title={t("improve.recipe.reasons")}>
          {proposal.reasons.length > 1 ? (
            <ul className="flex max-w-prose list-disc flex-col gap-1 pl-5 text-sm leading-relaxed">
              {proposal.reasons.map(reason => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          ) : (
            <p className={cn("text-sm", proposal.reasons.length ? "max-w-prose leading-relaxed" : "text-muted-foreground")}>
              {proposal.reasons[0] ?? t("improve.recipe.noReasons")}
            </p>
          )}
        </Part>
        {rows && (rows.length > 0 ? <Sides rows={rows} /> : <p className="text-sm text-muted-foreground">{t("improve.recipe.same")}</p>)}
        <details>
          <summary className="w-fit cursor-pointer py-1 text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">
            {t("improve.recipe.show")}
          </summary>
          {/* Taller than its box, it scrolls: by keyboard too, and under a name of its own. */}
          <pre
            tabIndex={0}
            role="region"
            aria-label={t("improve.recipe.whole", { name: proposal.name })}
            className="code-text mt-1 max-h-96 overflow-auto border bg-background p-3 text-xs whitespace-pre-wrap outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <code>{recipeText(proposal.recipe)}</code>
          </pre>
        </details>
        <Part title={t("improve.recipe.task")}>
          <TaskLinks tasks={[{ id: proposal.task, title: proposal.title }]} />
        </Part>
      </div>
    )
  }
  const { proposal } = item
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
      <Sides rows={proposal.edits.map(editRow)} />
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
