import { useId, useState } from "react"
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Body, Kind, createdOf, titleOf } from "@/features/improve/proposal"
import type { Item } from "@/features/improve/proposal"
import { t } from "@/i18n"
import { api } from "@/lib/api"
import { timeAgo } from "@/lib/format"

/** The answer to the proposal on screen: approve it, or reject it with a word on why (a recipe's correction takes no reason). */
function Answer({ item, onDone }: { item: Item; onDone: () => void }) {
  const id = useId()
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const answer = (send: Promise<unknown>, done: string) => {
    setBusy(true)
    send
      .then(
        () => (toast.success(done), onDone()),
        cause => toast.error((cause as Error).message),
      )
      .finally(() => setBusy(false))
  }
  const approve = () =>
    item.kind === "definition"
      ? answer(api.approveImprovement(item.proposal.id), t("improve.approved"))
      : answer(api.answerProposal(item.proposal.name, true), t("improve.recipe.approved"))
  const reject = () =>
    item.kind === "definition"
      ? answer(api.rejectImprovement(item.proposal.id, note), t("improve.rejected"))
      : answer(api.answerProposal(item.proposal.name, false), t("improve.recipe.rejected"))

  if (rejecting) {
    return (
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={event => {
          event.preventDefault()
          reject()
        }}
      >
        <div className="flex min-w-60 flex-1 flex-col gap-1">
          <label htmlFor={id} className="text-xs text-muted-foreground">
            {t("improve.why")}
          </label>
          <Input id={id} autoFocus value={note} onChange={event => setNote(event.target.value)} />
        </div>
        <Button type="submit" variant="outline" disabled={busy}>
          {t("improve.reject")}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setRejecting(false)}>
          {t("improve.cancel")}
        </Button>
      </form>
    )
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button disabled={busy} onClick={approve}>
        <CheckIcon />
        {t(item.kind === "definition" ? "improve.approve" : "improve.recipe.approve")}
      </Button>
      <Button variant="outline" disabled={busy} onClick={() => (item.kind === "definition" ? setRejecting(true) : reject())}>
        <XIcon />
        {t("improve.reject")}
      </Button>
    </div>
  )
}

/**
 * The proposals that wait, one at a time: the list says what there is, the pane beside it holds the one being
 * read with its answer. Answering one brings up the next, so the queue is worked through without scrolling.
 */
export function Queue({ items, onDone }: { items: Item[]; onDone: () => void }) {
  const [chosen, setChosen] = useState<string>()
  // The place in the list is kept when the chosen one is answered and leaves it: the next one moves up into view.
  const [place, setPlace] = useState(0)
  const found = items.findIndex(item => item.key === chosen)
  const index = found >= 0 ? found : Math.min(place, items.length - 1)
  const item = items[index]
  const choose = (next: number) => {
    setPlace(next)
    setChosen(items[next].key)
  }
  return (
    <div className="@container">
      <div className="grid gap-4 @3xl:grid-cols-[17rem_minmax(0,1fr)] @3xl:items-start">
        <ol role="list" aria-label={t("improve.queue")} className="flex flex-col divide-y border @3xl:sticky @3xl:top-4">
          {items.map((entry, at) => (
            <li key={entry.key}>
              <button
                type="button"
                aria-current={at === index ? "true" : undefined}
                onClick={() => choose(at)}
                // The chosen one is marked by the bar at its start as well as by its ground: not by colour alone.
                className="flex w-full cursor-pointer flex-col gap-1.5 border-l-4 border-l-transparent px-3 py-2.5 text-left hover:bg-muted/60 aria-[current=true]:border-l-foreground aria-[current=true]:bg-card"
              >
                <span className="text-sm leading-snug">{titleOf(entry)}</span>
                <span className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Kind kind={entry.kind} />
                  {entry.kind === "definition" && entry.proposal.tasks.length > 0 && (
                    <span>{t("improve.evidence", { count: entry.proposal.tasks.length })}</span>
                  )}
                  <span className="ml-auto">{timeAgo(createdOf(entry))}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>

        {/* Keyed by the proposal, so a new one comes in as a new pane and an answer's form does not carry over. */}
        <article key={item.key} aria-labelledby="proposal-title" className="proposal-pane flex min-w-0 flex-col border bg-card">
          <header className="flex flex-col gap-2 border-b px-5 py-4">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <Kind kind={item.kind} />
              <span>{timeAgo(createdOf(item))}</span>
              <span className="ml-auto flex items-center gap-1">
                <span aria-live="polite" className="code-text">
                  {t("improve.position", { index: index + 1, count: items.length })}
                </span>
                <Button variant="ghost" size="icon-sm" aria-label={t("improve.previous")} disabled={index === 0} onClick={() => choose(index - 1)}>
                  <ChevronLeftIcon />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label={t("improve.next")} disabled={index === items.length - 1} onClick={() => choose(index + 1)}>
                  <ChevronRightIcon />
                </Button>
              </span>
            </div>
            <h3 id="proposal-title" className="text-lg leading-snug font-medium">
              {titleOf(item)}
            </h3>
          </header>
          <div className="px-5 py-5">
            <Body item={item} />
          </div>
          {/* The answer stays in reach however long the change is. */}
          <footer className="sticky bottom-0 border-t bg-card px-5 py-3">
            <Answer item={item} onDone={onDone} />
          </footer>
        </article>
      </div>
    </div>
  )
}
