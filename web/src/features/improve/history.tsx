import { useState } from "react"
import { cn } from "cn"
import { ChevronRightIcon, Undo2Icon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Body, Kind, ProposedBy } from "@/features/improve/proposal"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { timeAgo } from "@/lib/format"
import type { Improvement, Improvements } from "@/lib/types"

type Answered = Improvements["answered"][number]

const STATE: Record<Exclude<Improvement["status"], "proposed">, string> = {
  approved: "text-added",
  rejected: "text-muted-foreground",
  reverted: "text-muted-foreground",
}

/** A proposal the operator has answered; an approved one can be taken out of the definition again. */
function Decided({ proposal, onDone }: { proposal: Improvement; onDone: () => void }) {
  const [busy, setBusy] = useState(false)
  if (proposal.status === "proposed") return null
  return (
    <li>
      <details className="disclosure group">
        {/* The marker stands right before the label, where the eye already is. */}
        <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 text-sm hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon
            aria-hidden
            className="size-3.5 shrink-0 self-center text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
          <span className={cn("label w-12 shrink-0 normal-case", STATE[proposal.status])}>{t(`improve.status.${proposal.status}`)}</span>
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1">
            {localize(proposal.title)}
            <Kind kind="definition" />
          </span>
          <span className="text-xs text-muted-foreground">{timeAgo(proposal.decided_at ?? proposal.created_at)}</span>
        </summary>
        <div className="flex flex-col gap-5 px-4 pt-2 pb-5 @xl/page:pl-[2.625rem]">
          {proposal.note && <p className="border-l-2 pl-3 text-sm text-muted-foreground">{t("improve.note", { note: proposal.note })}</p>}
          <Body item={{ key: proposal.id, kind: "definition", proposal }} />
          {proposal.status === "approved" && (
            <div>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setBusy(true)
                  api
                    .revertImprovement(proposal.id)
                    .then(
                      () => (toast.success(t("improve.reverted")), onDone()),
                      cause => toast.error((cause as Error).message),
                    )
                    .finally(() => setBusy(false))
                }}
              >
                <Undo2Icon />
                {t("improve.revert")}
              </Button>
            </div>
          )}
        </div>
      </details>
    </li>
  )
}

/** A correction to a repository's recipe the operator has answered. An approved one is the recipe now, and is changed there. */
function AnsweredRecipe({ recipe }: { recipe: Answered }) {
  return (
    <li>
      <details className="disclosure group">
        <summary className="flex cursor-pointer list-none flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 text-sm hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
          <ChevronRightIcon
            aria-hidden
            className="size-3.5 shrink-0 self-center text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
          <span className={cn("label w-12 shrink-0 normal-case", STATE[recipe.answer])}>{t(`improve.status.${recipe.answer}`)}</span>
          <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-1">
            {t("improve.recipe.heading", { name: recipe.name })}
            <Kind kind="recipe" />
          </span>
          <span className="text-xs text-muted-foreground">{timeAgo(recipe.decided_at)}</span>
        </summary>
        <div className="flex flex-col gap-5 px-4 pt-2 pb-5 @xl/page:pl-[2.625rem]">
          <ProposedBy task={recipe.task} title={recipe.title} />
          <Body item={{ key: `recipe:${recipe.decided_at}`, kind: "recipe", proposal: recipe }} />
        </div>
      </details>
    </li>
  )
}

const FILTERS = ["all", "approved", "rejected", "reverted"] as const

/**
 * What was decided, folded away under its heading so that the page stays with the one proposal being decided;
 * opened, it is narrowed to one answer when the operator asks. Approved ones are what the factory runs on now.
 */
export function History({ proposals, recipes, onDone }: { proposals: Improvement[]; recipes: Answered[]; onDone: () => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all")
  // Both kinds in one list, by when each was answered, the newest first.
  const rows = [
    ...proposals.map(proposal => ({ status: proposal.status, at: proposal.decided_at ?? proposal.created_at, proposal })),
    ...recipes.map(recipe => ({ status: recipe.answer, at: recipe.decided_at, recipe })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const count = (status: (typeof FILTERS)[number]) => (status === "all" ? rows.length : rows.filter(row => row.status === status).length)
  const shown = filter === "all" ? rows : rows.filter(row => row.status === filter)
  return (
    <section aria-labelledby="decided-heading" className="flex flex-col gap-1.5">
      <h2 id="decided-heading" className="label">
        {t("improve.decided")}
      </h2>
      {/* The heading stays outside the summary, where a screen reader still finds it as one. */}
      <details>
        <summary className="w-fit cursor-pointer py-1 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
          {t("improve.decidedShow", { count: rows.length })}
        </summary>
        <div className="flex flex-col gap-3 pt-3">
          {/* Buttons that narrow one list, not tabs: there is one panel. */}
          <div role="group" aria-label={t("improve.filter.label")} className="flex flex-wrap gap-1">
            {FILTERS.filter(status => status === "all" || count(status) > 0).map(status => (
              <button
                key={status}
                type="button"
                aria-pressed={filter === status}
                onClick={() => setFilter(status)}
                className="cursor-pointer border px-2 py-1 text-xs text-muted-foreground hover:text-foreground aria-pressed:border-foreground aria-pressed:text-foreground aria-pressed:underline aria-pressed:underline-offset-4"
              >
                {t(`improve.filter.${status}`)} <span className="code-text">{count(status)}</span>
              </button>
            ))}
          </div>
          <ul role="list" className="flex flex-col divide-y border">
            {shown.map(row =>
              "proposal" in row ? (
                <Decided key={row.proposal.id} proposal={row.proposal} onDone={onDone} />
              ) : (
                <AnsweredRecipe key={`recipe:${row.recipe.decided_at}`} recipe={row.recipe} />
              ),
            )}
          </ul>
        </div>
      </details>
    </section>
  )
}
