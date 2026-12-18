import { useCallback, useId, useState } from "react"
import { CopyIcon, XIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { ACTION, ListAndPanel, Panel, Part } from "@/features/factory/settings"
import type { Entry } from "@/features/factory/settings"
import { href } from "@/hooks/use-route"
import { usePolling } from "@/hooks/use-polling"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import type { Node, Nodes } from "@/lib/types"
import { size, timeAgo } from "@/lib/format"

const TOOLS = ["docker", "devcontainer", "git", "gh"] as const

/** The last entry's key, how another node joins: no node's name, since a name cannot start with "+". */
const ADD = "+add"

/** One labelled amount of a node's limits. */
function Amount({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (value: string) => void; placeholder: string }) {
  const id = useId()
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
      <label htmlFor={id} className="text-sm">
        {label}
      </label>
      <Input
        id={id}
        value={value}
        onChange={event => onChange(event.target.value)}
        placeholder={placeholder}
        inputMode="decimal"
        autoComplete="off"
        className="h-8 font-mono text-xs"
      />
    </div>
  )
}

/** How much of a node tasks may use. */
function Limits({ node, onSaved }: { node: Node; onSaved: () => void }) {
  const [cpus, setCpus] = useState(node.cpus?.toString() ?? "")
  const [memory, setMemory] = useState(node.memory?.toString() ?? "")
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={async event => {
        event.preventDefault()
        setSaving(true)
        try {
          await api.limitNode(node.name, { cpus: cpus.trim() || null, memory: memory.trim() || null })
          setError(undefined)
          toast.success(t("common.saved"))
          onSaved()
        } catch (cause) {
          setError((cause as Error).message)
        } finally {
          setSaving(false)
        }
      }}
    >
      <div className="flex flex-wrap items-end gap-2">
        <Amount
          label={t("shell.nodes.cpus")}
          value={cpus}
          onChange={setCpus}
          placeholder={node.status ? t("shell.nodes.cpusAll", { cpus: node.status.cpus }) : t("shell.nodes.all")}
        />
        <Amount
          label={t("shell.nodes.memory")}
          value={memory}
          onChange={setMemory}
          placeholder={node.status ? t("shell.nodes.memoryShare", { amount: Math.floor((node.status.memory / 2 ** 30) * 0.8) }) : t("shell.nodes.share")}
        />
        <Button type="submit" size="sm" disabled={saving} className={ACTION}>
          {t("common.save")}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs whitespace-pre-line text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}

/** A node's panel: how it stands, what it keeps between tasks, what tasks may use of it, and the way to take it off. */
function Details({ node, onChanged }: { node: Node; onChanged: () => void }) {
  const [error, setError] = useState<string>()
  const status = node.status
  const missing = status ? TOOLS.filter(tool => !status.tools[tool]) : []
  const remove = (action: Promise<unknown>) =>
    action.then(
      () => (setError(undefined), toast.success(t("common.saved")), onChanged()),
      cause => setError((cause as Error).message),
    )
  return (
    <>
      <Part>
        {node.error && (
          <p role="alert" className="text-xs whitespace-pre-line text-destructive">
            {localize(node.error)}
          </p>
        )}
        {status && !status.online && (
          <p role="alert" className="text-xs text-destructive">
            {t("shell.nodes.offline")}
          </p>
        )}
        {missing.length > 0 && (
          <p role="alert" className="text-xs text-destructive">
            {t("shell.nodes.missingTools", { tools: missing.join(t("common.list.separator")) })}
          </p>
        )}
        <dl className="grid grid-cols-[9rem_1fr] gap-y-1.5 text-xs">
          <dt className="text-muted-foreground">{t("shell.nodes.lastSeen")}</dt>
          <dd>{node.there ? t("shell.nodes.connected") : node.seenAt ? timeAgo(node.seenAt) : "—"}</dd>
          {status && (
            <>
              <dt className="text-muted-foreground">{t("shell.nodes.docker")}</dt>
              <dd>
                {t("shell.nodes.dockerAmount", { cpus: status.cpus, memory: size(status.memory) })}
                {status.available !== null && t("shell.nodes.dockerAvailable", { available: size(status.available) })}
              </dd>
              {status.pool && (
                <>
                  <dt className="text-muted-foreground">{t("shell.nodes.pool")}</dt>
                  <dd>{t("shell.nodes.poolAmount", { memory: size(status.pool.memory) })}</dd>
                </>
              )}
              {status.disk && (
                <>
                  <dt className="text-muted-foreground">{t("shell.nodes.disk")}</dt>
                  <dd>{t("shell.nodes.diskAmount", { free: size(status.disk.free), total: size(status.disk.total) })}</dd>
                </>
              )}
            </>
          )}
          {node.tasks.length > 0 && (
            <>
              <dt className="text-muted-foreground">{t("shell.nodes.running")}</dt>
              <dd className="flex flex-col gap-0.5">
                {node.tasks.map(task => (
                  <a key={task.id} href={href({ page: "task", id: task.id })} className="underline underline-offset-4">
                    {task.title}
                  </a>
                ))}
              </dd>
            </>
          )}
          {node.kept > 0 && (
            <>
              <dt className="text-muted-foreground">{t("shell.nodes.kept")}</dt>
              <dd>{t("shell.nodes.keptAmount", { count: node.kept })}</dd>
            </>
          )}
        </dl>
      </Part>
      {status && status.caches.length + status.snapshots.length > 0 && (
        <Part>
          <span className="label">{t("shell.nodes.stored")}</span>
          <ul className="flex flex-col divide-y border text-xs">
            {status.snapshots.map(snapshot => (
              <li key={snapshot.image} className="flex min-h-10 items-center gap-3 py-1 pr-1 pl-2.5">
                <span className="min-w-0 flex-1 truncate font-mono">
                  {snapshot.repository} <span className="text-muted-foreground">{t("shell.nodes.snapshot")}</span>
                </span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{snapshot.size === null ? "—" : size(snapshot.size)}</span>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("shell.nodes.removeSnapshot", { repository: snapshot.repository })}
                  onClick={() => void remove(api.removeSnapshot(node.name, snapshot.image))}
                  className="text-muted-foreground"
                >
                  <XIcon />
                </Button>
              </li>
            ))}
            {status.caches.map(cache => (
              <li key={cache.volume} className="flex min-h-10 items-center gap-3 py-1 pr-1 pl-2.5">
                <span className="min-w-0 flex-1 truncate font-mono">
                  {cache.repository} <span className="text-muted-foreground">{cache.path}</span>
                </span>
                <span className="shrink-0 text-muted-foreground tabular-nums">{cache.size === null ? "—" : size(cache.size)}</span>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("shell.nodes.removeCache", { repository: cache.repository, path: cache.path })}
                  onClick={() => void remove(api.removeCache(node.name, cache.volume))}
                  className="text-muted-foreground"
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">{t("shell.nodes.storedHelp")}</p>
        </Part>
      )}
      <Part>
        <Limits key={`${node.cpus}/${node.memory}`} node={node} onSaved={onChanged} />
      </Part>
      <Part>
        <button
          type="button"
          onClick={() => void remove(api.removeNode(node.name))}
          className="cursor-pointer self-start text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
        >
          {t("shell.nodes.removeNode")}
        </button>
        {error && (
          <p role="alert" className="text-xs whitespace-pre-line text-destructive">
            {error}
          </p>
        )}
      </Part>
    </>
  )
}

/**
 * Where tasks run: the machines that have joined, as a list beside the panel of the one chosen, with how another one
 * joins as the last entry. The first that needs the operator is the one shown until another is chosen.
 */
export function NodesSection() {
  const [data, setData] = useState<Nodes>()
  const [error, setError] = useState<string>()
  const [chosen, setChosen] = useState<string>()
  const load = useCallback((fresh = false) => {
    api.nodes(fresh).then(
      next => (setData(next), setError(undefined)),
      cause => setError((cause as Error).message),
    )
  }, [])
  const poll = useCallback(() => load(), [load])
  usePolling(poll, 10000)

  const nodes = data?.nodes ?? []
  const entries: Entry[] = [
    ...nodes.map(node => ({
      key: node.name,
      title: node.name,
      ok: node.there && !node.error && Boolean(node.status?.online) && TOOLS.every(tool => node.status?.tools[tool]),
      status: !node.there
        ? node.seenAt
          ? t("shell.nodes.silent", { when: timeAgo(node.seenAt) })
          : t("shell.nodes.neverSeen")
        : node.capacity
          ? [
              `${node.capacity.cpus} CPU · ${node.capacity.memory} GiB`,
              node.tasks.length ? t("shell.nodes.busy", { count: node.tasks.length, cpus: node.used.cpus, memory: node.used.memory }) : t("shell.nodes.free"),
              node.status?.disk ? t("shell.nodes.diskFree", { free: size(node.status.disk.free) }) : "",
            ]
              .filter(Boolean)
              .join(" · ")
          : node.error
            ? localize(node.error).split("\n")[0]
            : t("common.checking"),
    })),
    { key: ADD, title: t("shell.nodes.add.title"), ok: nodes.length === 0 ? false : undefined, status: t("shell.nodes.add.summary") },
  ]
  const current = entries.find(entry => entry.key === chosen) ?? entries.find(entry => entry.ok === false) ?? entries[0]
  const node = nodes.find(candidate => candidate.name === current.key)

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline gap-3">
        <h2 className="text-sm">{t("shell.nodes.title")}</h2>
        <p className="text-xs text-muted-foreground">{t("shell.nodes.hint")}</p>
      </div>
      {error && !data && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
      {!data && !error && <Skeleton className="h-12" />}
      {data && (
        <ListAndPanel
          label={t("shell.nodes.title")}
          entries={entries}
          current={current.key}
          onChoose={setChosen}
          below={
            <button
              type="button"
              onClick={() => load(true)}
              className="cursor-pointer self-start text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
            >
              {t("common.recheck")}
            </button>
          }
        >
          <Panel key={current.key} entry={current}>
            {node ? (
              <Details node={node} onChanged={() => load(true)} />
            ) : (
              <>
                <Part>
                  <p className="text-xs text-muted-foreground">{t("shell.nodes.add.help")}</p>
                  <div className="flex items-start gap-2">
                    <code className="min-w-0 flex-1 border bg-muted/40 px-2.5 py-2 font-mono text-xs break-all">{data.join.command}</code>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => navigator.clipboard.writeText(data.join.command).then(() => toast.success(t("common.copied")))}
                      className={ACTION}
                    >
                      <CopyIcon /> {t("common.copy")}
                    </Button>
                  </div>
                  {!data.join.image && (
                    <p role="alert" className="text-xs text-destructive">
                      {t("shell.nodes.add.noImage")}
                    </p>
                  )}
                </Part>
                <Part>
                  <p className="text-xs text-muted-foreground">
                    {t("shell.nodes.add.names.name")}
                    <code className="font-mono">ACTOR_NODE_NAME</code>
                    {t("shell.nodes.add.names.data")}
                    <code className="font-mono">ACTOR_DATA</code>
                    {t("shell.nodes.add.names.defaults")}
                    <code className="font-mono">~/actor</code>
                    {t("shell.nodes.add.names.end")}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      api.renewJoinToken().then(
                        () => load(),
                        cause => setError((cause as Error).message),
                      )
                    }
                    className="cursor-pointer self-start text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
                  >
                    {t("shell.nodes.add.renewToken")}
                  </button>
                </Part>
              </>
            )}
          </Panel>
        </ListAndPanel>
      )}
    </section>
  )
}
