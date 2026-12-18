import { useCallback, useEffect, useId, useRef, useState } from "react"
import { cn } from "cn"
import { CopyIcon, ExternalLinkIcon, PlusIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { PixelIcon } from "@/features/factory/connection-icons"
import { useFactory } from "@/hooks/use-factory"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import type { Connections, Harness, RoutedProvider } from "@/lib/types"
import { timeAgo } from "@/lib/format"

/** The page a fine-grained GitHub token is made on. */
const NEW_TOKEN_URL = "https://github.com/settings/personal-access-tokens/new"

/** Where OpenRouter's keys are made, and where its models are listed with their names. */
const ROUTER_KEYS_URL = "https://openrouter.ai/settings/keys"
const ROUTER_MODELS_URL = "https://openrouter.ai/models"

/** A field's button, as high as the field and as wide as every other, so that the buttons stand in one column. */
const ACTION = "h-8 w-24 shrink-0"

/** The terms Claude Code is used under, which are Anthropic's. */
const CLAUDE_CODE_TERMS_URL = "https://www.anthropic.com/legal/commercial-terms"

/**
 * One labelled field and its save button. A value that is set stands in it masked, as the server sends it, until the
 * operator asks to replace it. A refusal is shown under the field, where the fix is.
 */
function Field({
  label,
  type = "text",
  placeholder,
  saved,
  submit = t("common.save"),
  onSave,
}: {
  label: React.ReactNode
  type?: "text" | "password"
  placeholder?: string
  /** The value that is set, masked; none where nothing is. */
  saved?: string | null
  submit?: string
  onSave: (value: string) => Promise<void>
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState("")
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [replacing, setReplacing] = useState(false)
  useEffect(() => {
    if (replacing) input.current?.focus()
  }, [replacing])
  const shown = saved && !replacing
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={async event => {
        event.preventDefault()
        if (saving) return
        if (!value.trim()) {
          setError(t("shell.connections.empty"))
          input.current?.focus()
          return
        }
        setSaving(true)
        try {
          await onSave(value.trim())
          setValue("")
          setReplacing(false)
        } catch (cause) {
          setError((cause as Error).message)
          input.current?.focus()
        } finally {
          setSaving(false)
        }
      }}
    >
      <label htmlFor={id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {label}
      </label>
      {/* Keyed apart: the button pressed to replace must not become the form's submit button while it is pressed. */}
      {shown ? (
        <div key="saved" className="flex gap-2">
          <output id={id} className="flex h-8 min-w-0 flex-1 items-center truncate border bg-muted/40 px-2.5 font-mono text-xs text-muted-foreground">
            {saved}
          </output>
          <Button type="button" variant="outline" size="sm" onClick={() => setReplacing(true)} className={ACTION}>
            {t("shell.connections.replace")}
          </Button>
        </div>
      ) : (
        <div key="typed" className="flex gap-2">
          <Input
            ref={input}
            id={id}
            type={type}
            autoComplete="off"
            spellCheck={false}
            value={value}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? `${id}-error` : undefined}
            onChange={event => {
              setValue(event.target.value)
              setError(undefined)
            }}
            placeholder={placeholder}
            className="h-8 min-w-0 flex-1 font-mono text-xs"
          />
          <Button type="submit" size="sm" disabled={saving} className={ACTION}>
            {saving ? t("common.checking") : saved ? t("common.save") : submit}
          </Button>
          {saved && (
            <Button type="button" variant="ghost" size="sm" onClick={() => (setReplacing(false), setValue(""), setError(undefined))} className="h-8 shrink-0">
              {t("shell.connections.cancel")}
            </Button>
          )}
        </div>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}

function Author({ git, onSave }: { git: Connections["git"]; onSave: (name: string, email: string) => Promise<void> }) {
  const nameId = useId()
  const emailId = useId()
  const [name, setName] = useState(git.name ?? "")
  const [email, setEmail] = useState(git.email ?? "")
  const [error, setError] = useState<string>()
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={event => {
        event.preventDefault()
        onSave(name, email).catch(cause => setError((cause as Error).message))
      }}
    >
      <div className="flex items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor={nameId} className="text-sm">
            {t("shell.connections.name")}
          </label>
          <Input id={nameId} autoComplete="off" value={name} onChange={event => setName(event.target.value)} className="h-8 text-sm" />
        </div>
        <div className="flex min-w-0 flex-[1.4] flex-col gap-1.5">
          <label htmlFor={emailId} className="text-sm">
            {t("shell.connections.email")}
          </label>
          <Input id={emailId} type="email" autoComplete="off" value={email} onChange={event => setEmail(event.target.value)} className="h-8 text-sm" />
        </div>
        <Button type="submit" size="sm" className={ACTION}>
          {t("common.save")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}

/** Where the operator's own model is served, and the name it has there. */
function LocalModel({ local, onSave }: { local: Connections["local"]; onSave: (url: string, model: string) => Promise<void> }) {
  const urlId = useId()
  const modelId = useId()
  const [url, setUrl] = useState(local?.url ?? "")
  const [model, setModel] = useState(local?.model ?? "")
  const [error, setError] = useState<string>()
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={event => {
        event.preventDefault()
        onSave(url, model).catch(cause => setError((cause as Error).message))
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-48 flex-[1.4] flex-col gap-1.5">
          <label htmlFor={urlId} className="text-sm">
            {t("shell.connections.local.url")}
          </label>
          <Input
            id={urlId}
            type="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="http://192.168.1.10:8888"
            value={url}
            onChange={event => setUrl(event.target.value)}
            className="h-8 font-mono text-sm"
          />
        </div>
        <div className="flex min-w-36 flex-1 flex-col gap-1.5">
          <label htmlFor={modelId} className="text-sm">
            {t("shell.connections.local.model")}
          </label>
          <Input
            id={modelId}
            autoComplete="off"
            spellCheck={false}
            value={model}
            onChange={event => setModel(event.target.value)}
            className="h-8 font-mono text-sm"
          />
        </div>
        <Button type="submit" size="sm" className={ACTION}>
          {t("common.save")}
        </Button>
      </div>
      <p className="text-xs text-pretty text-muted-foreground">{t("shell.connections.local.hint")}</p>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}

const HARNESSES: Harness[] = ["pi", "claude-code"]

const harnessName = (harness: Harness) => t(harness === "pi" ? "shell.connections.harness.pi" : "shell.connections.harness.claude")

/**
 * Which agent runs the stages on the models of one place: pi, or Claude Code pointed at the place. Native radio
 * buttons in a group named by the place; a choice is saved as it is made, and the group waits until it is.
 */
function HarnessChoice({ place, harness, note, onSave }: { place: string; harness: Harness; note?: string; onSave: (harness: Harness) => Promise<void> }) {
  const name = useId()
  const [busy, setBusy] = useState(false)
  return (
    <fieldset disabled={busy} className="flex flex-col gap-1.5">
      <legend className="float-left mb-1.5 text-sm">{place}</legend>
      <div className="clear-left flex flex-wrap gap-x-5 gap-y-1">
        {HARNESSES.map(option => (
          <label key={option} className="flex cursor-pointer items-center gap-2 text-sm">
            <input
              type="radio"
              name={name}
              value={option}
              checked={harness === option}
              onChange={() => {
                setBusy(true)
                onSave(option)
                  .then(
                    () => void toast.success(t("shell.connections.harness.saved", { place, harness: harnessName(option) })),
                    cause => void toast.error((cause as Error).message),
                  )
                  .finally(() => setBusy(false))
              }}
              className="size-4 accent-foreground"
            />
            {harnessName(option)}
          </label>
        ))}
      </div>
      {note && <p className="text-xs text-pretty text-muted-foreground">{note}</p>}
    </fieldset>
  )
}

/** A model to offer from OpenRouter, and the provider that is to serve it; with none, OpenRouter chooses. */
interface Offer {
  model: string
  provider: string
}

/** A model as the settings keep it: OpenRouter's name for it and, after an `@`, its slug for the provider. */
function offerOf(name: string): Offer {
  const at = name.indexOf("@")
  return at < 0 ? { model: name, provider: "" } : { model: name.slice(0, at), provider: name.slice(at + 1) }
}

/** OpenRouter's price for a million tokens, as short as it is: $0.035, $1. */
const dollars = (usd: number) => `$${Number(usd.toFixed(3))}`

/**
 * The models to offer from OpenRouter: those offered, a line each with the provider that serves it, and a form under
 * them to offer one more. Each change is saved as it is made. Which providers a model has is asked of OpenRouter once
 * the model is named, and offered in a native select, customizable where the browser has it (`.select-base`), with
 * options that read whole as plain text; a provider that does not call tools is left out, since no stage runs on one.
 */
function RoutedModels({ models, onSave }: { models: string[]; onSave: (models: string) => Promise<void> }) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [model, setModel] = useState("")
  const [provider, setProvider] = useState("")
  const [served, setServed] = useState<Record<string, RoutedProvider[]>>({})
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const asked = useRef(new Set<string>())
  // Where the focus goes once a line taken off is gone: the next line's button, or the field to add one.
  const refocus = useRef<number | null>(null)
  useEffect(() => {
    if (refocus.current === null) return
    const buttons = list.current?.querySelectorAll("button")
    const next = buttons?.length ? buttons[Math.min(refocus.current, buttons.length - 1)] : input.current
    refocus.current = null
    next?.focus()
  }, [models])

  const named = model.trim().replace(/^openrouter\//, "")
  /** Ask which providers serve the model named, once for each name. */
  const look = () => {
    if (!named || asked.current.has(named)) return
    asked.current.add(named)
    api.routedProviders(named).then(
      result => setServed(known => ({ ...known, [named]: result.providers })),
      cause => {
        asked.current.delete(named)
        setError((cause as Error).message)
      },
    )
  }

  const remove = async (at: number) => {
    setBusy(true)
    refocus.current = at
    try {
      await onSave(models.filter((_, other) => other !== at).join(" "))
    } catch (cause) {
      refocus.current = null
      toast.error((cause as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span id={`${id}-title`}>{t("shell.connections.openrouter.models")}</span>
        <a
          href={ROUTER_MODELS_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          {t("shell.connections.openrouter.list")} <ExternalLinkIcon className="size-3" />
        </a>
      </div>
      {models.length > 0 && (
        <ul ref={list} aria-labelledby={`${id}-title`} className="flex flex-col divide-y border">
          {models.map((entry, at) => {
            const offer = offerOf(entry)
            return (
              <li key={entry} className="flex min-h-10 items-center gap-2 py-1 pr-1 pl-2.5">
                <span className="min-w-0 flex-1 font-mono text-xs break-all">{offer.model}</span>
                <span className={cn("shrink-0 border px-1.5 py-0.5 font-mono text-xs", !offer.provider && "font-sans text-muted-foreground")}>
                  {offer.provider || t("shell.connections.openrouter.anyProvider")}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={busy}
                  aria-label={t("shell.connections.openrouter.remove", { model: entry })}
                  onClick={() => void remove(at)}
                  className="text-muted-foreground"
                >
                  <XIcon />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      {/* Enter in the name adds it, as the form's own submission: an input method's Enter that confirms a word does not. */}
      <form
        className="flex flex-col gap-1.5"
        onSubmit={async event => {
          event.preventDefault()
          if (busy) return
          if (!named) {
            setError(t("shell.connections.empty"))
            input.current?.focus()
            return
          }
          setBusy(true)
          try {
            await onSave([...models, provider ? `${named}@${provider}` : named].join(" "))
            setModel("")
            setProvider("")
            setError(undefined)
            input.current?.focus()
          } catch (cause) {
            setError((cause as Error).message)
            input.current?.focus()
          } finally {
            setBusy(false)
          }
        }}
      >
        <div className="flex items-end gap-2">
          <div className="flex min-w-0 flex-[1.6] flex-col gap-1.5">
            <label htmlFor={`${id}-model`} className="text-xs text-muted-foreground">
              {t("shell.connections.openrouter.model")}
            </label>
            <Input
              ref={input}
              id={`${id}-model`}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="author/model"
              value={model}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${id}-error` : undefined}
              onChange={event => {
                setModel(event.target.value)
                setProvider("")
                setError(undefined)
              }}
              onBlur={look}
              className="h-8 font-mono text-xs"
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <label htmlFor={`${id}-provider`} className="text-xs text-muted-foreground">
              {t("shell.connections.openrouter.provider")}
            </label>
            <select
              id={`${id}-provider`}
              name="provider"
              value={provider}
              onFocus={look}
              onChange={event => setProvider(event.target.value)}
              className="select-base h-8 w-full min-w-0 rounded-lg border border-field bg-transparent px-2.5 text-xs dark:bg-input/30"
            >
              <option value="">{t("shell.connections.openrouter.anyProvider")}</option>
              {(served[named] ?? [])
                .filter(served => served.tools)
                .map(served => (
                  <option key={served.slug} value={served.slug}>
                    {t("shell.connections.openrouter.served", { slug: served.slug, input: dollars(served.input), output: dollars(served.output) }) +
                      (served.quantization ? ` · ${served.quantization}` : "")}
                  </option>
                ))}
            </select>
          </div>
          <Button type="submit" size="sm" disabled={busy} className={ACTION}>
            <PlusIcon /> {t("shell.connections.openrouter.add")}
          </Button>
        </div>
        {error && (
          <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
      </form>
    </div>
  )
}

/** One part of a connection's settings, under a line of its own, as a repository's parts are. */
function Part({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-2.5 border-t px-4 py-4">{children}</div>
}

/** What the list holds: GitHub, the places models are asked, and the harness that runs the models of two of them. */
type Entry = "github" | "models" | "harness"
/** What has a mark or an icon of its own: the entries, and the three places under "models". */
type Marked = Entry | "claude" | "openrouter" | "local"

/**
 * The marks of the services whose owners let them be shown to say that a product works with them, as their owners
 * publish them: one file for a light page and one for a dark one, never recoloured (THIRD_PARTY_NOTICES.md).
 */
const MARKS: Partial<Record<Marked, { light: string; dark: string }>> = {
  github: { light: "/brands/github/GitHub_Invertocat_Black.svg", dark: "/brands/github/GitHub_Invertocat_White.svg" },
  openrouter: { light: "/brands/openrouter/glyph-grape.svg", dark: "/brands/openrouter/glyph-volt.svg" },
}

/** What stands for a place, at the size of the line: its owner's mark as published, or actor's own icon. */
function Mark({ of }: { of: Marked }) {
  const mark = MARKS[of]
  return (
    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
      {mark ? (
        <>
          <img src={mark.light} alt="" className="size-4 object-contain dark:hidden" />
          <img src={mark.dark} alt="" className="hidden size-4 object-contain dark:block" />
        </>
      ) : (
        of !== "github" && of !== "openrouter" && <PixelIcon name={of} className="size-4" />
      )}
    </span>
  )
}

/**
 * One place under "models", in a box of its own: its mark, name and how it stands on a line of their own, and its fields
 * under them.
 */
function Place({ of, title, status, ok, children }: { of: Marked; title: string; status: string; ok?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border px-4 pt-3.5 pb-4">
      <div className="flex min-h-7 flex-wrap items-center gap-x-2.5 gap-y-1">
        <Mark of={of} />
        <h3 className="text-sm font-medium">{title}</h3>
        <span className={cn("min-w-0 flex-1 text-xs", ok === false ? "text-foreground" : "text-muted-foreground")}>{status}</span>
      </div>
      {children}
    </div>
  )
}

/**
 * What actor connects to, as a list beside the settings of the one chosen in it, as the repositories are: GitHub
 * and the commit author, the models (Claude Code, OpenRouter, the local model), and the harness that runs the models
 * of the last two. The first that needs the operator is the one shown until another is chosen.
 */
export function ConnectionsSection({ version = 0 }: { version?: number }) {
  const id = useId()
  const { config, refreshConfig } = useFactory()
  const [state, setState] = useState<Connections>()
  const [chosen, setChosen] = useState<Entry>()

  const load = useCallback((fresh: boolean) => {
    api.connections(fresh).then(setState, cause => toast.error((cause as Error).message))
  }, [])
  // A new `version` means the repositories changed, so the push check is done again.
  useEffect(() => load(version > 0), [load, version])

  async function save(kind: "claude" | "github" | "git" | "local" | "openrouter", body: object) {
    setState(await api.connect(kind, body))
    refreshConfig()
  }
  const saved = () => void toast.success(t("shell.connections.saved"))

  if (!state) return <Skeleton className="h-36" />
  const { claude, github, git, local, openrouter } = state
  const blocked = github.repositories.filter(repository => !repository.push)
  const githubOk = github.connected && blocked.length === 0
  const authorOk = Boolean(git.name && git.email)
  const missing = [!claude.connected && "Claude Code", !githubOk && "GitHub", !authorOk && t("shell.connections.author")].filter(Boolean)
  // OpenRouter's models with a provider named stay on pi whichever harness is chosen: Claude Code cannot name one.
  const pinned = openrouter?.harness === "claude-code" ? openrouter.models.filter(model => model.includes("@")) : []

  // The three places models are asked, each as it stands; the one entry for them sums them up. A place is well (green)
  // once it is set as it has to be; a local model that does not answer is set all the same, and only says so.
  const places = {
    claude: {
      ok: claude.connected,
      said: !claude.connected,
      status: claude.connected
        ? `${config?.model ?? t("common.defaultModel")} · ${claude.lastSuccess ? t("shell.connections.succeeded", { when: timeAgo(claude.lastSuccess) }) : t("shell.connections.neverRun")}`
        : t("shell.connections.disconnected"),
    },
    openrouter: {
      ok: openrouter ? !openrouter.error && openrouter.models.length > 0 : undefined,
      said: Boolean(openrouter && (openrouter.error || !openrouter.models.length)),
      status: !openrouter
        ? t("shell.connections.unset")
        : openrouter.error
          ? localize(openrouter.error)
          : openrouter.models.length
            ? openrouter.models.join(t("common.list.separator"))
            : t("shell.connections.openrouter.noModels"),
    },
    local: {
      ok: local ? true : undefined,
      said: Boolean(local?.error),
      status: local ? (local.error ? `${local.model} · ${localize(local.error)}` : `${local.model} · ${local.url}`) : t("shell.connections.unset"),
    },
  }
  const names = { claude: "Claude Code", openrouter: "OpenRouter", local: t("shell.connections.local.title") }
  const order = ["claude", "openrouter", "local"] as const
  // Each place that is set, by its name alone where there is nothing to say of it, with what there is where there is.
  const modelsStatus = order
    .filter(place => places[place].ok !== undefined)
    .map(place => (places[place].said ? t("shell.connections.about", { name: names[place], state: places[place].status }) : names[place]))
    .join(t("common.list.separator"))

  const entries: { entry: Entry; title: string; ok?: boolean; status: string }[] = [
    {
      entry: "github",
      title: "GitHub",
      ok: githubOk && authorOk,
      status:
        (!github.connected
          ? github.error
            ? localize(github.error)
            : t("shell.connections.disconnected")
          : blocked.length
            ? t("shell.connections.cannotPush", {
                login: github.login,
                repositories: blocked.map(repository => repository.name).join(t("common.list.separator")),
              })
            : t("shell.connections.canPush", {
                login: github.login,
                repositories: github.repositories.map(repository => repository.name).join(t("common.list.separator")),
              })) + (authorOk ? "" : ` · ${t("shell.connections.authorUnset")}`),
    },
    {
      entry: "models",
      title: t("shell.connections.models"),
      ok: order.every(place => places[place].ok !== false),
      status: modelsStatus,
    },
    {
      entry: "harness",
      title: t("shell.connections.harness.title"),
      // There is always a choice once a place to choose it for is set: pi, unless another was chosen.
      ok: local || openrouter ? true : undefined,
      status:
        [
          local && t("shell.connections.harness.place", { place: t("shell.connections.local.title"), harness: harnessName(local.harness) }),
          openrouter &&
            t("shell.connections.harness.place", { place: "OpenRouter", harness: harnessName(openrouter.harness) }) +
              (pinned.length ? t("shell.connections.harness.pinnedShort") : ""),
        ]
          .filter(Boolean)
          .join(" · ") || t("shell.connections.harness.none"),
    },
  ]
  const current = entries.find(candidate => candidate.entry === chosen) ?? entries.find(candidate => candidate.ok === false) ?? entries[0]

  return (
    <section className="flex flex-col gap-3">
      <p className="text-sm" role="status">
        {missing.length === 0 ? (
          <span className="text-muted-foreground">{t("shell.connections.ready")}</span>
        ) : (
          <>
            {t("shell.connections.needs.before")}
            <b>{missing.join(t("common.list.and"))}</b>
            {t("shell.connections.needs.after")}
          </>
        )}
      </p>
      <div className="grid items-start gap-6 @3xl/page:grid-cols-[16rem_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          <nav aria-label={t("shell.connections.list")}>
            <ul className="flex flex-col border">
              {entries.map(candidate => (
                <li key={candidate.entry} className="border-b last:border-b-0">
                  <button
                    type="button"
                    aria-current={candidate.entry === current.entry ? "true" : undefined}
                    onClick={() => setChosen(candidate.entry)}
                    className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-left hover:bg-muted/50 aria-[current]:bg-muted"
                  >
                    <Mark of={candidate.entry} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">{candidate.title}</span>
                      <span className="truncate text-xs text-muted-foreground">{candidate.status}</span>
                    </span>
                    {/* How it stands, apart from the mark: a mark is shown as its owner made it, with nothing laid on it. */}
                    <span
                      aria-hidden
                      className={cn(
                        "size-2 shrink-0",
                        candidate.ok === undefined ? "border border-foreground/40" : candidate.ok ? "bg-added" : "border border-foreground/60 bg-highlight",
                      )}
                    />
                    {candidate.ok === false && <span className="sr-only">{t("shell.connections.attention")}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </nav>
          <button
            type="button"
            onClick={() => load(true)}
            className="cursor-pointer self-start text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            {t("common.recheck")}
          </button>
        </div>

        {/* Drawn anew for each entry: what is typed into its fields belongs to that one. */}
        <section key={current.entry} aria-labelledby={`${id}-chosen`} className="min-w-0 border">
          <div className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2 pr-2 pl-3">
            <h2 id={`${id}-chosen`} className="text-sm font-medium">
              {current.title}
            </h2>
            <span role="status" className={cn("min-w-0 flex-1 text-xs", current.ok === false ? "text-foreground" : "text-muted-foreground")}>
              {current.status}
            </span>
          </div>

          {current.entry === "github" && (
            <>
              <Part>
                <Field
                  type="password"
                  placeholder="github_pat_…"
                  saved={github.masked}
                  onSave={token => save("github", { token }).then(saved)}
                  label={
                    <>
                      {t("shell.connections.githubToken")}
                      <a
                        href={NEW_TOKEN_URL}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-muted-foreground underline underline-offset-4 hover:text-foreground"
                      >
                        {t("shell.connections.createToken")} <ExternalLinkIcon className="size-3" />
                      </a>
                    </>
                  }
                />
              </Part>
              <Part>
                <span className="label">{t("shell.connections.author")}</span>
                <Author key={`${git.name}/${git.email}`} git={git} onSave={(name, email) => save("git", { name, email }).then(saved)} />
              </Part>
            </>
          )}

          {current.entry === "models" && (
            // A box each, apart from one another: three places, each set on its own.
            <div className="flex flex-col gap-3 border-t p-3">
              <Place of="claude" title={names.claude} {...places.claude}>
                <Field
                  type="password"
                  placeholder="sk-ant-oat01-…"
                  saved={claude.masked}
                  submit={claude.connected ? t("shell.connections.replace") : t("shell.connections.connect")}
                  onSave={token => save("claude", { token }).then(saved)}
                  label={
                    <>
                      {t("shell.connections.claudeToken.before")}
                      <code className="font-mono text-xs">claude setup-token</code>
                      {t("shell.connections.claudeToken.after")}
                      <button
                        type="button"
                        aria-label={t("shell.connections.copyCommand")}
                        onClick={() => navigator.clipboard.writeText("claude setup-token").then(() => toast.success(t("common.copied")))}
                        className="cursor-pointer text-muted-foreground hover:text-foreground"
                      >
                        <CopyIcon className="size-3.5" />
                      </button>
                    </>
                  }
                />
              </Place>
              <Place of="openrouter" title={names.openrouter} {...places.openrouter}>
                <Field
                  type="password"
                  placeholder="sk-or-v1-…"
                  saved={openrouter?.masked}
                  submit={openrouter ? t("shell.connections.replace") : t("shell.connections.connect")}
                  onSave={key => save("openrouter", { key }).then(saved)}
                  label={
                    <>
                      {t("shell.connections.openrouter.key")}
                      <a
                        href={ROUTER_KEYS_URL}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-muted-foreground underline underline-offset-4 hover:text-foreground"
                      >
                        {t("shell.connections.createToken")} <ExternalLinkIcon className="size-3" />
                      </a>
                    </>
                  }
                />
                {openrouter && <RoutedModels models={openrouter.models} onSave={models => save("openrouter", { models }).then(saved)} />}
              </Place>
              <Place of="local" title={names.local} {...places.local}>
                <LocalModel key={`${local?.url}/${local?.model}`} local={local} onSave={(url, model) => save("local", { url, model }).then(saved)} />
              </Place>
            </div>
          )}

          {current.entry === "harness" && (
            <>
              {local && (
                <Part>
                  <HarnessChoice place={t("shell.connections.local.title")} harness={local.harness} onSave={harness => save("local", { harness })} />
                </Part>
              )}
              {openrouter && (
                <Part>
                  <HarnessChoice
                    place="OpenRouter"
                    harness={openrouter.harness}
                    note={pinned.length ? t("shell.connections.harness.pinned", { models: pinned.join(t("common.list.separator")) }) : undefined}
                    onSave={harness => save("openrouter", { harness })}
                  />
                </Part>
              )}
              <Part>
                <p className="text-xs text-pretty text-muted-foreground">
                  {!local && !openrouter && `${t("shell.connections.harness.none")} `}
                  {t("shell.connections.harness.hint")}
                  <a
                    href={CLAUDE_CODE_TERMS_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground"
                  >
                    {t("shell.connections.harness.terms")} <ExternalLinkIcon className="size-3" />
                  </a>
                  {t("shell.connections.harness.after")}
                </p>
              </Part>
            </>
          )}
        </section>
      </div>
    </section>
  )
}
