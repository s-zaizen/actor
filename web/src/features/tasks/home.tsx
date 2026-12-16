import { Brand, Page } from "@/components/page"
import { Skeleton } from "@/components/ui/skeleton"
import { Composer } from "@/features/tasks/composer"
import { Compute, useNodes } from "@/features/tasks/compute"
import { Heading } from "@/features/tasks/heading"
import { heatOf, loadOf } from "@/features/tasks/load"
import { Marks } from "@/features/tasks/marks"
import { TaskRow } from "@/features/tasks/task-row"
import { useFactory } from "@/hooks/use-factory"
import { t } from "@/i18n"
import type { Task } from "@/lib/types"
import { awaitsMerge, isActive, needsAttention } from "@/lib/status"

function Section({ index, title, hint, tasks }: { index: string; title: string; hint?: string; tasks: Task[] }) {
  if (tasks.length === 0) return null
  return (
    <section className="flex flex-col gap-2">
      <Heading index={index} count={tasks.length} note={hint}>
        {title}
      </Heading>
      <div className="flex flex-col divide-y border">
        {tasks.map(task => (
          <TaskRow key={task.id} task={task} />
        ))}
      </div>
    </section>
  )
}

export function HomePage() {
  const { config, tasks, loaded } = useFactory()
  const nodes = useNodes()
  const waiting = tasks.filter(needsAttention)
  const active = tasks.filter(task => isActive(task.status))
  const merging = tasks.filter(awaitsMerge)
  const finished = tasks.filter(task => task.status === "done" && !awaitsMerge(task)).slice(0, 10)

  return (
    <Page>
      <Brand heat={heatOf(loadOf(nodes ?? []))} className="self-center text-4xl @xl/page:text-5xl" />
      <div className="flex flex-col gap-5">
        <div className="flex items-end justify-between gap-6">
          <h1 tabIndex={-1} className="text-3xl">
            {t("shell.home.heading")}
          </h1>
          <Compute nodes={nodes} className="hidden shrink-0 py-1.5 @xl/page:block" />
        </div>
        {config && !config.signedIn && (
          <p className="border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            {t("shell.home.signedOut.before")}
            <a href="#/factory" className="underline underline-offset-4">
              {t("shell.home.signedOut.link")}
            </a>
            {t("shell.home.signedOut.after")}
          </p>
        )}
        <Composer autoFocus />
      </div>

      {!loaded ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      ) : (
        <>
          {tasks.length === 0 && <p className="border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">{t("shell.home.empty")}</p>}
          <Section index="01" title={t("shell.home.waiting")} hint={t("shell.home.waitingHint")} tasks={waiting} />
          <Section index="02" title={t("shell.home.active")} tasks={active} />
          <Section index="03" title={t("shell.home.merging")} hint={t("shell.home.mergingHint")} tasks={merging} />
          <Marks index="04" tasks={tasks} />
          <Section index="05" title={t("shell.home.finished")} tasks={finished} />
        </>
      )}
    </Page>
  )
}
