import { useId, useState } from "react"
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

/** The repositories the factory works on: one is added by its GitHub URL, and each carries its base branch, its pull request template and what runs beside it. */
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
  const add = () => {
    const github = parseGithub(url)
    if (!github) return setError(t("definition.repositories.urlRequired"))
    if (value.some(repository => repository.github === github)) return setError(t("definition.repositories.duplicate", { github }))
    const [owner, repo] = github.split("/")
    // The repository's own name, unless another owner's repository already took it.
    const name = value.some(repository => repository.name === repo) ? `${owner}-${repo}` : repo
    onChange([...value, { name, github, base: "", pr_template: "", pr_title: "", pr_branch: "", pr_label: PR_LABEL }])
    setUrl("")
    setError(undefined)
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-url`} className="text-sm">
          {t("definition.repositories.url")}
        </label>
        <div className="flex gap-2">
          <Input
            id={`${id}-url`}
            value={url}
            onChange={event => (setUrl(event.target.value), setError(undefined))}
            onKeyDown={event => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return
              event.preventDefault()
              add()
            }}
            placeholder="https://github.com/owner/repo"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : `${id}-help`}
            className="h-8 max-w-md font-mono text-xs"
          />
          <Button type="button" variant="outline" size="sm" onClick={add}>
            <PlusIcon /> {t("definition.repositories.add")}
          </Button>
        </div>
        {error && (
          <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {t("definition.repositories.help")}
        </p>
      </div>
      {value.length > 0 && (
        <ul className="flex flex-col gap-2">
          {value.map((repository, index) => {
            const saved = known.find(candidate => candidate.name === repository.name && candidate.github === repository.github)
            // Turned off and on again, a repository gets back the label it had.
            const label = repository.pr_label || saved?.pr_label || PR_LABEL
            return (
              <li key={repository.github} className="border">
                <div className="flex items-center gap-3 py-1 pr-1 pl-3">
                  <span className="min-w-0 flex-1 truncate font-mono text-xs">{repository.github}</span>
                  <label htmlFor={`${id}-base-${index}`} className="label">
                    {t("definition.repositories.base")}
                  </label>
                  <Input
                    id={`${id}-base-${index}`}
                    value={repository.base}
                    onChange={event => onChange(value.map((entry, at) => (at === index ? { ...entry, base: event.target.value } : entry)))}
                    placeholder={t("definition.repositories.basePlaceholder")}
                    spellCheck={false}
                    className="h-7 w-36 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("definition.repositories.remove", { github: repository.github })}
                    onClick={() => onChange(value.filter((_, at) => at !== index))}
                  >
                    <XIcon />
                  </Button>
                </div>
                <div className="border-t px-3 py-2.5">
                  <label className="flex w-fit cursor-pointer items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      className="shrink-0 cursor-pointer"
                      checked={repository.pr_label !== ""}
                      onChange={event => onChange(value.map((entry, at) => (at === index ? { ...entry, pr_label: event.target.checked ? label : "" } : entry)))}
                    />
                    {t("definition.repositories.label")}
                    <Label value={label} />
                  </label>
                </div>
                {saved?.ownStages && (
                  <p className="border-t px-3 py-2.5 text-xs text-muted-foreground">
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
                  onTitleChange={pr_title => onChange(value.map((entry, at) => (at === index ? { ...entry, pr_title } : entry)))}
                  branch={repository.pr_branch}
                  onBranchChange={pr_branch => onChange(value.map((entry, at) => (at === index ? { ...entry, pr_branch } : entry)))}
                  onChange={pr_template => onChange(value.map((entry, at) => (at === index ? { ...entry, pr_template } : entry)))}
                />
                {saved ? (
                  <Companions name={saved.name} recipe={saved.recipe} env={saved.env} resources={saved.resources} onChanged={onRecipeChanged} />
                ) : (
                  <p className="border-t px-3 py-2.5 text-xs text-muted-foreground">{t("definition.repositories.saveFirst")}</p>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
