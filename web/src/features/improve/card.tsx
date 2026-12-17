import { useEffect, useId, useRef, useState } from "react"
import { CheckIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Body, Kind, ProposedBy, createdOf, untouched } from "@/features/improve/proposal"
import type { Item } from "@/features/improve/proposal"
import { changeHeading } from "@/features/improve/recipe-changes"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { timeAgo } from "@/lib/format"

/**
 * The answer to the proposal on the card: approve it, reject it with a word on why (a recipe's correction takes
 * no reason), or leave it for later. The buttons read the same for every proposal, so each is tied to the card's
 * heading (`about`).
 */
function Answer({ item, about, next, onDone, onLater }: { item: Item; about: string; next: boolean; onDone: () => void; onLater?: () => void }) {
  const id = useId()
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  // Once answered, the card gives way to the next: it stays busy until then, so that an answer is not given twice.
  const answer = (send: Promise<unknown>, done: string) => {
    setBusy(true)
    send.then(
      () => (toast.success(done), onDone()),
      cause => (toast.error((cause as Error).message), setBusy(false)),
    )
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
        <Button type="submit" variant="outline" disabled={busy} aria-describedby={about}>
          {t("improve.reject")}
        </Button>
        <Button type="button" variant="ghost" disabled={busy} onClick={() => setRejecting(false)}>
          {t("improve.cancel")}
        </Button>
      </form>
    )
  }
  // The two answers stand together at the end, where the eye ends the card; passing it over stands apart.
  return (
    <div className="flex flex-wrap items-center gap-3">
      {onLater && (
        <Button variant="ghost" disabled={busy} onClick={onLater}>
          {t("improve.later")}
        </Button>
      )}
      <div className="ms-auto flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={busy} aria-describedby={about} onClick={() => (item.kind === "definition" ? setRejecting(true) : reject())}>
          <XIcon />
          {t("improve.reject")}
        </Button>
        <Button disabled={busy} aria-describedby={about} onClick={approve}>
          <CheckIcon />
          {t(next ? "improve.approveNext" : "improve.approve")}
        </Button>
      </div>
    </div>
  )
}

/**
 * The one proposal being decided, whole: what is asked, in a sentence; why; what is there now beside what would
 * be there; what approving does; and the answer. It is the container its parts measure. `position` names the
 * text that says where in the queue this is, and `focus` is set when the card comes in place of another the
 * operator answered or passed over: the reading then goes on at its heading.
 */
export function ReviewCard({
  item,
  next,
  position,
  focus,
  onDone,
  onLater,
}: {
  item: Item
  next: boolean
  position: string
  focus: boolean
  onDone: () => void
  onLater?: () => void
}) {
  const title = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus) heading.current?.focus()
  }, [focus])
  const rest = item.kind === "recipe" ? untouched(item.proposal) : ""
  return (
    <article className="@container flex flex-col gap-5 border bg-card p-5 @xl/page:p-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex min-w-0 items-center gap-2.5">
          <Kind kind={item.kind} />
          {item.kind === "recipe" && <span className="code-text truncate text-sm text-muted-foreground">{item.proposal.name}</span>}
        </div>
        <span className="text-xs text-muted-foreground">{timeAgo(createdOf(item))}</span>
      </div>
      <div className="flex flex-col gap-2">
        {/* A sentence, so in the face of running text; and a place the focus is put, not a control. */}
        <h2 ref={heading} id={title} tabIndex={-1} aria-describedby={position} className="font-sans text-xl leading-snug tracking-normal outline-none">
          {item.kind === "definition" ? localize(item.proposal.title) : changeHeading(item.proposal.name, item.proposal.current, item.proposal.recipe)}
        </h2>
        {item.kind === "recipe" && <ProposedBy task={item.proposal.task} title={item.proposal.title} />}
      </div>
      <Body item={item} />
      <p className="max-w-prose text-sm text-muted-foreground">
        {item.kind === "definition"
          ? t("improve.definition.effect")
          : rest
            ? t("improve.recipe.effectRest", { name: item.proposal.name, parts: rest })
            : t("improve.recipe.effect", { name: item.proposal.name })}
      </p>
      <footer className="border-t pt-5">
        <Answer item={item} about={title} next={next} onDone={onDone} onLater={onLater} />
      </footer>
    </article>
  )
}
