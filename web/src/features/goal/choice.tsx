/**
 * One of a few ways to see the same thing, chosen in place: the browser's own radio buttons, drawn as one strip.
 * The arrow keys move within it and Tab passes it as one, as with any group of radio buttons; the one chosen is
 * filled, so it is told from the others by more than its colour.
 */
export function Choice<Value extends string>({
  name,
  legend,
  value,
  options,
  onChange,
}: {
  /** The group's name, which no other group on the page shares. */
  name: string
  /** What is being chosen, for a screen reader: the strip shows only the choices. */
  legend: string
  value: Value
  options: { value: Value; label: string; disabled?: boolean }[]
  onChange: (value: Value) => void
}) {
  return (
    <fieldset className="inline-flex min-w-0 border">
      <legend className="sr-only">{legend}</legend>
      {options.map(option => (
        <label
          key={option.value}
          className="relative cursor-pointer px-2 py-0.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums not-first:border-l has-checked:bg-foreground has-checked:text-background has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-ring has-disabled:cursor-default has-disabled:opacity-50 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
        >
          <input
            type="radio"
            name={name}
            checked={option.value === value}
            disabled={option.disabled}
            onChange={() => onChange(option.value)}
            className="absolute size-px opacity-0"
          />
          {option.label}
        </label>
      ))}
    </fieldset>
  )
}
