import { useId, useState } from "react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { Code, FOLD } from "@/features/factory/definition/shared"
import { Variables } from "@/features/factory/definition/variables"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import { shortDate } from "@/lib/format"
import { recipeText } from "@/lib/recipe"
import type { Recipe, Resources } from "@/lib/types"

/** What runs beside a repository: worked out by Claude Code, shown here, and corrected here when it is wrong. */
export function Companions({
  name,
  recipe,
  env,
  resources,
  onChanged,
}: {
  name: string
  recipe: Recipe | null
  env: string[]
  resources?: Resources
  onChanged: () => void
}) {
  const caches = (recipe?.caches.length ?? 0) + (recipe?.services.reduce((count, service) => count + (service.caches?.length ?? 0), 0) ?? 0)
  const id = useId()
  const saved = recipeText(recipe)
  const [text, setText] = useState(saved)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  // A recipe that arrives from the server replaces what is being edited.
  const [arrived, setArrived] = useState(saved)
  if (saved !== arrived) {
    setArrived(saved)
    setText(saved)
  }

  async function apply(action: () => Promise<unknown>) {
    setBusy(true)
    try {
      await action()
      setError(undefined)
      onChanged()
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const save = () =>
    apply(() => {
      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch (cause) {
        throw new Error(t("definition.recipe.invalidJson", { message: (cause as Error).message }), { cause })
      }
      return api.saveRecipe(name, parsed)
    })

  return (
    <div className="flex flex-col gap-2 border-t px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <span className="label">{t("definition.recipe.companions")}</span>
        {!recipe ? (
          <span className="text-xs text-muted-foreground">{t("definition.recipe.notExamined")}</span>
        ) : recipe.services.length === 0 ? (
          <span className="text-xs text-muted-foreground">{t("definition.recipe.standalone")}</span>
        ) : (
          recipe.services.map(service => (
            <span key={service.name} title={service.repository ?? service.image} className="flex items-center gap-1.5 border px-1.5 py-0.5 font-mono text-xs">
              <span aria-hidden className={cn("size-2", recipe.lastStart?.ok === false ? "border border-foreground/60 bg-highlight" : "bg-added")} />
              {service.name}
              {service.port ? `:${service.port}` : ""}
            </span>
          ))
        )}
      </div>
      {recipe?.lastStart?.ok === false && (
        <p role="alert" className="text-xs text-destructive">
          {t("definition.recipe.lastStartFailed", { error: localize(recipe.lastStart.error).split("\n")[0] })}
        </p>
      )}
      {recipe && (recipe.setup.length > 0 || recipe.checks.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="label">{t("definition.recipe.setupAndTests")}</span>
          <span className="text-xs text-muted-foreground">
            {t("definition.recipe.setupAndTestsCount", { setup: recipe.setup.length, checks: recipe.checks.length })}
          </span>
        </div>
      )}
      {resources && (
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="label">{t("definition.recipe.resources")}</span>
          <span className="text-xs text-muted-foreground">
            {t("definition.recipe.perTask", { cpus: resources.cpus, memory: resources.memory })}
            {recipe?.resources?.memory ? "" : recipe?.measured ? t("definition.recipe.fromMeasured") : t("definition.recipe.fromDefault")}
            {recipe?.measured ? ` · ${t("definition.recipe.measuredMax", { memory: recipe.measured.memory })}` : ""} ·{" "}
            {t("definition.recipe.caches", { count: caches })}
          </span>
        </div>
      )}
      <details className="group/recipe">
        <summary className={FOLD}>{t("definition.recipe.fold")}</summary>
        <div className="flex flex-col gap-1.5 pt-2">
          <span id={`${id}-recipe`} className="text-sm">
            {t("definition.recipe.json")}
          </span>
          <Code
            language="json"
            value={text}
            onChange={next => (setText(next), setError(undefined))}
            invalid={Boolean(error)}
            aria-labelledby={`${id}-recipe`}
            aria-describedby={error ? `${id}-error` : `${id}-help`}
            className="max-h-96 min-h-40"
          />
          {error && (
            <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <p id={`${id}-help`} className="text-xs text-muted-foreground">
            {t("definition.recipe.helpBefore")}
            {recipe
              ? t(recipe.source === "agent" ? "definition.recipe.writtenByAgent" : "definition.recipe.editedByHand", { date: shortDate(recipe.updatedAt) })
              : ""}
            {t("definition.recipe.helpAfter")}
          </p>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy || text === saved} onClick={() => void save()}>
              {t("definition.recipe.save")}
            </Button>
            {recipe && (
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void apply(() => api.resetRecipe(name))}>
                {t("definition.recipe.reset")}
              </Button>
            )}
          </div>
        </div>
      </details>
      <div className="-mx-3 mt-0.5 border-t px-3 pt-2.5">
        <Variables repository={name} recipe={recipe} names={env} onChanged={onChanged} />
      </div>
    </div>
  )
}
