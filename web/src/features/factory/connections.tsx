import { useCallback, useEffect, useId, useRef, useState } from "react"
import { CopyIcon, ExternalLinkIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { Row } from "@/features/factory/setting-row"
import { useFactory } from "@/hooks/use-factory"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import type { Connections } from "@/lib/types"
import { timeAgo } from "@/lib/format"

/** The page a fine-grained GitHub token is made on. */
const NEW_TOKEN_URL = "https://github.com/settings/personal-access-tokens/new"

/** Where OpenRouter's keys are made, and where its models are listed with their names. */
const ROUTER_KEYS_URL = "https://openrouter.ai/settings/keys"
const ROUTER_MODELS_URL = "https://openrouter.ai/models"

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

/** The models to offer from OpenRouter, by OpenRouter's names for them. */
function RoutedModels({ models, onSave }: { models: string[]; onSave: (models: string) => Promise<void> }) {
  const id = useId()
  const [value, setValue] = useState(models.join(" "))
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={event => {
        event.preventDefault()
        if (saving) return
        setSaving(true)
        onSave(value)
          .catch(cause => setError((cause as Error).message))
          .finally(() => setSaving(false))
      }}
    >
      <label htmlFor={id} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        {t("shell.connections.openrouter.models")}
        <a
          href={ROUTER_MODELS_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          {t("shell.connections.openrouter.list")} <ExternalLinkIcon className="size-3" />
        </a>
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          autoComplete="off"
          spellCheck={false}
          placeholder="author/model author/model"
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error ${id}-hint` : `${id}-hint`}
          onChange={event => {
            setValue(event.target.value)
            setError(undefined)
          }}
          className="h-8 min-w-0 flex-1 font-mono text-xs"
        />
        <Button type="submit" size="sm" disabled={saving}>
          {saving ? t("common.checking") : t("common.save")}
        </Button>
      </div>
      {error && (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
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
          status={local ? (local.error ? `${local.model} · ${localize(local.error)}` : `${local.model} · ${local.url}`) : t("shell.connections.unset")}
        >
          {close => (
            <>
              <LocalModel key={`${local?.url}/${local?.model}`} local={local} onSave={(url, model) => save("local", { url, model }).then(close)} />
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
                  ? openrouter.models.join(t("common.list.separator"))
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
