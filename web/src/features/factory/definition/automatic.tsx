import { useId, useState } from "react"

import { Input } from "@/components/ui/input"
import { Part } from "@/features/factory/settings"
import { t } from "@/i18n"
import { LIMITS } from "@/lib/types"
import type { AutomaticSettings, Limit } from "@/lib/types"

/**
 * A number between two bounds, typed. The field holds what is typed, so that it can be emptied on the way to
 * another number; the setting changes only when what stands there is a number it can be. Left with anything
 * else, the field and the setting go back to what they were when it was entered: a number too large would
 * otherwise leave its first digits behind as the setting ("2000" over 1000 as 200).
 */
function Amount({
  value,
  onChange,
  most,
  whole,
  disabled,
  ...field
}: { value: number; onChange: (next: number) => void; most: number; whole: boolean; disabled?: boolean } & Pick<
  React.ComponentProps<"input">,
  "id" | "aria-label" | "aria-labelledby" | "aria-describedby"
>) {
  const [text, setText] = useState(String(value))
  // A setting that arrives from outside, as when the changes are discarded, replaces what was typed.
  const [arrived, setArrived] = useState(value)
  // The setting as it was when the field was entered, or as it last arrived from outside.
  const [entered, setEntered] = useState(value)
  if (value !== arrived) {
    setArrived(value)
    if (Number(text) !== value) {
      setText(String(value))
      setEntered(value)
    }
  }
  const fits = (typed: string) => (whole ? /^\d+$/ : /^\d+(\.\d+)?$/).test(typed) && Number(typed) > 0 && Number(typed) <= most
  return (
    <Input
      {...field}
      type="text"
      inputMode={whole ? "numeric" : "decimal"}
      autoComplete="off"
      disabled={disabled}
      value={text}
      aria-invalid={fits(text) ? undefined : true}
      onChange={event => {
        const typed = event.target.value.trim()
        setText(typed)
        if (fits(typed)) onChange(Number(typed))
      }}
      onFocus={() => setEntered(value)}
      onBlur={() => {
        if (fits(text)) return
        setText(String(entered))
        if (entered !== value) onChange(entered)
      }}
      className="code-text w-20 shrink-0 text-right tabular-nums"
    />
  )
}

/**
 * The settings of the goals the factory carries through by itself: the amounts at which one stops, and how many
 * of its tasks are at work at once.
 */
export function AutomaticParts({ settings, onChange }: { settings: AutomaticSettings; onChange: (next: AutomaticSettings) => void }) {
  const id = useId()
  const change = (patch: Partial<AutomaticSettings>) => onChange({ ...settings, ...patch })
  return (
    <>
      <Part>
        <p className="label">{t("definition.automatic.heading")}</p>
        <p className="text-xs text-pretty text-muted-foreground">{t("definition.automatic.about")}</p>
      </Part>
      <Part>
        <fieldset className="flex min-w-0 flex-col gap-2.5">
          <legend className="label mb-2.5">{t("definition.automatic.limits")}</legend>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-3">
            {(Object.keys(LIMITS) as Limit[]).map(name => (
              <div key={name} className="flex flex-col gap-1">
                <label htmlFor={`${id}-${name}`} className="text-xs">
                  {t(`definition.automatic.limit.${name}`)}
                </label>
                <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Amount
                    id={`${id}-${name}`}
                    value={settings.limits[name]}
                    most={LIMITS[name].most}
                    whole={LIMITS[name].whole}
                    onChange={amount => change({ limits: { ...settings.limits, [name]: amount } })}
                  />
                  {t(`definition.automatic.unit.${name}`)}
                </span>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t("definition.automatic.limitsHelp")}</p>
        </fieldset>
      </Part>
    </>
  )
}
