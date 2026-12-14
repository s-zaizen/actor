import type { ReactNode } from "react"
import { cn } from "cn"

import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { shortDate } from "@/lib/format"
import { recipeText } from "@/lib/recipe"
import type { Improvement, Improvements } from "@/lib/types"

/** A proposal as the operator reads it, whether it waits for an answer or was answered: what is wrong, what would change, what it should do, what it rests on. */

/** An edit as the lines that go and the lines that come, without the lines both have at their start and end. */
function changed(edit: Improvement["edits"][number]) {
  const before = edit.old.split("\n")
  const after = edit.new.split("\n")
  let head = 0
  while (head < before.length && head < after.length && before[head] === after[head]) head++
  let tail = 0
  while (tail < before.length - head && tail < after.length - head && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++
  // One line of what stays, on each side, shows where in the definition this is.
  return {
    lead: before.slice(Math.max(0, head - 1), head),
    removed: before.slice(head, before.length - tail),
    added: after.slice(head, after.length - tail),
    trail: before.slice(before.length - tail, before.length - tail + 1),
  }
}

function Edits({ edits }: { edits: Improvement["edits"] }) {
  const line = (sign: string, text: string, tone: string, key: string) => (
    <div key={key} className={cn("grid grid-cols-[1.25rem_minmax(0,1fr)] px-3", tone)}>
      <span aria-hidden className="select-none">
        {sign}
      </span>
      <span className="wrap-anywhere whitespace-pre-wrap">{text || " "}</span>
    </div>
  )
  return (
    <div className="flex flex-col gap-2">
      {edits.map((edit, index) => {
        const { lead, removed, added, trail } = changed(edit)
        return (
          <div key={index} className="code-text border bg-background py-2 text-xs leading-relaxed">
            {lead.map((text, at) => line(" ", text, "text-muted-foreground", `l${at}`))}
            {removed.map((text, at) => line("−", text, "bg-destructive/10 text-destructive", `r${at}`))}
            {added.map((text, at) => line("+", text, "bg-added/10 text-added", `a${at}`))}
            {trail.map((text, at) => line(" ", text, "text-muted-foreground", `t${at}`))}
          </div>
        )
      })}
    </div>
  )
}

type RecipeProposal = Improvements["recipes"][number]

/** Something that waits for the operator: a change to the definition, or a correction to a repository's recipe. */
export type Item = { key: string; kind: "definition"; proposal: Improvement } | { key: string; kind: "recipe"; proposal: RecipeProposal }

export const titleOf = (item: Item) => (item.kind === "definition" ? localize(item.proposal.title) : t("improve.recipe.heading", { name: item.proposal.name }))
export const createdOf = (item: Item) => (item.kind === "definition" ? item.proposal.created_at : item.proposal.at)

/** Which of the two things a proposal changes. */
export function Kind({ kind }: { kind: Item["kind"] }) {
  return <span className="label shrink-0 border px-1.5 py-0.5 normal-case">{t(`improve.kind.${kind}`)}</span>
}

/** One part of a proposal under its name: the problem, the change, the effect, what it rests on. */
function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h4 className="label">{title}</h4>
      {children}
    </section>
  )
}

function TaskLinks({ tasks }: { tasks: { id: string; title: string | null }[] }) {
  return (
    <ul role="list" className="flex flex-col gap-1 text-sm">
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

/** What the operator needs to decide, in the order they ask it: what is wrong, what would change, what that should do, and where it comes from. */
export function Body({ item }: { item: Item }) {
  if (item.kind === "recipe") {
    const { proposal } = item
    return (
      <div className="flex flex-col gap-6">
        <Part title={t("improve.problem")}>
          <p className="max-w-prose text-sm leading-relaxed">{t("improve.recipe.proposal", { title: proposal.title, date: shortDate(proposal.at) })}</p>
        </Part>
        <Part title={t("improve.change")}>
          {proposal.reasons.length > 0 && (
            <ul className="flex max-w-prose list-disc flex-col gap-1 pl-5 text-sm leading-relaxed">
              {proposal.reasons.map(reason => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}
          <details>
            <summary className="w-fit cursor-pointer text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground">
              {t("improve.recipe.show")}
            </summary>
            <pre className="code-text mt-2 max-h-96 overflow-auto border bg-background p-3 text-xs whitespace-pre-wrap">{recipeText(proposal.recipe)}</pre>
          </details>
        </Part>
        <Part title={t("improve.tasks")}>
          <TaskLinks tasks={[{ id: proposal.task, title: proposal.title }]} />
        </Part>
      </div>
    )
  }
  const { proposal } = item
  return (
    <div className="flex flex-col gap-6">
      <Part title={t("improve.problem")}>
        <p className="max-w-prose text-sm leading-relaxed">{localize(proposal.problem)}</p>
      </Part>
      <Part title={t("improve.change")}>
        {localize(proposal.change) && <p className="max-w-prose text-sm leading-relaxed">{localize(proposal.change)}</p>}
        <Edits edits={proposal.edits} />
      </Part>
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
