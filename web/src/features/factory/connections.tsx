import { useCallback, useEffect, useId, useRef, useState } from "react"
import { CopyIcon, ExternalLinkIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Row } from "@/features/factory/setting-row"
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

/** The terms Claude Code is used under, which are Anthropic's. */
const CLAUDE_CODE_TERMS_URL = "https://www.anthropic.com/legal/commercial-terms"

const SOURCE = {
  saved: () => t("shell.connections.source.saved"),
  env: () => t("shell.connections.source.env"),
  gh: () => t("shell.connections.source.gh"),
  gitconfig: () => t("shell.connections.source.gitconfig"),
} as const

/** One labelled field and its save button. A refusal is shown under the field, where the fix is. */
function Field({
  label,
  type = "text",
  placeholder,
  submit = t("common.save"),
  onSave,
}: {
  label: React.ReactNode
  type?: "text" | "password"
  placeholder?: string
  submit?: string
  onSave: (value: string) => Promise<void>
}) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState("")
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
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
      <div className="flex gap-2">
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
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? t("common.checking") : submit}
        </Button>
      </div>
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
        <Button type="submit" size="sm">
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
        <Button type="submit" size="sm">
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
 * Which agent runs the stages on a model of a place: pi, or Claude Code pointed at the place. Native radio buttons
 * in a group named by its legend; a choice is saved as it is made, and the group waits until it is.
 */
function HarnessChoice({ harness, note, onSave }: { harness: Harness; note?: string; onSave: (harness: Harness) => Promise<void> }) {
  const name = useId()
  const [busy, setBusy] = useState(false)
  return (
    <fieldset disabled={busy} className="flex flex-col gap-1.5">
      <legend className="text-sm">{t("shell.connections.harness.title")}</legend>
      <div className="flex flex-wrap gap-x-5 gap-y-1">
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
                    () => void toast.success(t("shell.connections.harness.saved", { harness: harnessName(option) })),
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
      <p className="text-xs text-pretty text-muted-foreground">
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
        {note && ` ${note}`}
      </p>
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
 * The models to offer from OpenRouter, a row each: OpenRouter's name for the model, and the provider that is to
 * serve it where one is chosen. Which providers a model has is asked of OpenRouter once the model is named, and
 * offered as the field is typed in; a provider that does not call tools is left out, since no stage runs on one.
 */
function RoutedModels({ models, onSave }: { models: string[]; onSave: (models: string) => Promise<void> }) {
  const id = useId()
  const [offers, setOffers] = useState<Offer[]>(() => (models.length ? models.map(offerOf) : [{ model: "", provider: "" }]))
  const [served, setServed] = useState<Record<string, RoutedProvider[]>>({})
  const [problem, setProblem] = useState<{ row?: number; text: string }>()
  const [saving, setSaving] = useState(false)
  const asked = useRef(new Set<string>())

  /** Ask which providers serve a model, once for each name. */
  const look = (model: string, row?: number) => {
    const name = model.trim()
    if (!name || asked.current.has(name)) return
    asked.current.add(name)
    api.routedProviders(name).then(
      result => setServed(known => ({ ...known, [name]: result.providers })),
      cause => {
        asked.current.delete(name)
        // A name OpenRouter does not know is said where it was typed; a saved one is said when it is saved again.
        if (row !== undefined) setProblem({ row, text: (cause as Error).message })
      },
    )
  }
  // Asked when the operator comes to the form, by pointer or by keyboard, not when the page opens: most visits to the settings are not for this.
  const lookAll = () => {
    for (const offer of offers) look(offer.model)
  }

  const change = (row: number, part: Partial<Offer>) => {
    setOffers(list => list.map((offer, at) => (at === row ? { ...offer, ...part } : offer)))
    setProblem(undefined)
  }

  return (
    <form
      className="flex flex-col gap-1.5"
      onPointerEnter={lookAll}
      onFocus={lookAll}
      onSubmit={event => {
        event.preventDefault()
        if (saving) return
        setSaving(true)
        const names = offers
          .map(offer => ({ model: offer.model.trim(), provider: offer.provider.trim() }))
          .filter(offer => offer.model)
          .map(offer => (offer.provider ? `${offer.model}@${offer.provider}` : offer.model))
        onSave(names.join(" "))
          .catch(cause => setProblem({ text: (cause as Error).message }))
          .finally(() => setSaving(false))
      }}
    >
      <fieldset className="flex min-w-0 flex-col gap-1.5">
        <legend className="float-left mb-1 flex w-full flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          {t("shell.connections.openrouter.models")}
          <a
            href={ROUTER_MODELS_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            {t("shell.connections.openrouter.list")} <ExternalLinkIcon className="size-3" />
          </a>
        </legend>
        <div className="flex gap-2 text-xs text-muted-foreground">
          <span id={`${id}-model`} className="min-w-0 flex-[1.6]">
            {t("shell.connections.openrouter.model")}
          </span>
          <span id={`${id}-provider`} className="min-w-0 flex-1">
            {t("shell.connections.openrouter.provider")}
          </span>
          <span className="w-8 shrink-0" />
        </div>
        {offers.map((offer, row) => (
          <div key={row} className="flex gap-2">
            <Input
              aria-labelledby={`${id}-model`}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder="author/model"
              value={offer.model}
              aria-invalid={problem?.row === row ? true : undefined}
              aria-describedby={problem ? `${id}-error` : `${id}-hint`}
              onChange={event => change(row, { model: event.target.value })}
              onBlur={() => look(offer.model, row)}
              className="h-8 min-w-0 flex-[1.6] font-mono text-xs"
            />
            <Input
              aria-labelledby={`${id}-provider`}
              list={`${id}-providers-${row}`}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={t("shell.connections.openrouter.anyProvider")}
              value={offer.provider}
              aria-describedby={`${id}-hint`}
              onChange={event => change(row, { provider: event.target.value })}
              className="h-8 min-w-0 flex-1 font-mono text-xs placeholder:font-sans"
            />
            <datalist id={`${id}-providers-${row}`}>
              {(served[offer.model.trim()] ?? [])
                .filter(provider => provider.tools)
                .map(provider => (
                  <option
                    key={provider.slug}
                    value={provider.slug}
                    label={
                      t("shell.connections.openrouter.served", {
                        slug: provider.slug,
                        input: dollars(provider.input),
                        output: dollars(provider.output),
                      }) + (provider.quantization ? ` · ${provider.quantization}` : "")
                    }
                  />
                ))}
            </datalist>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={
                offer.model.trim() ? t("shell.connections.openrouter.remove", { model: offer.model.trim() }) : t("shell.connections.openrouter.removeEmpty")
              }
              onClick={() => {
                setOffers(list => (list.length > 1 ? list.filter((_, at) => at !== row) : [{ model: "", provider: "" }]))
                setProblem(undefined)
              }}
              className="shrink-0 text-muted-foreground"
            >
              <XIcon />
            </Button>
          </div>
        ))}
      </fieldset>
      {problem && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {problem.text}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" onClick={() => setOffers(list => [...list, { model: "", provider: "" }])}>
          {t("shell.connections.openrouter.add")}
        </Button>
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? t("common.checking") : t("common.save")}
        </Button>
      </div>
      <p id={`${id}-hint`} className="text-xs text-pretty text-muted-foreground">
        {t("shell.connections.openrouter.hint")}
      </p>
    </form>
  )
}

/** A note on what is in use now, with the way back when it was set here. */
function InUse({ source, onClear }: { source: keyof typeof SOURCE | null; onClear?: () => void }) {
  if (!source) return null
  return (
    <p className="text-xs text-muted-foreground">
      {t("shell.connections.inUse", { source: SOURCE[source]() })}
      {source === "saved" && onClear && (
        <button type="button" onClick={onClear} className="cursor-pointer underline underline-offset-4 hover:text-foreground">
          {t("shell.connections.undo")}
        </button>
      )}
    </p>
  )
}

/** The three things actor needs before it can take a task, and nothing else. */
export function ConnectionsSection({ version = 0 }: { version?: number }) {
  const { config, refreshConfig } = useFactory()
  const [state, setState] = useState<Connections>()

  const load = useCallback((fresh: boolean) => {
    api.connections(fresh).then(setState, cause => toast.error((cause as Error).message))
  }, [])
  // A new `version` means the repositories changed, so the push check is done again.
  useEffect(() => load(version > 0), [load, version])

  async function save(kind: "claude" | "github" | "git" | "local" | "openrouter", body: object) {
    setState(await api.connect(kind, body))
    refreshConfig()
  }

  if (!state) return <Skeleton className="h-36" />
  const { claude, github, git, local, openrouter } = state
  const blocked = github.repositories.filter(repository => !repository.push)
  const githubOk = github.connected && blocked.length === 0
  const authorOk = Boolean(git.name && git.email)
  const missing = [!claude.connected && "Claude Code", !githubOk && "GitHub", !authorOk && t("shell.connections.author")].filter(Boolean)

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
      <div className="flex flex-col divide-y border">
        <Row
          group="connection"
          title="Claude Code"
          ok={claude.connected}
          status={
            claude.connected
              ? `${config?.model ?? t("common.defaultModel")} · ${claude.lastSuccess ? t("shell.connections.succeeded", { when: timeAgo(claude.lastSuccess) }) : t("shell.connections.neverRun")}`
              : t("shell.connections.disconnected")
          }
        >
          {close => (
            <>
              <Field
                type="password"
                placeholder="sk-ant-oat01-…"
                submit={claude.connected ? t("shell.connections.replace") : t("shell.connections.connect")}
                onSave={token => save("claude", { token }).then(close)}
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
              <InUse source={claude.source} onClear={() => void save("claude", { token: "" })} />
            </>
          )}
        </Row>

        <Row
          group="connection"
          title="GitHub"
          ok={githubOk}
          status={
            !github.connected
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
                  })
          }
        >
          {close => (
            <>
              <Field
                type="password"
                placeholder="github_pat_…"
                onSave={token => save("github", { token }).then(close)}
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
              <InUse source={github.source} onClear={() => void save("github", { token: "" })} />
            </>
          )}
        </Row>

        <Row
          group="connection"
          title={t("shell.connections.author")}
          ok={authorOk}
          status={authorOk ? `${git.name} <${git.email}>` : t("shell.connections.unset")}
        >
          {close => (
            <>
              <Author key={`${git.name}/${git.email}`} git={git} onSave={(name, email) => save("git", { name, email }).then(close)} />
              <InUse source={git.source} onClear={() => void save("git", { name: "", email: "" })} />
            </>
          )}
        </Row>
        <Row
          group="connection"
          title={t("shell.connections.local.title")}
          ok={local ? !local.error : undefined}
          status={
            local
              ? local.error
                ? `${local.model} · ${localize(local.error)}`
                : `${local.model} · ${local.url} · ${harnessName(local.harness)}`
              : t("shell.connections.unset")
          }
        >
          {close => (
            <>
              <LocalModel key={`${local?.url}/${local?.model}`} local={local} onSave={(url, model) => save("local", { url, model }).then(close)} />
              {local && <HarnessChoice harness={local.harness} onSave={harness => save("local", { harness })} />}
              {local && (
                <p className="text-xs text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => void save("local", { url: "", model: "" })}
                    className="cursor-pointer underline underline-offset-4 hover:text-foreground"
                  >
                    {t("shell.connections.undo")}
                  </button>
                </p>
              )}
            </>
          )}
        </Row>
        <Row
          group="connection"
          title="OpenRouter"
          ok={openrouter ? !openrouter.error && openrouter.models.length > 0 : undefined}
          status={
            !openrouter
              ? t("shell.connections.unset")
              : openrouter.error
                ? localize(openrouter.error)
                : openrouter.models.length
                  ? `${openrouter.models.join(t("common.list.separator"))} · ${harnessName(openrouter.harness)}`
                  : t("shell.connections.openrouter.noModels")
          }
        >
          {close => (
            <>
              <Field
                type="password"
                placeholder="sk-or-v1-…"
                submit={openrouter ? t("shell.connections.replace") : t("shell.connections.connect")}
                onSave={key => save("openrouter", { key })}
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
              {openrouter && (
                <>
                  <RoutedModels key={openrouter.models.join(" ")} models={openrouter.models} onSave={models => save("openrouter", { models }).then(close)} />
                  <HarnessChoice harness={openrouter.harness} note={t("shell.connections.harness.held")} onSave={harness => save("openrouter", { harness })} />
                  <InUse source="saved" onClear={() => void save("openrouter", { key: "" })} />
                </>
              )}
            </>
          )}
        </Row>
      </div>
      <button
        type="button"
        onClick={() => load(true)}
        className="cursor-pointer self-start text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
      >
        {t("common.recheck")}
      </button>
    </section>
  )
}
