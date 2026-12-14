import { useId, useState } from "react"
import { cn } from "cn"
import { PlusIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { FOLD } from "@/features/factory/definition/shared"
import { t } from "@/i18n"
import { api } from "@/lib/api"
import type { Recipe } from "@/lib/types"

/** One variable of a repository: whether it is set, and a field to set or replace it. The value itself is never shown. */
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
  const [value, setValue] = useState("")
  const [error, setError] = useState<string>()
  const save = (next: string) =>
    api.setEnv(repository, name, next).then(
      () => (setValue(""), setError(undefined), onChanged()),
      cause => setError((cause as Error).message),
    )
  return (
    <form
      className="flex flex-col gap-1 py-2"
      onSubmit={event => {
        event.preventDefault()
        if (!value) return setError(t("definition.variables.valueRequired"))
        void save(value)
      }}
    >
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className={cn("size-2 shrink-0", set ? "bg-added" : required ? "border border-foreground/60 bg-highlight" : "border border-foreground/40")}
        />
        <label htmlFor={id} className="w-56 shrink-0 truncate font-mono text-xs" title={name}>
          {name}
        </label>
        <Input
          id={id}
          type="password"
          autoComplete="off"
          value={value}
          onChange={event => (setValue(event.target.value), setError(undefined))}
          placeholder={
            set
              ? t("definition.variables.placeholderSet")
              : required
                ? t("definition.variables.placeholderRequired")
                : t("definition.variables.placeholderUnset")
          }
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : description ? `${id}-help` : undefined}
          className="h-7 min-w-0 flex-1 font-mono text-xs"
        />
        <Button type="submit" size="sm" variant="outline">
          {t("definition.variables.save")}
        </Button>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("definition.variables.clear", { name })}
          className={cn(!set && "invisible")}
          onClick={() => void save("")}
        >
          <XIcon />
        </Button>
      </div>
      {description && (
        <p id={`${id}-help`} className="pl-4 text-xs text-muted-foreground">
          {description}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="pl-4 text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}

/** A repository's environment variables and secrets: the ones its recipe asks for, and any the operator adds. */
export function Variables({ repository, recipe, names, onChanged }: { repository: string; recipe: Recipe | null; names: string[]; onChanged: () => void }) {
  const id = useId()
  const [name, setName] = useState("")
  const [value, setValue] = useState("")
  const [error, setError] = useState<string>()
  const asked = recipe?.secrets ?? []
  const own = names.filter(entry => !asked.some(secret => secret.name === entry))
  const waiting = asked.filter(secret => secret.required && !names.includes(secret.name)).length
  return (
    <div className="flex flex-col gap-2">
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
      <details open={waiting > 0 || undefined}>
        <summary className={FOLD}>{t("definition.variables.fold")}</summary>
        <div className="flex flex-col pt-1">
          <div className="flex flex-col divide-y">
            {asked.map(secret => (
              <Variable key={secret.name} repository={repository} {...secret} set={names.includes(secret.name)} onChanged={onChanged} />
            ))}
            {own.map(entry => (
              <Variable key={entry} repository={repository} name={entry} set onChanged={onChanged} />
            ))}
          </div>
          <form
            className="flex flex-col gap-1 pt-2"
            onSubmit={event => {
              event.preventDefault()
              if (!name.trim() || !value) return setError(t("definition.variables.bothRequired"))
              api.setEnv(repository, name.trim(), value).then(
                () => (setName(""), setValue(""), setError(undefined), onChanged()),
                cause => setError((cause as Error).message),
              )
            }}
          >
            <div className="flex items-end gap-2">
              <div className="flex w-56 shrink-0 flex-col gap-1 pl-4">
                <label htmlFor={`${id}-name`} className="text-xs">
                  {t("definition.variables.name")}
                </label>
                <Input
                  id={`${id}-name`}
                  value={name}
                  onChange={event => (setName(event.target.value), setError(undefined))}
                  placeholder="OPENAI_API_KEY"
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? `${id}-error` : `${id}-help`}
                  className="h-7 font-mono text-xs"
                />
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <label htmlFor={`${id}-value`} className="text-xs">
                  {t("definition.variables.value")}
                </label>
                <Input
                  id={`${id}-value`}
                  type="password"
                  autoComplete="off"
                  value={value}
                  onChange={event => (setValue(event.target.value), setError(undefined))}
                  className="h-7 font-mono text-xs"
                />
              </div>
              <Button type="submit" size="sm" variant="outline">
                <PlusIcon /> {t("definition.variables.add")}
              </Button>
              <span className="size-7 shrink-0" />
            </div>
            {error && (
              <p id={`${id}-error`} role="alert" className="pl-4 text-xs text-destructive">
                {error}
              </p>
            )}
            <p id={`${id}-help`} className="pl-4 text-xs text-muted-foreground">
              {t("definition.variables.help")}
            </p>
          </form>
        </div>
      </details>
    </div>
  )
}
