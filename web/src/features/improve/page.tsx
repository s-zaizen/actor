import { useCallback, useState } from "react"
import { cn } from "cn"
import { SparklesIcon } from "lucide-react"
import { toast } from "sonner"

import { Page } from "@/components/page"
import { SpendButton } from "@/components/spend-button"
import { History } from "@/features/improve/history"
import type { Item } from "@/features/improve/proposal"
import { Queue } from "@/features/improve/queue"
import { usePolling } from "@/hooks/use-polling"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { cost, timeAgo } from "@/lib/format"
import type { Improvements } from "@/lib/types"

/** One figure of the loop, with what it counts. */
function Figure({ value, label, strong }: { value: number; label: string; strong?: boolean }) {
  return (
    <div className="flex flex-col gap-1 px-4 py-3">
      <dt className="label">{label}</dt>
      <dd className={cn("code-text text-2xl", !strong && "text-muted-foreground")}>{value}</dd>
    </div>
  )
}

/** Self improvement: Claude Code reads the tasks' records and proposes changes; the operator works through them and approves or rejects each. */
export function ImprovePage() {
  const [data, setData] = useState<Improvements>()
  const [failed, setFailed] = useState<string>()
  const load = useCallback(() => {
    api.improvements().then(
      next => (setData(next), setFailed(undefined)),
      cause => setFailed((cause as Error).message),
    )
  }, [])
  const running = Boolean(data?.look?.running)
  usePolling(load, running ? 3000 : 15000)

  const items: Item[] = [
    ...(data?.recipes ?? []).map(proposal => ({ key: `recipe:${proposal.name}`, kind: "recipe" as const, proposal })),
    ...(data?.proposals ?? [])
      .filter(proposal => proposal.status === "proposed")
      .map(proposal => ({ key: proposal.id, kind: "definition" as const, proposal })),
  ]
  const decided = data?.proposals.filter(proposal => proposal.status !== "proposed") ?? []
  const answered = data?.answered ?? []
  const counted = (answer: "approved" | "rejected") =>
    decided.filter(proposal => proposal.status === answer).length + answered.filter(recipe => recipe.answer === answer).length
  const look = data?.look
  return (
    <Page wide>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <h1 tabIndex={-1} className="text-3xl">
            {t("improve.title")}
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">{t("improve.lead")}</p>
        </div>
        {data && (
          <dl className="grid grid-cols-3 divide-x border @xl/page:max-w-xl">
            <Figure strong={items.length > 0} value={items.length} label={t("improve.stats.waiting")} />
            <Figure value={counted("approved")} label={t("improve.stats.applied")} />
            <Figure value={counted("rejected")} label={t("improve.stats.rejected")} />
          </dl>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <SpendButton
            label={t("improve.look")}
            icon={<SparklesIcon />}
            confirm={t("improve.lookConfirm")}
            running={running}
            runningLabel={t("improve.looking")}
            disabled={!data || !data.signedIn}
            variant={items.length ? "outline" : "default"}
            onStart={() => void api.lookForImprovements().then(load, cause => toast.error((cause as Error).message))}
            onStop={() => void api.stopLook().then(load, cause => toast.error((cause as Error).message))}
          />
          <p role="status" className="min-w-0 flex-1 text-xs text-muted-foreground">
            {running
              ? t("improve.lookingNote")
              : data && !data.signedIn
                ? t("improve.signedOut")
                : look && !look.error
                  ? t("improve.looked", { when: timeAgo(look.at), count: look.found ?? 0 }) + (look.cost ? ` · ${cost(look.cost)}` : "")
                  : t("improve.lookNote")}
          </p>
        </div>
        {look?.error && !running && <p className="text-sm text-destructive">{localize(look.error)}</p>}
        {look?.note && !running && localize(look.note) && <p className="max-w-prose border-l-2 pl-3 text-sm text-muted-foreground">{localize(look.note)}</p>}
        {failed && !data && <p className="text-sm text-destructive">{failed}</p>}
      </div>

      <section aria-labelledby="waiting-heading" className="flex flex-col gap-3">
        <h2 id="waiting-heading" className="text-lg">
          {t("improve.waiting", { count: items.length })}
        </h2>
        {items.length ? (
          <Queue items={items} onDone={load} />
        ) : (
          data && (
            <div className="flex flex-col gap-1 border border-dashed px-5 py-8 text-sm">
              <p>{t("improve.none")}</p>
              <p className="max-w-prose text-muted-foreground">{t("improve.noneHint")}</p>
            </div>
          )
        )}
      </section>

      {decided.length + answered.length > 0 && <History proposals={decided} recipes={answered} onDone={load} />}

      <p className="text-xs text-muted-foreground">
        <a href={href({ page: "journal" })} className="underline underline-offset-4 hover:text-foreground">
          {t("improve.figures")}
        </a>
      </p>
    </Page>
  )
}
