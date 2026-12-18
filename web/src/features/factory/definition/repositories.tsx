import { useId, useState } from "react"
import { cn } from "cn"
import { PlusIcon, XIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PullRequestTemplate } from "@/features/factory/definition/pull-request-template"
import { Companions } from "@/features/factory/definition/recipe"
import type { Definition } from "@/features/factory/definition/shared"
import { localize, t } from "@/i18n"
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
const PR_LABEL = "![Powered by actor](https://img.shields.io/badge/powered%20by-actor-2B1CF0)"

/** A label as the pull request will show it: its image where it is one, its text otherwise. */
function Label({ value }: { value: string }) {
  const image = value.match(/^!\[([^\]]*)\]\((https:\/\/[^\s)]+)\)$/)
  return image ? <img src={image[2]} alt={image[1]} className="h-5" /> : <span className="font-mono text-muted-foreground">{value}</span>
}

/**
 * The repositories the factory works on, as a list beside the settings of the one chosen in it: its base branch,
 * its pull request template and what runs beside it. One is added by its GitHub URL.
 */
export function Repositories({
  value,
  onChange,
  known,
  defaultTemplate,
  defaultTitle,
  onRecipeChanged,
}: {
  value: Definition["repositories"]
  onChange: (next: Definition["repositories"]) => void
  /** The repositories of the saved definition; only those can have a recipe. */
  known: FactoryConfig["repositories"]
  /** The pull request template of a repository that has none of its own. */
  defaultTemplate: string
  /** The rule for pull request titles of a repository that states none of its own. */
  defaultTitle: string
  onRecipeChanged: () => void
}) {
  const id = useId()
  const [url, setUrl] = useState("")
  const [error, setError] = useState<string>()
  // The repository whose settings are shown; the first one until another is chosen, or when the chosen one is gone.
  const [chosen, setChosen] = useState<string>()
  const index = Math.max(
    0,
    value.findIndex(repository => repository.github === chosen),
  )
  const repository = value.at(index)
  const add = () => {
    const github = parseGithub(url)
    if (!github) return setError(t("definition.repositories.urlRequired"))
    if (value.some(repository => repository.github === github)) return setError(t("definition.repositories.duplicate", { github }))
    const [owner, repo] = github.split("/")
    // The repository's own name, unless another owner's repository already took it.
    const name = value.some(repository => repository.name === repo) ? `${owner}-${repo}` : repo
    onChange([...value, { name, github, base: "", pr_template: "", pr_title: "", pr_branch: "", pr_label: PR_LABEL }])
    setChosen(github)
    setUrl("")
    setError(undefined)
  }
  const saved = repository && known.find(candidate => candidate.name === repository.name && candidate.github === repository.github)
  // Turned off and on again, a repository gets back the label it had.
  const label = repository ? repository.pr_label || saved?.pr_label || PR_LABEL : PR_LABEL
  const patch = (next: Partial<Definition["repositories"][number]>) => onChange(value.map((entry, at) => (at === index ? { ...entry, ...next } : entry)))
  /** Whether a repository's recipe waits for the operator: it did not start, or a value it needs is not entered. */
  const waiting = (github: string) => {
    const found = known.find(candidate => candidate.github === github)
    return found?.recipe?.lastStart?.ok === false || Boolean(found?.recipe?.secrets.some(secret => secret.required && !found.env.includes(secret.name)))
  }
  return (
    <div className="grid items-start gap-6 @3xl/page:grid-cols-[16rem_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-4">
        {value.length > 0 && (
          <nav aria-label={t("definition.repositories.list")}>
            <ul className="flex flex-col border">
              {value.map((entry, at) => (
                <li key={entry.github} className="border-b last:border-b-0">
                  <button
                    type="button"
                    aria-current={at === index ? "true" : undefined}
                    onClick={() => setChosen(entry.github)}
                    className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left hover:bg-muted/50 aria-[current]:bg-muted"
                  >
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">{entry.name}</span>
                      <span className="truncate font-mono text-xs text-muted-foreground">{entry.github}</span>
                    </span>
                    {/* How it stands, at the line's end as in the other tabs' lists: green once its recipe is written and wants nothing. */}
                    <span
                      aria-hidden
                      className={cn(
                        "size-2 shrink-0",
                        waiting(entry.github)
                          ? "border border-foreground/60 bg-highlight"
                          : known.find(candidate => candidate.github === entry.github)?.recipe
                            ? "bg-added"
                            : "border border-foreground/40",
                      )}
                    />
                    {waiting(entry.github) && <span className="sr-only">{t("definition.repositories.waiting")}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
        )}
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
      {repository && (
        // Drawn anew for each repository: what is folded open, typed or read into its parts belongs to that one.
        <section key={repository.github} aria-labelledby={`${id}-chosen`} className="min-w-0 border">
          <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-2 py-2 pr-2 pl-3">
            <h2 id={`${id}-chosen`} className="min-w-0 flex-1 truncate font-mono text-sm">
              {repository.github}
            </h2>
            <label htmlFor={`${id}-base`} className="label">
              {t("definition.repositories.base")}
            </label>
            <Input
              id={`${id}-base`}
              value={repository.base}
              onChange={event => patch({ base: event.target.value })}
              placeholder={t("definition.repositories.basePlaceholder")}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              className="h-8 w-40 font-mono text-xs"
            />
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange(value.filter((_, at) => at !== index))} className="h-8">
              <XIcon /> {t("definition.repositories.removeShort")}
            </Button>
          </div>
          <div className="border-t px-4 py-3.5">
            <label className="flex w-fit cursor-pointer items-center gap-2 text-xs">
              <input
                type="checkbox"
                className="shrink-0 cursor-pointer"
                checked={repository.pr_label !== ""}
                onChange={event => patch({ pr_label: event.target.checked ? label : "" })}
              />
              {t("definition.repositories.label")}
              <Label value={label} />
            </label>
          </div>
          {saved?.ownStages && (
            <p className="border-t px-4 py-3.5 text-xs text-muted-foreground">
              {t("definition.repositories.ownStages", { stages: saved.stages.map(stage => localize(stage.title)).join(" → ") })}
            </p>
          )}
          <PullRequestTemplate
            github={repository.github}
            base={repository.base}
            value={repository.pr_template}
            fallback={defaultTemplate}
            title={repository.pr_title}
            titleFallback={defaultTitle}
            onTitleChange={pr_title => patch({ pr_title })}
            branch={repository.pr_branch}
            onBranchChange={pr_branch => patch({ pr_branch })}
            onChange={pr_template => patch({ pr_template })}
          />
          {saved ? (
            <Companions
              name={saved.name}
              github={saved.github}
              recipe={saved.recipe}
              env={saved.env}
              resources={saved.resources}
              repositories={known.map(other => other.github)}
              onChanged={onRecipeChanged}
            />
          ) : (
            <p className="border-t px-4 py-3.5 text-xs text-muted-foreground">{t("definition.repositories.saveFirst")}</p>
          )}
        </section>
      )}
    </div>
  )
}
