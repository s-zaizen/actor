import { useState } from "react"
import type { ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { t } from "@/i18n"

/**
 * A button for work that spends the model allowance and runs for minutes. One press does not start it: the
 * button gives way, in its place, to what it will cost and a second button that does. While the work runs
 * it is the button that stops it.
 */
export function SpendButton({
  label,
  icon,
  confirm,
  running,
  runningLabel,
  disabled,
  variant = "outline",
  onStart,
  onStop,
}: {
  label: string
  icon?: ReactNode
  /** What starting means, said before it starts: how much is read, that it spends the allowance. */
  confirm: string
  running: boolean
  runningLabel: string
  disabled?: boolean
  variant?: "default" | "outline"
  onStart: () => void
  onStop: () => void
}) {
  const [asking, setAsking] = useState(false)
  if (running) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span role="status" className="text-sm">
          {runningLabel}
        </span>
        <Button variant="outline" size="sm" onClick={onStop}>
          {t("common.spend.stop")}
        </Button>
      </div>
    )
  }
  if (asking) {
    return (
      <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2 border bg-highlight/20 px-3 py-2">
        <span className="text-sm">{confirm}</span>
        <Button
          size="sm"
          autoFocus
          onClick={() => {
            setAsking(false)
            onStart()
          }}
        >
          {t("common.spend.start")}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
          {t("common.spend.cancel")}
        </Button>
      </div>
    )
  }
  return (
    <Button variant={variant} disabled={disabled} onClick={() => setAsking(true)}>
      {icon}
      {label}
    </Button>
  )
}
