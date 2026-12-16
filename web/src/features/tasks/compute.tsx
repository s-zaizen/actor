import { useCallback, useState } from "react"
import { cn } from "cn"

import { usePolling } from "@/hooks/use-polling"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import type { Node } from "@/lib/types"

const GIB = 1024 ** 3

/** Half a CPU or 1.5 GiB would be lost in a whole number. */
const amount = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1))

/** What is taken out of what there is, as a short bar: what the tasks at work were given, then whatever else holds some. */
function Bar({ tasks, other = 0, total, className }: { tasks: number; other?: number; total: number; className?: string }) {
  const share = (value: number) => `${total > 0 ? Math.min(100, (value / total) * 100) : 0}%`
  return (
    <span aria-hidden className={cn("flex h-1.5 bg-muted", className)}>
      <span className="bg-brand" style={{ width: share(tasks) }} />
      <span className="bg-foreground/30" style={{ width: share(other) }} />
    </span>
  )
}

/** A machine's memory in GiB: all of it, and what is held besides the tasks at work (a model runtime, the environments kept for review). */
const memoryOf = (node: Node) => {
  const status = node.status
  const total = status ? status.memory / GIB : 0
  return { total, other: status && status.available !== null ? Math.max(0, (status.memory - status.available) / GIB - node.used.memory) : 0 }
}

/** All machines that answer, added up. */
function TotalLine({ nodes }: { nodes: Node[] }) {
  const up = nodes.filter(node => node.status && node.capacity)
  const sum = (value: (node: Node) => number) => up.reduce((all, node) => all + value(node), 0)
  const memory = { tasks: sum(node => node.used.memory), other: sum(node => memoryOf(node).other), total: sum(node => memoryOf(node).total) }
  const cpus = { tasks: sum(node => node.used.cpus), total: sum(node => node.capacity!.cpus) }
  return (
    <li className="flex items-center gap-2 border-b pb-1.5 font-mono text-[0.6875rem] leading-none text-muted-foreground tabular-nums">
      <span aria-hidden className="size-1.5" />
      <span className="w-[7ch] text-foreground">{t("shell.compute.total")}</span>
      <Bar tasks={memory.tasks} other={memory.other} total={memory.total} className="w-16" />
      <span className="w-[5.5rem]">{t("shell.compute.memory", { used: Math.round(memory.tasks + memory.other), total: Math.round(memory.total) })}</span>
      <Bar tasks={cpus.tasks} total={cpus.total} className="w-8" />
      <span className="w-12">{t("shell.compute.cpus", { used: amount(cpus.tasks), total: amount(cpus.total) })}</span>
    </li>
  )
}

function NodeLine({ node }: { node: Node }) {
  const status = node.status
  const { total, other } = memoryOf(node)
  const said =
    status && node.capacity
      ? t("shell.compute.said", {
          name: node.name,
          working: node.tasks.length,
          memoryTasks: amount(node.used.memory),
          memoryOther: Math.round(other),
          memoryTotal: Math.round(total),
          cpus: amount(node.used.cpus),
          cpusTotal: amount(node.capacity.cpus),
        })
      : `${node.name}: ${node.error ? localize(node.error) : t("shell.compute.noAnswer")}`
  return (
    <li title={said} className="flex items-center gap-2 font-mono text-[0.6875rem] leading-none text-muted-foreground tabular-nums">
      <span className="sr-only">{said}</span>
      <span aria-hidden className={cn("size-1.5", !node.there ? "bg-destructive" : node.tasks.length ? "animate-pulse bg-brand" : "bg-foreground/40")} />
      <span aria-hidden className="w-[7ch] text-foreground">
        {node.name}
      </span>
      {status && node.capacity ? (
        <>
          <Bar tasks={node.used.memory} other={other} total={total} className="w-16" />
          <span aria-hidden className="w-[5.5rem]">
            {t("shell.compute.memory", { used: Math.round(node.used.memory + other), total: Math.round(total) })}
          </span>
          <Bar tasks={node.used.cpus} total={node.capacity.cpus} className="w-8" />
          <span aria-hidden className="w-12">
            {t("shell.compute.cpus", { used: amount(node.used.cpus), total: amount(node.capacity.cpus) })}
          </span>
        </>
      ) : (
        <span aria-hidden className="text-destructive">
          {t("shell.compute.noAnswer")}
        </span>
      )}
    </li>
  )
}

/** The machines as they stand, asked again every ten seconds; nothing before the first answer. */
export function useNodes(): Node[] | undefined {
  const [nodes, setNodes] = useState<Node[]>()
  // A failed poll keeps the last answer; the next one corrects it.
  const load = useCallback(
    () =>
      void api.nodes().then(
        next => setNodes(next.nodes),
        () => undefined,
      ),
    [],
  )
  usePolling(load, 10000, { hiddenMs: 60000 })
  return nodes
}

/**
 * The machines the tasks run on, in a corner: per machine, the memory and the CPUs the tasks at work were
 * given (blue) and what else holds memory there (grey). The settings page has the rest.
 */
export function Compute({ nodes, className }: { nodes?: Node[]; className?: string }) {
  if (!nodes?.length) return null
  return (
    <a
      href="#/factory"
      aria-label={t("shell.compute.title")}
      className={cn("outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring", className)}
    >
      <ul className="flex flex-col gap-1.5">
        {nodes.length > 1 && <TotalLine nodes={nodes} />}
        {nodes.map(node => (
          <NodeLine key={node.name} node={node} />
        ))}
      </ul>
    </a>
  )
}
