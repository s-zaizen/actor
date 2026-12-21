import { useEffect, useId, useRef, useState } from "react"
import { DownloadIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { FOLD } from "@/features/factory/definition/shared"
import { t } from "@/i18n"
import { api } from "@/lib/api"

/** A repository's pull request: the rule its title is written to and the template of its body; the fallbacks are what is in use while it states none. Part of the definition: it is saved with "Save definition". */
export function PullRequestTemplate({
  github,
  base,
  value,
  fallback,
  title,
  titleFallback,
  branch,
  onChange,
  onTitleChange,
  onBranchChange,
}: {
  github: string
  base: string
  value: string
  fallback: string
  title: string
  titleFallback: string
  branch: string
  onChange: (next: string) => void
  onTitleChange: (next: string) => void
  onBranchChange: (next: string) => void
}) {
  const id = useId()
  const [error, setError] = useState<string>()
  const [reading, setReading] = useState(false)
  // Reading takes a while, and the operator may go on typing: the answer is written into the draft as it stands
  // when it arrives, not as it stood at the click.
  const latest = useRef(onChange)
  useEffect(() => {
    latest.current = onChange
  })
  const read = () => {
    setReading(true)
    setError(undefined)
    api
      .prTemplate(github, base)
      .then(
        found => latest.current(found.template),
        cause => setError((cause as Error).message),
      )
      .finally(() => setReading(false))
  }
  return (
    <div className="border-t px-4 py-3.5">
      <details>
        <summary className={FOLD}>
          {value.trim() || title.trim() || branch.trim() ? t("definition.prTemplate.summarySet") : t("definition.prTemplate.summaryNone")}
        </summary>
        <div className="flex flex-col gap-1.5 pt-2">
          <label htmlFor={`${id}-title`} className="text-xs text-muted-foreground">
            {t("definition.prTemplate.titleHelp")}
          </label>
          <Textarea
            id={`${id}-title`}
            value={title}
            placeholder={titleFallback}
            onChange={event => onTitleChange(event.target.value)}
            spellCheck={false}
            className="mb-2 max-h-48 min-h-16 font-mono text-xs md:text-xs"
          />
          <label htmlFor={`${id}-branch`} className="text-xs text-muted-foreground">
            {t("definition.prTemplate.branchHelp")}
          </label>
          <Textarea
            id={`${id}-branch`}
            value={branch}
            placeholder="actor/<task>"
            onChange={event => onBranchChange(event.target.value)}
            spellCheck={false}
            className="mb-2 max-h-48 min-h-12 font-mono text-xs md:text-xs"
          />
          <label htmlFor={`${id}-template`} className="text-xs text-muted-foreground">
            {t("definition.prTemplate.help")}
          </label>
          <Textarea
            id={`${id}-template`}
            value={value}
            placeholder={fallback}
            onChange={event => onChange(event.target.value)}
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            className="max-h-80 min-h-24 font-mono text-xs md:text-xs"
          />
          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="xs" disabled={reading} onClick={read}>
              <DownloadIcon /> {t("definition.prTemplate.import")}
            </Button>
            {value && (
              <Button type="button" variant="ghost" size="xs" onClick={() => onChange("")}>
                {t("definition.prTemplate.remove")}
              </Button>
            )}
          </div>
          {error && (
            <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      </details>
    </div>
  )
}
