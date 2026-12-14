import { useCallback, useEffect, useState } from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Row } from "@/features/factory/setting-row"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import type { Equipment, FoundSkill } from "@/lib/types"

const sourceUrl = (skill: { github: string; sha: string; path: string }) => `https://github.com/${skill.github}/tree/${skill.sha}/${skill.path}`

/** A skill found on GitHub, with what it says of itself, to read before it is taken. */
function Candidate({ skill, busy, onAdd }: { skill: FoundSkill; busy: boolean; onAdd: () => void }) {
  return (
    <div className="flex flex-col gap-2 border p-3">
      <div className="flex items-baseline gap-2">
        <span className="text-sm font-medium">{skill.name}</span>
        <a href={sourceUrl(skill)} target="_blank" rel="noreferrer" className="truncate text-xs text-muted-foreground underline">
          {skill.github}@{skill.sha.slice(0, 7)}
        </a>
        <Button size="sm" className="ml-auto" disabled={busy} onClick={onAdd}>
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

/** The skills and tools a task's environment is given: taking a skill from GitHub, and turning each on or off. */
export function EquipmentSection() {
  const [data, setData] = useState<Equipment>()
  const [error, setError] = useState<string>()
  const [source, setSource] = useState("")
  const [found, setFound] = useState<FoundSkill[]>()
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    api.equipment().then(setData, cause => setError((cause as Error).message))
  }, [])
  useEffect(load, [load])

  /** One change at a time; the list is read again after each. */
  async function act(action: () => Promise<unknown>) {
    setBusy(true)
    setError(undefined)
    try {
      await action()
      load()
      return true
    } catch (cause) {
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
    })

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline gap-3">
        <h2 className="text-sm">{t("shell.equipment.title")}</h2>
        <p className="text-xs text-muted-foreground">{t("shell.equipment.hint")}</p>
      </div>
      {!data && !error && <Skeleton className="h-12" />}
      {data && (
        <div className="flex flex-col divide-y border">
          {data.skills.map(skill => (
            <Row
              key={`skill-${skill.name}`}
              group="equipment"
              title={skill.name}
              ok={skill.enabled ? true : undefined}
              status={skill.enabled ? skill.description : t("shell.equipment.off")}
            >
              {() => (
                <>
                  <p className="text-xs text-muted-foreground">{skill.description}</p>
                  <p className="text-xs text-muted-foreground">
                    <a href={sourceUrl(skill)} target="_blank" rel="noreferrer" className="underline">
                      {skill.github}/{skill.path}@{skill.sha.slice(0, 7)}
                    </a>
                    {" · "}
                    {t("shell.equipment.files", { count: skill.files })}
                    {skill.scripts && <span className="ml-2 bg-highlight px-1 text-highlight-foreground">{t("shell.equipment.scripts")}</span>}
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy} onClick={() => act(() => api.setSkill(skill.name, !skill.enabled))}>
                      {skill.enabled ? t("shell.equipment.turnOff") : t("shell.equipment.turnOn")}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => api.updateSkill(skill.name))}>
                      {t("shell.equipment.update")}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => act(() => api.removeSkill(skill.name))}>
                      {t("shell.equipment.remove")}
                    </Button>
                  </div>
                </>
              )}
            </Row>
          ))}
          {data.tools.map(tool => (
            <Row
              key={`tool-${tool.id}`}
              group="equipment"
              title={tool.title}
              ok={tool.enabled ? true : undefined}
              status={tool.enabled ? localize(tool.description) : t("shell.equipment.off")}
            >
              {() => (
                <>
                  <p className="text-xs text-muted-foreground">{localize(tool.description)}</p>
                  <p className="text-xs text-muted-foreground">
                    <a href={tool.homepage} target="_blank" rel="noreferrer" className="underline">
                      {tool.homepage.replace("https://github.com/", "")}
                    </a>
                    {" · "}
                    {tool.version} · {tool.licence}
                  </p>
                  <div>
                    <Button size="sm" disabled={busy} onClick={() => act(() => api.setTool(tool.id, !tool.enabled))}>
                      {tool.enabled ? t("shell.equipment.turnOff") : t("shell.equipment.turnOn")}
                    </Button>
                  </div>
                </>
              )}
            </Row>
          ))}
        </div>
      )}
      {data && (
        <form
          className="flex flex-col gap-2"
          onSubmit={event => {
            event.preventDefault()
            if (source.trim()) void find(source)
          }}
        >
          <label htmlFor="equipment-source" className="text-sm">
            {t("shell.equipment.addSkill")}
          </label>
          <div className="flex gap-2">
            <Input
              id="equipment-source"
              value={source}
              onChange={event => setSource(event.target.value)}
              placeholder="https://github.com/owner/repo/tree/main/skills/name"
              spellCheck={false}
            />
            <Button type="submit" size="sm" disabled={busy || !source.trim()}>
              {t("shell.equipment.find")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{t("shell.equipment.addHint")}</p>
          {data.suggested.length > 0 && !found && (
            <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
              {data.suggested.map(suggested => (
                <li key={`${suggested.github}/${suggested.path}`}>
                  <button
                    type="button"
                    className="cursor-pointer underline"
                    disabled={busy}
                    onClick={() => find(`https://github.com/${suggested.github}/tree/HEAD/${suggested.path}`)}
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
      {error && (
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
            act(async () => {
              await api.addSkill(skill.github, skill.sha, skill.path)
              setFound(current => current?.filter(other => other.path !== skill.path))
            })
          }
        />
      ))}
    </section>
  )
}
