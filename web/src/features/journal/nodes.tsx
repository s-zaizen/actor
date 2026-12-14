import { Legend, TimeChart } from "@/features/journal/charts"
import { slotLabel } from "@/features/journal/shared"
import type { Range } from "@/features/journal/shared"
import { t } from "@/i18n"
import type { Sample } from "@/lib/types"

/** A node over the span: its memory and its CPUs, each as what the tasks at work were given against what the node held in all. */
export function NodeCharts({ node, samples, range }: { node: string; samples: Sample[]; range: Range }) {
  const times = samples.map(sample => Date.parse(sample.at))
  const when = (time: number) => slotLabel(range, time)
  const last = samples.at(-1)
  const memory = [
    { label: t("journal.nodes.memoryAll"), tone: "context" as const, values: samples.map(sample => sample.memory_used) },
    { label: t("journal.nodes.tasks"), tone: "accent" as const, values: samples.map(sample => sample.memory_tasks) },
  ]
  const cpus = [
    { label: t("journal.nodes.load"), tone: "context" as const, values: samples.map(sample => sample.load) },
    { label: t("journal.nodes.tasks"), tone: "accent" as const, values: samples.map(sample => sample.cpus_tasks) },
  ]
  return (
    <li className="flex flex-col gap-4 px-4 py-4">
      <span className="font-mono text-sm">{node}</span>
      <div className="grid gap-x-8 gap-y-5 @2xl/page:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-xs font-medium">{t("journal.nodes.memory")}</h3>
            <Legend series={memory} />
          </div>
          <TimeChart
            label={t("journal.nodes.memoryChart", { node })}
            times={times}
            series={memory}
            limit={last?.memory_total ?? 0}
            limitLabel={t("journal.nodes.installed")}
            format={value => String(Math.round(value))}
            when={when}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-xs font-medium">{t("journal.nodes.cpu")}</h3>
            <Legend series={cpus} />
          </div>
          <TimeChart
            label={t("journal.nodes.cpuChart", { node })}
            times={times}
            series={cpus}
            limit={last?.cpus_total ?? 0}
            limitLabel={t("journal.nodes.cores")}
            format={value => (Number.isInteger(value) ? String(value) : value.toFixed(1))}
            when={when}
          />
        </div>
      </div>
    </li>
  )
}
