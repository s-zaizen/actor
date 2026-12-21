import { useEffect, useId, useRef, useState } from "react"
import { CheckIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { metricName } from "@/features/improve/effects"
import { Body } from "@/features/improve/proposal"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { timeAgo } from "@/lib/format"
import type { Improvement } from "@/lib/types"

/**
 * The answer to the proposal on the card: approve it, reject it with a word on why, or leave it for later. The
 * buttons read the same for every proposal, so each is tied to the card's heading (`about`).
 */
function Answer({ proposal, about, next, onDone, onLater }: { proposal: Improvement; about: string; next: boolean; onDone: () => void; onLater?: () => void }) {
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

  if (rejecting) {
    return (
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={event => {
          event.preventDefault()
          answer(api.rejectImprovement(proposal.id, note), t("improve.rejected"))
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
        <Button variant="outline" disabled={busy} aria-describedby={about} onClick={() => setRejecting(true)}>
          <XIcon />
          {t("improve.reject")}
        </Button>
        <Button disabled={busy} aria-describedby={about} onClick={() => answer(api.approveImprovement(proposal.id), t("improve.approved"))}>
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
  proposal,
  next,
  position,
  focus,
  judgedAfter,
  onDone,
  onLater,
}: {
  proposal: Improvement
  next: boolean
  position: string
  focus: boolean
  /** After how many tasks an approved change is judged; null where none is. */
  judgedAfter: number | null
  onDone: () => void
  onLater?: () => void
}) {
  const title = useId()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus) heading.current?.focus()
  }, [focus])
  return (
    <article className="@container flex flex-col gap-5 border bg-card p-5 @xl/page:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        {/* A sentence, so in the face of running text; and a place the focus is put, not a control. */}
        <h2 ref={heading} id={title} tabIndex={-1} aria-describedby={position} className="font-sans text-xl leading-snug tracking-normal outline-none">
          {localize(proposal.title)}
        </h2>
        <span className="text-xs text-muted-foreground">{timeAgo(proposal.created_at)}</span>
      </div>
      {/* Made without being asked for: what had come that had the factory make it. */}
      {proposal.cause && (
        <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-sm text-muted-foreground">
          <span className="label border px-1.5 py-0.5 text-foreground">{t("improve.auto.cause")}</span>
          {t(proposal.cause.kind === "setbacks" ? "improve.auto.causeSetbacks" : "improve.auto.causeFinished", { count: proposal.cause.count })}
        </p>
      )}
      <Body proposal={proposal} />
      {/* What the change will be judged by once it is approved: said before the operator approves it. */}
      {proposal.measure && (
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border border-foreground/30 px-3.5 py-3">
          <span className="label text-foreground">{t("improve.effect.measure")}</span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm">{t("improve.effect.lower", { metric: metricName(proposal.measure) })}</span>
            <span className="text-xs text-muted-foreground">
              {judgedAfter === null ? t("improve.effect.measureOff") : t("improve.effect.measureNote", { count: judgedAfter })}
            </span>
          </div>
        </div>
      )}
      <p className="max-w-prose text-sm text-muted-foreground">{t("improve.approving")}</p>
      <footer className="border-t pt-5">
        <Answer proposal={proposal} about={title} next={next} onDone={onDone} onLater={onLater} />
      </footer>
    </article>
  )
}
