import { useState } from "react"
import { cn } from "cn"
import { ChevronRightIcon, Undo2Icon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Body } from "@/features/improve/proposal"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { timeAgo } from "@/lib/format"
import type { Improvement } from "@/lib/types"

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
          <span className="min-w-0 flex-1">{localize(proposal.title)}</span>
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

const FILTERS = ["all", "approved", "rejected", "reverted"] as const

/** What was decided, narrowed to one answer when the operator asks: approved ones are what the definition runs on now. */
export function History({ proposals, onDone }: { proposals: Improvement[]; onDone: () => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all")
  const count = (status: (typeof FILTERS)[number]) => (status === "all" ? proposals.length : proposals.filter(proposal => proposal.status === status).length)
  const shown = filter === "all" ? proposals : proposals.filter(proposal => proposal.status === filter)
  return (
    <section aria-labelledby="decided-heading" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 id="decided-heading" className="text-lg">
          {t("improve.decided")}
        </h2>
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
      </div>
      <ul role="list" className="flex flex-col divide-y border">
        {shown.map(proposal => (
          <Decided key={proposal.id} proposal={proposal} onDone={onDone} />
        ))}
      </ul>
    </section>
  )
}
