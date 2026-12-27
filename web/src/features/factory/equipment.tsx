import { useCallback, useEffect, useId, useRef, useState } from "react"
import { RefreshCwIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { ACTION } from "@/features/factory/settings"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import type { Equipment, FoundSkill } from "@/lib/types"

const sourceUrl = (skill: { github: string; sha: string; path: string }) => `https://github.com/${skill.github}/tree/${skill.sha}/${skill.path}`

/** A skill found on GitHub, with what it says of itself, to read before it is taken. */
function Candidate({ skill, busy, onAdd }: { skill: FoundSkill; busy: boolean; onAdd: () => void }) {
  return (
    <div className="flex flex-col gap-2 border p-3">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">{skill.name}</span>
        <a href={sourceUrl(skill)} target="_blank" rel="noreferrer" className="min-w-0 truncate text-xs text-muted-foreground underline">
          {skill.github}@{skill.sha.slice(0, 7)}
        </a>
        <Button size="sm" className={`ml-auto ${ACTION}`} disabled={busy} onClick={onAdd}>
          {t("shell.equipment.add")}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">{skill.description || t("shell.equipment.noDescription")}</p>
      <p className="text-xs text-muted-foreground">
        {t("shell.equipment.files", { count: skill.files.length })}
        {skill.scripts && <span className="ml-2 bg-highlight px-1 text-highlight-foreground">{t("shell.equipment.scripts")}</span>}
      </p>
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground">SKILL.md</summary>
        <pre className="mt-2 max-h-80 overflow-auto bg-muted p-2 whitespace-pre-wrap">{skill.text}</pre>
      </details>
    </div>
  )
}

/**
 * A skill or a tool on a line of its own: a switch that turns it on or off as it is pressed, what it is and where it
 * comes from, and what else can be done with it. The switch is a checkbox marked as one (`switch`, `role="switch"`):
 * drawn as a switch where the browser has it, as a checkbox elsewhere, and named by the line's title either way.
 */
function Line({
  title,
  on,
  busy,
  onToggle,
  children,
  actions,
}: {
  title: string
  on: boolean
  busy: boolean
  onToggle: () => void
  children: React.ReactNode
  actions?: React.ReactNode
}) {
  const id = useId()
  return (
    <li className="flex items-start gap-3 py-2.5 pr-1.5 pl-3">
      <input
        id={id}
        type="checkbox"
        role="switch"
        {...({ switch: "" } as Record<string, string>)}
        checked={on}
        disabled={busy}
        onChange={onToggle}
        className="mt-0.5 size-4 shrink-0 cursor-pointer accent-foreground"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <label htmlFor={id} className="w-fit cursor-pointer text-sm font-medium">
          {title}
        </label>
        {children}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </li>
  )
}

/**
 * The skills and tools a task's environment is given, as one list: each is turned on or off, updated or taken off as
 * it is pressed, and a skill is added from GitHub with the form under the list.
 */
export function EquipmentSection() {
  const [data, setData] = useState<Equipment>()
  const [error, setError] = useState<string>()
  const [source, setSource] = useState("")
  const [found, setFound] = useState<FoundSkill[]>()
  const [busy, setBusy] = useState(false)
  const list = useRef<HTMLUListElement>(null)
  const sourceInput = useRef<HTMLInputElement>(null)
  // Where the focus goes once a skill taken off is gone: the next skill's button, or the field to add one.
  const refocus = useRef<number | null>(null)
  const load = useCallback(() => {
    api.equipment().then(setData, cause => setError((cause as Error).message))
  }, [])
  useEffect(load, [load])
  useEffect(() => {
    if (refocus.current === null) return
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>("[data-remove]")
    const next = buttons?.length ? buttons[Math.min(refocus.current, buttons.length - 1)] : sourceInput.current
    refocus.current = null
    next?.focus()
  }, [data])

  /** One change at a time; the list is read again after each, and what was done is said. */
  async function act(action: () => Promise<unknown>, done: string | null = t("common.saved")) {
    setBusy(true)
    setError(undefined)
    try {
      await action()
      load()
      if (done) toast.success(done)
      return true
    } catch (cause) {
      refocus.current = null
      setError((cause as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }
  const find = (from: string) =>
    act(async () => {
      setFound(undefined)
      setFound((await api.findSkills(from)).skills)
    }, null)
  const turned = (on: boolean) => t(on ? "shell.equipment.turnedOn" : "shell.equipment.turnedOff")

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-baseline gap-3">
        <h2 className="text-sm">{t("shell.equipment.title")}</h2>
        <p className="text-xs text-muted-foreground">{t("shell.equipment.hint")}</p>
      </div>
      {!data && !error && <Skeleton className="h-12" />}
      {data && (
        <ul ref={list} aria-label={t("shell.equipment.title")} className="flex flex-col divide-y border">
          {data.skills.map((skill, at) => (
            <Line
              key={`skill-${skill.name}`}
              title={skill.name}
              on={skill.enabled}
              busy={busy}
              onToggle={() => void act(() => api.setSkill(skill.name, !skill.enabled), turned(!skill.enabled))}
              actions={
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={t("shell.equipment.updateOne", { name: skill.name })}
                    onClick={() => void act(() => api.updateSkill(skill.name))}
                    className="h-8 text-muted-foreground"
                  >
                    <RefreshCwIcon /> {t("shell.equipment.update")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    data-remove
                    disabled={busy}
                    aria-label={t("shell.equipment.removeOne", { name: skill.name })}
                    onClick={() => {
                      refocus.current = at
                      void act(() => api.removeSkill(skill.name))
                    }}
                    className="text-muted-foreground"
                  >
                    <XIcon />
                  </Button>
                </>
              }
            >
              <p className="text-xs text-muted-foreground">{skill.description}</p>
              <p className="text-xs text-muted-foreground">
                <a href={sourceUrl(skill)} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">
                  {skill.github}/{skill.path}@{skill.sha.slice(0, 7)}
                </a>
                {" · "}
                {t("shell.equipment.files", { count: skill.files })}
                {skill.scripts && <span className="ml-2 bg-highlight px-1 text-highlight-foreground">{t("shell.equipment.scripts")}</span>}
              </p>
            </Line>
          ))}
          {data.tools.map(tool => (
            <Line
              key={`tool-${tool.id}`}
              title={tool.title}
              on={tool.enabled}
              busy={busy}
              onToggle={() => void act(() => api.setTool(tool.id, !tool.enabled), turned(!tool.enabled))}
            >
              <p className="text-xs text-muted-foreground">{localize(tool.description)}</p>
              <p className="text-xs text-muted-foreground">
                <a href={tool.homepage} target="_blank" rel="noreferrer" className="underline underline-offset-4 hover:text-foreground">
                  {tool.homepage.replace("https://github.com/", "")}
                </a>
                {" · "}
                {tool.version} · {tool.licence}
                {tool.missing && (
                  <span className="ml-2 bg-highlight px-1 text-highlight-foreground">{t("shell.equipment.missingKey", { name: tool.missing })}</span>
                )}
              </p>
            </Line>
          ))}
        </ul>
      )}
      {data && (
        // Enter in the field finds, as the form's own submission: an input method's Enter that confirms a word does not.
        <form
          className="flex flex-col gap-1.5"
          onSubmit={event => {
            event.preventDefault()
            if (!source.trim()) {
              setError(t("shell.connections.empty"))
              sourceInput.current?.focus()
              return
            }
            void find(source)
          }}
        >
          <label htmlFor="equipment-source" className="text-sm">
            {t("shell.equipment.addSkill")}
          </label>
          <div className="flex gap-2">
            <Input
              ref={sourceInput}
              id="equipment-source"
              value={source}
              onChange={event => (setSource(event.target.value), setError(undefined))}
              placeholder="https://github.com/owner/repo/tree/main/skills/name"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "equipment-error" : "equipment-hint"}
              className="h-8 min-w-0 flex-1 font-mono text-xs"
            />
            <Button type="submit" size="sm" disabled={busy} className={ACTION}>
              {t("shell.equipment.find")}
            </Button>
          </div>
          {error && (
            <p id="equipment-error" role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
          <p id="equipment-hint" className="text-xs text-muted-foreground">
            {t("shell.equipment.addHint")}
          </p>
          {data.suggested.length > 0 && !found && (
            <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
              {data.suggested.map(suggested => (
                <li key={`${suggested.github}/${suggested.path}`}>
                  <button
                    type="button"
                    className="cursor-pointer underline underline-offset-4 hover:text-foreground"
                    disabled={busy}
                    onClick={() => void find(`https://github.com/${suggested.github}/tree/HEAD/${suggested.path}`)}
                  >
                    {suggested.github}
                  </button>
                  {" — "}
                  {localize(suggested.why)}
                </li>
              ))}
            </ul>
          )}
        </form>
      )}
      {!data && error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {found?.map(skill => (
        <Candidate
          key={skill.path}
          skill={skill}
          busy={busy}
          onAdd={() =>
            void act(async () => {
              await api.addSkill(skill.github, skill.sha, skill.path)
              setFound(current => current?.filter(other => other.path !== skill.path))
            })
          }
        />
      ))}
    </section>
  )
}
