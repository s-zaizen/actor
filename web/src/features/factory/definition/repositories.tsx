import { useId, useState } from "react"
import { cn } from "cn"
import { PlusIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { Definition } from "@/features/factory/definition/shared"
import { t } from "@/i18n"
import type { FactoryConfig } from "@/lib/types"

/** `owner/repo` from a pasted GitHub URL of any form, or from `owner/repo` itself. The server reads it the same way. */
const parseGithub = (input: string) => {
  const match = input
    .trim()
    .replace(/^(?:(?:https?:\/\/)?(?:www\.)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])/, "")
    .match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/.*)?$/)
  return match ? `${match[1]}/${match[2]}` : undefined
}

/** The line a pull request's description is signed with unless the definition names another; the server has the same. */
export const PR_LABEL = "![Powered by actor](https://img.shields.io/badge/powered%20by-actor-2B1CF0)"

/** A label as the pull request will show it: its image where it is one, its text otherwise. */
export function Label({ value }: { value: string }) {
  const image = value.match(/^!\[([^\]]*)\]\((https:\/\/[^\s)]+)\)$/)
  return image ? <img src={image[2]} alt={image[1]} className="h-5" /> : <span className="font-mono text-muted-foreground">{value}</span>
}

/** Whether a repository's recipe waits for the operator: it did not start, or a value it needs is not entered. */
export const awaits = (saved: FactoryConfig["repositories"][number] | undefined): boolean =>
  saved?.recipe?.lastStart?.ok === false || Boolean(saved?.recipe?.secrets.some(secret => secret.required && !saved.env.includes(secret.name)))

/**
 * Whose workflows the settings beside it show: the factory's own, which every repository runs on unless it has
 * something of its own, or one repository's, with everything its tasks go through. The repositories stand in a
 * column, the factory's own line first; one is added by its GitHub URL.
 */
export function RepositoryColumn({
  value,
  onChange,
  known,
  chosen,
  onChoose,
}: {
  value: Definition["repositories"]
  onChange: (next: Definition["repositories"]) => void
  /** The repositories of the saved definition; only those can have a recipe. */
  known: FactoryConfig["repositories"]
  /** The GitHub name of the repository that is shown; none for the factory's own. */
  chosen: string | undefined
  onChoose: (github: string | undefined) => void
}) {
  const id = useId()
  const [url, setUrl] = useState("")
  const [error, setError] = useState<string>()
  const add = () => {
    const github = parseGithub(url)
    if (!github) return setError(t("definition.repositories.urlRequired"))
    if (value.some(repository => repository.github === github)) return setError(t("definition.repositories.duplicate", { github }))
    const [owner, repo] = github.split("/")
    // The repository's own name, unless another owner's repository already took it.
    const name = value.some(repository => repository.name === repo) ? `${owner}-${repo}` : repo
    onChange([...value, { name, github, base: "", pr_template: "", pr_title: "", pr_branch: "", pr_label: PR_LABEL, line: null }])
    onChoose(github)
    setUrl("")
    setError(undefined)
  }
  const entry = "flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left hover:bg-muted/50 aria-[current]:bg-muted"
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <nav aria-label={t("definition.scope.list")}>
        <ul className="flex flex-col border">
          <li className="border-b last:border-b-0">
            <button type="button" aria-current={chosen === undefined ? "true" : undefined} onClick={() => onChoose(undefined)} className={entry}>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm">{t("definition.scope.usual")}</span>
                <span className="truncate text-xs text-muted-foreground">{t("definition.scope.usualNote")}</span>
              </span>
            </button>
          </li>
          {value.map(repository => {
            const saved = known.find(candidate => candidate.github === repository.github)
            return (
              <li key={repository.github} className="border-b last:border-b-0">
                <button
                  type="button"
                  aria-current={repository.github === chosen ? "true" : undefined}
                  onClick={() => onChoose(repository.github)}
                  className={entry}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm">{repository.name}</span>
                    <span className="truncate font-mono text-xs text-muted-foreground">{repository.github}</span>
                  </span>
                  {/* How it stands, at the line's end as in the other lists: green once its recipe is written and wants nothing. */}
                  <span
                    aria-hidden
                    className={cn(
                      "size-2 shrink-0",
                      awaits(saved) ? "border border-foreground/60 bg-highlight" : saved?.recipe ? "bg-added" : "border border-foreground/40",
                    )}
                  />
                  {awaits(saved) && <span className="sr-only">{t("definition.repositories.waiting")}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      </nav>
      {/* Enter in the field adds, as the form's own submission: an input method's Enter that confirms a word does not. */}
      <form
        className="flex flex-col gap-1.5"
        onSubmit={event => {
          event.preventDefault()
          add()
        }}
      >
        <label htmlFor={`${id}-url`} className="text-sm">
          {t("definition.repositories.url")}
        </label>
        <div className="flex gap-2">
          <Input
            id={`${id}-url`}
            value={url}
            onChange={event => (setUrl(event.target.value), setError(undefined))}
            placeholder="owner/repo"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : `${id}-help`}
            className="h-8 min-w-0 flex-1 font-mono text-xs"
          />
          <Button type="submit" variant="outline" size="sm" className="h-8 shrink-0">
            <PlusIcon /> {t("definition.repositories.add")}
          </Button>
        </div>
        {error && (
          <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <p id={`${id}-help`} className="text-xs leading-relaxed text-muted-foreground">
          {t("definition.repositories.help")}
        </p>
      </form>
    </div>
  )
}
