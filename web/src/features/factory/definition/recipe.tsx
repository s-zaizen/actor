import { useState } from "react"
import { cn } from "cn"
import { PencilIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { RecipeEditor } from "@/features/factory/definition/recipe-editor"
import { Variables } from "@/features/factory/definition/variables"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import type { Recipe, Resources } from "@/lib/types"

/** What runs beside a repository: worked out by Claude Code, shown here, and corrected in the editor when it is wrong. */
export function Companions({
  name,
  github,
  recipe,
  env,
  resources,
  repositories,
  onChanged,
}: {
  name: string
  github: string
  recipe: Recipe | null
  env: string[]
  resources?: Resources
  /** The repositories of the definition, by `owner/repo`. */
  repositories: string[]
  onChanged: () => void
}) {
  const caches = (recipe?.caches.length ?? 0) + (recipe?.services.reduce((count, service) => count + (service.caches?.length ?? 0), 0) ?? 0)
  const [editing, setEditing] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [error, setError] = useState<string>()
  const reset = () =>
    api.resetRecipe(name).then(
      () => (setResetting(false), setError(undefined), onChanged()),
      cause => setError((cause as Error).message),
    )

  return (
    <div className="flex flex-col gap-2.5 border-t px-4 py-3.5">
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
      {recipe && ((recipe.install?.length ?? 0) > 0 || recipe.setup.length > 0 || recipe.checks.length > 0) && (
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="label">{t("definition.recipe.setupAndTests")}</span>
          <span className="text-xs text-muted-foreground">
            {recipe.install?.length ? `${t("definition.recipe.installCount", { install: recipe.install.length })} · ` : ""}
            {t("definition.recipe.setupAndTestsCount", { setup: recipe.setup.length, checks: recipe.checks.length })}
          </span>
        </div>
      )}
      {recipe && recipe.ci !== undefined && (
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="label">{t("definition.recipe.ci")}</span>
          {recipe.ci ? (
            <span className="min-w-0 font-mono text-xs wrap-anywhere text-muted-foreground">
              {recipe.ci.workflows.length ? recipe.ci.workflows.join(" · ") : t("definition.recipe.ciEvery")}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">{t("definition.recipe.noCi")}</span>
          )}
        </div>
      )}
      {recipe && recipe.preview !== undefined && (
        <div className="flex flex-wrap items-center gap-x-2">
          <span className="label">{t("definition.recipe.preview")}</span>
          {recipe.preview ? (
            <span className="min-w-0 font-mono text-xs wrap-anywhere text-muted-foreground">
              {recipe.preview.command} · :{recipe.preview.port}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">{t("definition.recipe.noPreview")}</span>
          )}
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
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)} className="h-8">
          <PencilIcon /> {t(recipe ? "definition.recipe.edit" : "definition.recipe.write")}
        </Button>
        {recipe &&
          (resetting ? (
            <>
              <span role="status" className="text-xs text-muted-foreground">
                {t("definition.recipe.resetAsk")}
              </span>
              <Button type="button" size="sm" variant="ghost" autoFocus onClick={() => setResetting(false)}>
                {t("definition.editor.cancel")}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => void reset()}>
                {t("definition.recipe.resetConfirm")}
              </Button>
            </>
          ) : (
            <Button type="button" size="sm" variant="ghost" onClick={() => setResetting(true)} className="h-8">
              {t("definition.recipe.reset")}
            </Button>
          ))}
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {editing && (
        <RecipeEditor name={name} github={github} recipe={recipe} repositories={repositories} onSaved={onChanged} onClose={() => setEditing(false)} />
      )}
      <div className="-mx-4 mt-1 border-t px-4 pt-3.5">
        <Variables repository={name} recipe={recipe} names={env} onChanged={onChanged} />
      </div>
    </div>
  )
}
