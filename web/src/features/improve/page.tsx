import { useCallback, useEffect, useId, useRef, useState } from "react"
import { cn } from "cn"
import { SparklesIcon } from "lucide-react"
import { toast } from "sonner"

import { Page } from "@/components/page"
import { SpendButton } from "@/components/spend-button"
import { ReviewCard } from "@/features/improve/card"
import { History } from "@/features/improve/history"
import { Kind, changedParts, createdOf, titleOf } from "@/features/improve/proposal"
import type { Item } from "@/features/improve/proposal"
import { usePolling } from "@/hooks/use-polling"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { cost, timeAgo } from "@/lib/format"
import type { Improvements } from "@/lib/types"

/** What stands where the card would, when nothing waits: where proposals come from. It takes the focus when the last one was just answered. */
function Empty({ focus }: { focus: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus) heading.current?.focus()
  }, [focus])
  return (
    <div className="flex flex-col gap-1.5 border border-dashed px-5 py-8">
      <h2 ref={heading} tabIndex={-1} className="font-sans text-base tracking-normal outline-none">
        {t("improve.none")}
      </h2>
      <p className="max-w-prose text-sm text-muted-foreground">{t("improve.noneHint")}</p>
    </div>
  )
}

/**
 * Self improvement: what the tasks left behind turns into proposals, for the repositories' recipes and for the
 * definition, and the operator approves or rejects each. One is decided at a time: it has the page, the others
 * wait in a short list under it, and answering it brings up the next.
 */
export function ImprovePage() {
  const position = useId()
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
  // The one being read is held by its key, so that a proposal arriving ahead of it does not take its place; its
  // place in the queue is kept for when it is answered and leaves, and the next one moves up into it.
  const [chosen, setChosen] = useState<string>()
  const [place, setPlace] = useState(0)
  // Whether the operator has moved through the queue here: only then does what comes in take the focus.
  const [moved, setMoved] = useState(false)
  const found = items.findIndex(item => item.key === chosen)
  const index = found >= 0 ? found : Math.min(place, items.length - 1)
  const item = items.at(index)
  if (found >= 0 && found !== place) setPlace(found)
  else if (found < 0 && item) setChosen(item.key)
  const choose = (next: number) => {
    setMoved(true)
    setPlace(next)
    setChosen(items[next].key)
  }
  const others = items.map((entry, at) => ({ entry, at })).filter(({ at }) => at !== index)
  const upNext = [...others.filter(({ at }) => at > index), ...others.filter(({ at }) => at < index)]

  const decided = data?.proposals.filter(proposal => proposal.status !== "proposed") ?? []
  const answered = data?.answered ?? []
  const look = data?.look
  const note = look?.note && localize(look.note)
  const outcome =
    !look || running ? "" : look.error ? localize(look.error) : `${t("improve.found", { count: look.found ?? 0 })}${look.cost ? ` · ${cost(look.cost)}` : ""}`
  return (
    <Page>
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <h1 tabIndex={-1} className="text-3xl">
            {t("improve.title")}
          </h1>
          {item && (
            <p id={position} className="text-sm text-muted-foreground">
              {items.length > 1 ? t("improve.position", { index: index + 1, count: items.length }) : t("improve.positionOne")}
            </p>
          )}
        </div>
        {/* Where in the queue this is, for the eye; the line above says it in words. */}
        {items.length > 1 && (
          <div aria-hidden className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
            {items.map((entry, at) => (
              <div key={entry.key} className={cn("h-1", at === index ? "bg-highlight" : "bg-border")} />
            ))}
          </div>
        )}
        {failed && !data && <p className="text-sm text-destructive">{failed}</p>}
      </div>

      {data &&
        (item ? (
          // Keyed by the proposal, so the next one comes in as a new card and an answer's form does not carry over.
          <ReviewCard
            key={item.key}
            item={item}
            next={items.length > 1}
            position={position}
            focus={moved}
            onDone={() => (setMoved(true), load())}
            onLater={items.length > 1 ? () => choose((index + 1) % items.length) : undefined}
          />
        ) : (
          <Empty focus={moved} />
        ))}

      {upNext.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <h2 className="label">{t("improve.upNext", { count: upNext.length })}</h2>
          <ol role="list" className="flex flex-col divide-y border">
            {upNext.map(({ entry, at }) => (
              <li key={entry.key}>
                <button
                  type="button"
                  onClick={() => choose(at)}
                  className="flex w-full cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 text-left text-sm hover:bg-muted/60"
                >
                  <span className="code-text w-4 shrink-0 text-xs text-muted-foreground">{at + 1}</span>
                  <Kind kind={entry.kind} />
                  <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2">
                    {titleOf(entry)}
                    {entry.kind === "recipe" && changedParts(entry.proposal) && (
                      <span className="text-xs text-muted-foreground">{changedParts(entry.proposal)}</span>
                    )}
                  </span>
                  <span className="text-xs text-muted-foreground">{timeAgo(createdOf(entry))}</span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {data && (
        <>
          <section className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <SpendButton
                label={t("improve.look")}
                icon={<SparklesIcon />}
                confirm={t("improve.lookConfirm")}
                running={running}
                runningLabel={t("improve.looking")}
                disabled={!data.signedIn}
                variant={item ? "outline" : "default"}
                onStart={() => void api.lookForImprovements().then(load, cause => toast.error((cause as Error).message))}
                onStop={() => void api.stopLook().then(load, cause => toast.error((cause as Error).message))}
              />
              <div className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted-foreground">
                <span>
                  {running ? t("improve.lookingNote") : !data.signedIn ? t("improve.signedOut") : look && t("improve.looked", { when: timeAgo(look.at) })}
                </span>
                {/* How the last look came out: it changes when a look ends and not as time passes, so it is the part read out. */}
                <span role="status" className={cn(look?.error && "text-sm text-destructive")}>
                  {outcome}
                </span>
              </div>
            </div>
            {note && !running && <p className="max-w-prose border-l-2 pl-3 text-sm text-muted-foreground">{note}</p>}
            <p className="max-w-prose text-xs text-muted-foreground">
              {t("improve.lookAbout")}{" "}
              <a href={href({ page: "journal" })} className="underline underline-offset-4 hover:text-foreground">
                {t("improve.figures")}
              </a>
            </p>
          </section>

          {decided.length + answered.length > 0 && <History proposals={decided} recipes={answered} onDone={load} />}
        </>
      )}
    </Page>
  )
}
