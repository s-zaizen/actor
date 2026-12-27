import { useCallback, useEffect, useId, useRef, useState } from "react"
import { cn } from "cn"
import { SparklesIcon } from "lucide-react"
import { toast } from "sonner"

import { Page } from "@/components/page"
import { SpendButton } from "@/components/spend-button"
import { openOn } from "@/features/factory/page"
import { ReviewCard } from "@/features/improve/card"
import { Ledger, watched } from "@/features/improve/effects"
import { History } from "@/features/improve/history"
import { useFactory } from "@/hooks/use-factory"
import { usePolling } from "@/hooks/use-polling"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { cost, timeAgo } from "@/lib/format"
import type { Improvements } from "@/lib/types"

/** What stands where the card would, when nothing waits: where proposals come from. It takes the focus when the last one was just answered. */
function Empty({ focus, auto }: { focus: boolean; auto: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus) heading.current?.focus()
  }, [focus])
  return (
    <div className="flex flex-col gap-1.5 border border-dashed px-5 py-8">
      <h2 ref={heading} tabIndex={-1} className="font-sans text-base tracking-normal outline-none">
        {t("improve.none")}
      </h2>
      <p className="max-w-prose text-sm text-muted-foreground">{t(auto ? "improve.noneHint" : "improve.noneHintAsked")}</p>
    </div>
  )
}

/** How far a count is from starting a look: in words, and as a bar for the eye. A count of many tasks is one bar, not a bar a task. */
function Progress({ label, have, need, bar }: { label: string; have: number; need: number; bar: boolean }) {
  const reached = Math.min(have, need)
  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex items-baseline gap-2 text-xs">
        <span className="min-w-0 flex-1 text-muted-foreground">{label}</span>
        <span className="code-text tabular-nums">{t("improve.auto.progress", { have: reached, need })}</span>
      </p>
      {bar &&
        (need <= 12 ? (
          <div aria-hidden className="grid gap-1" style={{ gridTemplateColumns: `repeat(${need}, minmax(0, 1fr))` }}>
            {Array.from({ length: need }, (_, at) => (
              <div key={at} className={cn("h-1", at < reached ? "bg-foreground" : "bg-border")} />
            ))}
          </div>
        ) : (
          <div aria-hidden className="h-1 bg-border">
            <div className="h-full bg-foreground" style={{ width: `${(reached / need) * 100}%` }} />
          </div>
        ))}
    </div>
  )
}

/**
 * Where the factory stands with making proposals by itself: whether it does, how the last look went, and how much
 * has come of what starts the next. The settings are a tab of the factory's settings.
 */
function Standing({ auto, look, running }: { auto: Improvements["auto"]; look: Improvements["look"]; running: boolean }) {
  const counts = [
    auto.setbacks && { key: "setbacks", label: t("improve.auto.setbacks"), ...auto.setbacks },
    auto.finished && { key: "finished", label: t("improve.auto.finished"), ...auto.finished },
  ].filter(count => count !== null)
  const waits = auto.on && counts.length > 0
  // A look at one repository's instructions makes its change at once: there is no proposal to count.
  const came = !look?.cause?.repo
    ? t("improve.found", { count: look?.found ?? 0 })
    : t(look.found ? "improve.own.changed" : "improve.own.nothing", { repo: look.cause.repo })
  const outcome = !look || running ? "" : look.error ? localize(look.error) : `${came}${look.cost ? ` · ${cost(look.cost)}` : ""}`
  return (
    <section className="flex flex-wrap items-center gap-x-6 gap-y-3 border bg-card px-4 py-3">
      <div className="flex min-w-56 flex-1 flex-col gap-0.5">
        <h2 className="flex items-center gap-2 font-sans text-sm font-medium tracking-normal">
          <span aria-hidden className={cn("size-1.5 shrink-0", waits ? "bg-added" : "border border-foreground/40")} />
          {t(waits ? "improve.auto.on" : "improve.auto.off")}
        </h2>
        {!waits && <p className="text-xs text-muted-foreground">{t(auto.on ? "improve.auto.noTriggers" : "improve.auto.offNote")}</p>}
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {look && !running && <span>{t(look.cause ? "improve.lookedByItself" : "improve.looked", { when: timeAgo(look.at) })}</span>}
          {/* How the last look came out: it changes when a look ends and not as time passes, so it is the part read out. */}
          <span role="status" className={cn(look?.error && "text-destructive")}>
            {outcome}
          </span>
        </p>
        {/* Where the factory carries goals through, it changes the instructions itself and asks nobody. */}
        {auto.on && auto.repositories.length > 0 && (
          <p className="text-xs text-pretty text-muted-foreground">
            {t("improve.own.standing", {
              repos: auto.repositories.map(({ repo, watching }) => (watching ? t("improve.own.watching", { repo }) : repo)).join(t("definition.listSeparator")),
            })}
          </p>
        )}
      </div>
      {waits && (
        <div className="flex w-72 max-w-full flex-col gap-2">
          <p className="label">{t("improve.auto.next")}</p>
          {counts.map((count, at) => (
            <Progress
              key={count.key}
              label={at === 0 ? count.label : `${t("improve.auto.or")} ${count.label}`}
              have={count.have}
              need={count.need}
              bar={at === 0}
            />
          ))}
          {auto.spent && <p className="text-xs text-muted-foreground">{t("improve.auto.spent")}</p>}
        </div>
      )}
      <a
        href={href({ page: "factory" })}
        onClick={() => openOn("improve")}
        className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
      >
        {t("improve.auto.settings")}
      </a>
    </section>
  )
}

/**
 * Self improvement: the factory improving itself. What the tasks left behind is read for changes to the
 * definition, which every repository's tasks run on, and the operator approves or rejects each. One is decided
 * at a time: it has the page, the others wait in a short list under it, and answering it brings up the next.
 * Under them is where a look at the records is asked for, and how the last one came out.
 */
export function ImprovePage() {
  const position = useId()
  const [data, setData] = useState<Improvements>()
  const [failed, setFailed] = useState<string>()
  const { refreshProposals, refreshConfig } = useFactory()
  const load = useCallback(() => {
    api.improvements().then(
      next => (setData(next), setFailed(undefined)),
      cause => setFailed((cause as Error).message),
    )
    // The navigation counts what waits here: an answer given on this page shows there at once.
    refreshProposals()
  }, [refreshProposals])
  // An approval or a taking out rewrites the definition on the server. The settings hold the one they read when the
  // page opened, and saving anything there would write that old one back over the change.
  const answered = useCallback(() => {
    load()
    refreshConfig()
  }, [load, refreshConfig])
  const running = Boolean(data?.look?.running)
  usePolling(load, running ? 3000 : 15000)

  const items = (data?.proposals ?? []).filter(proposal => proposal.status === "proposed")
  // The one being read is held by its id, so that a proposal arriving ahead of it does not take its place; its
  // place in the queue is kept for when it is answered and leaves, and the next one moves up into it.
  const [chosen, setChosen] = useState<string>()
  const [place, setPlace] = useState(0)
  // Whether the operator has moved through the queue here: only then does what comes in take the focus.
  const [moved, setMoved] = useState(false)
  const found = items.findIndex(item => item.id === chosen)
  const index = found >= 0 ? found : Math.min(place, items.length - 1)
  const item = items.at(index)
  if (found >= 0 && found !== place) setPlace(found)
  else if (found < 0 && item) setChosen(item.id)
  const choose = (next: number) => {
    setMoved(true)
    setPlace(next)
    setChosen(items[next].id)
  }
  const others = items.map((entry, at) => ({ entry, at })).filter(({ at }) => at !== index)
  const upNext = [...others.filter(({ at }) => at > index), ...others.filter(({ at }) => at < index)]

  // The approved changes still watched have a list of their own; what was decided is the rest.
  const decided = data?.proposals.filter(proposal => proposal.status !== "proposed" && !watched(proposal)) ?? []
  const look = data?.look
  const note = look?.note && localize(look.note)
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
              <div key={entry.id} className={cn("h-1", at === index ? "bg-highlight" : "bg-border")} />
            ))}
          </div>
        )}
        {failed && !data && <p className="text-sm text-destructive">{failed}</p>}
      </div>

      {data && <Standing auto={data.auto} look={data.look} running={running} />}

      {data &&
        (item ? (
          // Keyed by the proposal, so the next one comes in as a new card and an answer's form does not carry over.
          <ReviewCard
            key={item.id}
            proposal={item}
            next={items.length > 1}
            position={position}
            focus={moved}
            judgedAfter={data.auto.effect}
            onDone={() => (setMoved(true), answered())}
            onLater={items.length > 1 ? () => choose((index + 1) % items.length) : undefined}
          />
        ) : (
          <Empty focus={moved} auto={data.auto.on} />
        ))}

      {upNext.length > 0 && (
        <section className="flex flex-col gap-2.5">
          <h2 className="label">{t("improve.upNext", { count: upNext.length })}</h2>
          <ol role="list" className="flex flex-col divide-y border">
            {upNext.map(({ entry, at }) => (
              <li key={entry.id}>
                <button
                  type="button"
                  onClick={() => choose(at)}
                  className="flex w-full cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5 text-left text-sm hover:bg-muted/60"
                >
                  <span className="code-text w-4 shrink-0 text-xs text-muted-foreground">{at + 1}</span>
                  <span className="min-w-0 flex-1">{localize(entry.title)}</span>
                  <span className="text-xs text-muted-foreground">{timeAgo(entry.created_at)}</span>
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {data && <Ledger proposals={data.proposals} onDone={answered} />}

      {data && (
        <>
          <section className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <SpendButton
                label={t("improve.look")}
                icon={<SparklesIcon />}
                confirm={t("improve.lookConfirm", { days: data.auto.days })}
                running={running}
                runningLabel={t("improve.looking")}
                disabled={!data.signedIn}
                variant={item ? "outline" : "default"}
                onStart={() => void api.lookForImprovements().then(load, cause => toast.error((cause as Error).message))}
                onStop={() => void api.stopLook().then(load, cause => toast.error((cause as Error).message))}
              />
              <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                {running ? t("improve.lookingNote") : !data.signedIn ? t("improve.signedOut") : null}
              </p>
            </div>
            {note && !running && <p className="max-w-prose border-l-2 pl-3 text-sm text-muted-foreground">{note}</p>}
            <p className="max-w-prose text-xs text-muted-foreground">
              {t("improve.lookAbout", { days: data.auto.days })}{" "}
              <a href={href({ page: "journal" })} className="underline underline-offset-4 hover:text-foreground">
                {t("improve.figures")}
              </a>
            </p>
          </section>

          {decided.length > 0 && <History proposals={decided} onDone={answered} />}
        </>
      )}
    </Page>
  )
}
