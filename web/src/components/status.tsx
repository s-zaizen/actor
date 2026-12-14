import { cn } from "cn"

import type { Status } from "@/lib/types"
import { STATUS_LABEL, TONE, toneOf } from "@/lib/status"

/** A task's state as one square, the way the factory figure draws it. */
export function StatusIcon({ status, className }: { status: Status; className?: string }) {
  const tone = toneOf(status)
  return (
    <span role="img" aria-label={STATUS_LABEL[status]} className={cn("size-2.5 shrink-0", TONE[tone].dot, tone === "active" && "animate-pulse", className)} />
  )
}

export function StatusPill({ status, label }: { status: Status; label?: string }) {
  const tone = toneOf(status)
  return (
    <span className={cn("label inline-flex h-6 shrink-0 items-center gap-1.5 px-2", TONE[tone].soft)}>
      {tone === "active" && <span className="size-1.5 animate-pulse bg-brand" />}
      {label ?? STATUS_LABEL[status]}
    </span>
  )
}
