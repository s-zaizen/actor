import { useId, useState } from "react"
import { cn } from "cn"
import { ClipboardPasteIcon, EyeIcon, EyeOffIcon, PlusIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { t } from "@/i18n"
import { api } from "@/lib/api"
import { parseEnv } from "@/lib/recipe"
import type { Recipe } from "@/lib/types"
import { ACTION } from "@/features/factory/settings"

const MONO = "font-mono text-xs md:text-xs"

/** A field for a value that is not shown as it is typed, with a button that shows it. */
function Secret({ className, ...props }: React.ComponentProps<typeof Input>) {
  const [shown, setShown] = useState(false)
  return (
    <div className={cn("flex min-w-0 items-center gap-1", className)}>
      <Input
        {...props}
        type={shown ? "text" : "password"}
        autoComplete="off"
        spellCheck={false}
        autoCapitalize="none"
        autoCorrect="off"
        className={cn("h-7 min-w-0 flex-1", MONO)}
      />
      <Button type="button" size="icon-sm" variant="ghost" aria-pressed={shown} aria-label={t("definition.variables.show")} onClick={() => setShown(!shown)}>
        {shown ? <EyeOffIcon /> : <EyeIcon />}
      </Button>
    </div>
  )
}

/** One variable of a repository: whether it is set, and the ways to set, replace or remove it. The value itself is never shown. */
function Variable({
  repository,
  name,
  description,
  required,
  set,
  onChanged,
}: {
  repository: string
  name: string
  description?: string
  required?: boolean
  set: boolean
  onChanged: () => void
}) {
  const id = useId()
  const [doing, setDoing] = useState<"entering" | "removing">()
  const [value, setValue] = useState("")
  const [error, setError] = useState<string>()
  const save = (next: string) =>
    api.setEnv(repository, name, next).then(
      () => (setValue(""), setError(undefined), setDoing(undefined), onChanged()),
      cause => setError((cause as Error).message),
    )
  const state = set ? "set" : required ? "needed" : "unset"
  return (
    <li className="flex flex-col gap-2 py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono text-xs break-all">{name}</span>
            {/* The state in words as well as in the mark's shape and colour. */}
            <span
              className={cn(
                "flex shrink-0 items-center gap-1 px-1 text-[0.6875rem] leading-4",
                state === "needed" ? "bg-highlight text-highlight-foreground" : "text-muted-foreground",
              )}
            >
              <span aria-hidden className={cn("size-2", state === "set" ? "bg-added" : "border border-current")} />
              {t(`definition.variables.state.${state}`)}
            </span>
          </div>
          {description && <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>}
        </div>
        {!doing && (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              size="sm"
              className={ACTION}
              variant={state === "needed" ? "default" : "outline"}
              aria-label={t(set ? "definition.variables.replaceNamed" : "definition.variables.enterNamed", { name })}
              onClick={() => setDoing("entering")}
            >
              {t(set ? "definition.variables.replace" : "definition.variables.enter")}
            </Button>
            {set ? (
              <Button
                type="button"
                size="icon-sm"
                variant="ghost"
                aria-label={t("definition.variables.clear", { name })}
                onClick={() => setDoing("removing")}
                className="text-muted-foreground"
              >
                <XIcon />
              </Button>
            ) : (
              // Room for the ×, so that every line's buttons stand in one column.
              <span aria-hidden className="size-7 shrink-0" />
            )}
          </div>
        )}
      </div>
      {doing === "entering" && (
        <form
          className="flex flex-col gap-1"
          onSubmit={event => {
            event.preventDefault()
            if (!value) return setError(t("definition.variables.valueRequired"))
            void save(value)
          }}
        >
          <label htmlFor={id} className="text-xs">
            {t(set ? "definition.variables.newValue" : "definition.variables.value")}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Secret
              id={id}
              autoFocus
              value={value}
              onChange={event => (setValue(event.target.value), setError(undefined))}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-error` : undefined}
              className="min-w-48 flex-1"
            />
            <Button type="submit" size="sm" className={ACTION}>
              {t("definition.variables.save")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => (setDoing(undefined), setValue(""), setError(undefined))} className="h-8">
              {t("definition.editor.cancel")}
            </Button>
          </div>
        </form>
      )}
      {doing === "removing" && (
        <div className="flex flex-wrap items-center gap-2">
          <span role="status" id={`${id}-ask`} className="min-w-0 flex-1 text-xs text-muted-foreground">
            {t("definition.variables.removeAsk", { name })}
          </span>
          <Button type="button" size="sm" variant="ghost" autoFocus aria-describedby={`${id}-ask`} onClick={() => setDoing(undefined)} className="h-8">
            {t("definition.editor.cancel")}
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => void save("")} className={ACTION}>
            {t("definition.variables.removeConfirm")}
          </Button>
        </div>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </li>
  )
}

/** A new variable by its name and value, or many at once as the lines of a `.env` file. */
function Adding({ repository, onChanged, onClose }: { repository: string; onChanged: () => void; onClose: () => void }) {
  const id = useId()
  const [many, setMany] = useState(false)
  const [name, setName] = useState("")
  const [value, setValue] = useState("")
  const [text, setText] = useState("")
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  async function save() {
    let entries: [string, string][]
    if (many) {
      const read = parseEnv(text)
      if ("unreadable" in read) return setError(t("definition.editor.unreadableLine", { line: read.unreadable.replace(/=.*/, "=…") }))
      entries = Object.entries(read.env).filter(([, entry]) => entry)
      if (entries.length === 0) return setError(t("definition.variables.nothingToAdd"))
    } else {
      if (!name.trim() || !value) return setError(t("definition.variables.bothRequired"))
      entries = [[name.trim(), value]]
    }
    setBusy(true)
    try {
      for (const [entry, content] of entries) await api.setEnv(repository, entry, content)
      onChanged()
      onClose()
    } catch (cause) {
      // Some of the lines may be saved already; the list behind shows which.
      onChanged()
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-2 border p-3"
      onSubmit={event => {
        event.preventDefault()
        void save()
      }}
    >
      <fieldset className="flex flex-wrap gap-x-4 gap-y-1">
        <legend className="sr-only">{t("definition.variables.how")}</legend>
        {[false, true].map(option => (
          <label key={String(option)} className="flex cursor-pointer items-center gap-1.5 text-xs">
            <input type="radio" name={`${id}-how`} checked={many === option} onChange={() => (setMany(option), setError(undefined))} />
            {option && <ClipboardPasteIcon aria-hidden className="size-3.5" />}
            {t(option ? "definition.variables.paste" : "definition.variables.one")}
          </label>
        ))}
      </fieldset>
      {many ? (
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-text`} className="text-xs">
            {t("definition.variables.pasteLabel")}
          </label>
          <Textarea
            id={`${id}-text`}
            autoFocus
            value={text}
            onChange={event => (setText(event.target.value), setError(undefined))}
            placeholder={"OPENAI_API_KEY=…\nDATABASE_URL=…"}
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            wrap="off"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : `${id}-help`}
            className={cn("max-h-[14lh] min-h-[4lh] overflow-x-auto px-2 py-1.5 leading-relaxed", MONO)}
          />
        </div>
      ) : (
        <div className="grid gap-2 @xl:grid-cols-[14rem_1fr]">
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-name`} className="text-xs">
              {t("definition.variables.name")}
            </label>
            <Input
              id={`${id}-name`}
              autoFocus
              value={name}
              onChange={event => (setName(event.target.value), setError(undefined))}
              placeholder="OPENAI_API_KEY"
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-error` : `${id}-help`}
              className={cn("h-7", MONO)}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1">
            <label htmlFor={`${id}-value`} className="text-xs">
              {t("definition.variables.value")}
            </label>
            <Secret id={`${id}-value`} value={value} onChange={event => (setValue(event.target.value), setError(undefined))} />
          </div>
        </div>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      <p id={`${id}-help`} className="text-xs leading-relaxed text-muted-foreground">
        {many && t("definition.variables.pasteHelp")}
        {t("definition.variables.help")}
      </p>
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={busy} className={ACTION}>
          {t("definition.variables.save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose} className="h-8">
          {t("definition.editor.cancel")}
        </Button>
      </div>
    </form>
  )
}

/** A repository's environment variables and secrets: the ones its recipe asks for, and any the operator adds. */
export function Variables({ repository, recipe, names, onChanged }: { repository: string; recipe: Recipe | null; names: string[]; onChanged: () => void }) {
  const [adding, setAdding] = useState(false)
  const asked = recipe?.secrets ?? []
  const own = names.filter(entry => !asked.some(secret => secret.name === entry))
  const waiting = asked.filter(secret => secret.required && !names.includes(secret.name)).length
  return (
    <div className="@container flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="label">{t("definition.variables.label")}</span>
        {asked.length + own.length === 0 ? (
          <span className="text-xs text-muted-foreground">{t("definition.variables.none")}</span>
        ) : (
          <span className="text-xs text-muted-foreground">
            {t("definition.variables.set", { count: names.length })}
            {asked.length > 0 && ` · ${t("definition.variables.unset", { count: asked.filter(secret => !names.includes(secret.name)).length })}`}
            {waiting > 0 && <span className="ml-1.5 bg-highlight px-1 text-highlight-foreground">{t("definition.variables.waiting", { count: waiting })}</span>}
          </span>
        )}
      </div>
      {asked.length + own.length > 0 && (
        <ul className="flex flex-col divide-y">
          {asked.map(secret => (
            <Variable key={secret.name} repository={repository} {...secret} set={names.includes(secret.name)} onChanged={onChanged} />
          ))}
          {own.map(entry => (
            <Variable key={entry} repository={repository} name={entry} set onChanged={onChanged} />
          ))}
        </ul>
      )}
      {adding ? (
        <Adding repository={repository} onChanged={onChanged} onClose={() => setAdding(false)} />
      ) : (
        <Button type="button" size="sm" variant="outline" className="mt-1 h-8 w-fit" onClick={() => setAdding(true)}>
          <PlusIcon /> {t("definition.variables.add")}
        </Button>
      )}
    </div>
  )
}
