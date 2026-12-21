import { useId, useState } from "react"
import { cn } from "cn"

import { Input } from "@/components/ui/input"
import { useDefinition } from "@/features/factory/definition/definition"
import { ModelPicker } from "@/features/factory/definition/model"
import { t } from "@/i18n"
import type { ImproveSettings } from "@/lib/types"

/** What a count is turned on with when it was never set here: as the server has it where the definition says nothing. */
const USUAL = { setbacks: 3, finished: 10, effect: 10 }

/**
 * A whole number between two bounds, typed. The field holds what is typed, so that it can be emptied on the way to
 * another number; the setting changes only when what stands there is a number it can be, and the field goes back
 * to the setting when it is left with anything else.
 */
function Count({
  value,
  onChange,
  most,
  disabled,
  ...field
}: { value: number; onChange: (next: number) => void; most: number; disabled?: boolean } & Pick<
  React.ComponentProps<"input">,
  "id" | "aria-label" | "aria-labelledby" | "aria-describedby"
>) {
  const [text, setText] = useState(String(value))
  // A setting that arrives from outside, as when the changes are discarded, replaces what was typed.
  const [arrived, setArrived] = useState(value)
  if (value !== arrived) {
    setArrived(value)
    if (Number(text) !== value) setText(String(value))
  }
  const fits = (typed: string) => /^\d+$/.test(typed) && Number(typed) >= 1 && Number(typed) <= most
  return (
    <Input
      {...field}
      type="text"
      inputMode="numeric"
      autoComplete="off"
      disabled={disabled}
      value={text}
      aria-invalid={fits(text) ? undefined : true}
      onChange={event => {
        const typed = event.target.value.trim()
        setText(typed)
        if (fits(typed)) onChange(Number(typed))
      }}
      onBlur={() => !fits(text) && setText(String(value))}
      className="code-text w-16 shrink-0 text-right tabular-nums"
    />
  )
}

/** One of the things that start a look: whether it does, and after how many. Turned off, it keeps its count for when it is turned on again. */
function Trigger({
  label,
  value,
  usual,
  disabled,
  onChange,
}: {
  label: string
  value: number | null
  usual: number
  disabled: boolean
  onChange: (next: number | null) => void
}) {
  const id = useId()
  const [kept, setKept] = useState(value ?? usual)
  if (value !== null && value !== kept) setKept(value)
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <label className={cn("flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-sm", disabled && "cursor-default text-muted-foreground")}>
        <input
          type="checkbox"
          checked={value !== null}
          disabled={disabled}
          onChange={event => onChange(event.target.checked ? kept : null)}
          className="size-4 shrink-0 cursor-pointer accent-foreground disabled:cursor-default"
        />
        <span id={id}>{label}</span>
      </label>
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        <Count aria-labelledby={id} value={value ?? kept} most={1000} disabled={disabled || value === null} onChange={onChange} />
        {t("definition.improve.tasks")}
      </span>
    </li>
  )
}

/** A setting under its name and what it means, with its field at the end of the line. */
function Row({ title, help, children }: { title: string; help: string; children: (ids: { title: string; help: string }) => React.ReactNode }) {
  const id = useId()
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      <div className="flex min-w-48 flex-1 flex-col gap-0.5">
        <span id={`${id}-title`} className="text-sm">
          {title}
        </span>
        <span id={`${id}-help`} className="text-xs text-muted-foreground">
          {help}
        </span>
      </div>
      {children({ title: `${id}-title`, help: `${id}-help` })}
    </li>
  )
}

/**
 * Self improvement's settings: whether the factory looks at its records by itself, what starts a look, how many it
 * makes in a day, and what a look reads and asks. That a proposal changes nothing until it is approved is said
 * here too, as the one thing that is not a setting.
 */
export function ImprovePanel() {
  const editing = useDefinition()
  const auto = useId()
  if (!editing) return null
  const { draft } = editing
  const improve = draft.improve
  const change = (patch: Partial<ImproveSettings>) => editing.change({ improve: { ...improve, ...patch } })
  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border bg-card px-4 py-4">
        <div className="flex min-w-48 flex-1 flex-col gap-1">
          <label htmlFor={auto} className="cursor-pointer text-base font-medium">
            {t("definition.improve.auto")}
          </label>
          <p id={`${auto}-help`} className="max-w-prose text-xs text-muted-foreground">
            {t("definition.improve.autoHelp")}
          </p>
        </div>
        <input
          id={auto}
          type="checkbox"
          role="switch"
          {...({ switch: "" } as Record<string, string>)}
          checked={improve.auto}
          onChange={event => change({ auto: event.target.checked })}
          aria-describedby={`${auto}-help`}
          className="size-4 shrink-0 cursor-pointer accent-foreground"
        />
      </div>

      <section className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="font-sans text-base font-medium tracking-normal">{t("definition.improve.triggers")}</h2>
          <p className="text-xs text-muted-foreground">{t("definition.improve.triggersHelp")}</p>
        </div>
        <ul role="list" className="flex flex-col divide-y border">
          <Trigger
            label={t("definition.improve.setbacks")}
            value={improve.setbacks}
            usual={USUAL.setbacks}
            disabled={!improve.auto}
            onChange={setbacks => change({ setbacks })}
          />
          <Trigger
            label={t("definition.improve.finished")}
            value={improve.finished}
            usual={USUAL.finished}
            disabled={!improve.auto}
            onChange={finished => change({ finished })}
          />
        </ul>
        {improve.auto && improve.setbacks === null && improve.finished === null && <p className="text-xs">{t("definition.improve.noTriggers")}</p>}
      </section>

      <section className="flex flex-col gap-2.5">
        <h2 className="font-sans text-base font-medium tracking-normal">{t("definition.improve.limits")}</h2>
        <ul role="list" className="flex flex-col divide-y border">
          <Row title={t("definition.improve.daily")} help={t("definition.improve.dailyHelp")}>
            {ids => (
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                {t("definition.improve.dailyBefore")}
                <Count
                  aria-labelledby={ids.title}
                  aria-describedby={ids.help}
                  value={improve.daily}
                  most={24}
                  disabled={!improve.auto}
                  onChange={daily => change({ daily })}
                />
                {t("definition.improve.dailyAfter")}
              </span>
            )}
          </Row>
          <Row title={t("definition.improve.days")} help={t("definition.improve.daysHelp")}>
            {ids => (
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                {t("definition.improve.daysBefore")}
                <Count aria-labelledby={ids.title} aria-describedby={ids.help} value={improve.days} most={90} onChange={days => change({ days })} />
                {t("definition.improve.daysAfter")}
              </span>
            )}
          </Row>
          <li className="px-4 py-3">
            <ModelPicker kind="look" value={improve.model} inherited={draft.model} onChange={model => change({ model })} />
          </li>
        </ul>
      </section>

      <section className="flex flex-col gap-2.5">
        <h2 className="font-sans text-base font-medium tracking-normal">{t("definition.improve.effects")}</h2>
        <ul role="list" className="flex flex-col divide-y border">
          <Row title={t("definition.improve.effect")} help={t("definition.improve.effectHelp")}>
            {ids => (
              <input
                type="checkbox"
                role="switch"
                {...({ switch: "" } as Record<string, string>)}
                checked={improve.effect !== null}
                onChange={event => change({ effect: event.target.checked ? USUAL.effect : null })}
                aria-labelledby={ids.title}
                aria-describedby={ids.help}
                className="size-4 shrink-0 cursor-pointer accent-foreground"
              />
            )}
          </Row>
          <Row title={t("definition.improve.effectAfter")} help={t("definition.improve.effectAfterHelp")}>
            {ids => (
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <Count
                  aria-labelledby={ids.title}
                  aria-describedby={ids.help}
                  value={improve.effect ?? USUAL.effect}
                  most={1000}
                  disabled={improve.effect === null}
                  onChange={effect => change({ effect })}
                />
                {t("definition.improve.tasks")}
              </span>
            )}
          </Row>
        </ul>
      </section>

      <section className="flex flex-col gap-2.5">
        <h2 className="font-sans text-base font-medium tracking-normal">{t("definition.improve.approval")}</h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border px-4 py-3">
          <div className="flex min-w-48 flex-1 flex-col gap-0.5">
            <span className="text-sm">{t("definition.improve.approvalText")}</span>
            <span className="text-xs text-muted-foreground">{t("definition.improve.approvalHelp")}</span>
          </div>
          <span className="label border px-1.5 py-0.5">{t("definition.improve.fixed")}</span>
        </div>
      </section>
    </div>
  )
}
