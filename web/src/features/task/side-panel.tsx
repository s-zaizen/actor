import { useState } from "react"
import { CopyIcon } from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Prose } from "@/components/prose"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ChangesPanel } from "@/features/task/changes/changes-panel"
import type { DiffFile } from "@/features/task/changes/diff"
import { ComparisonPanel } from "@/features/task/comparison"
import type { Report } from "@/features/task/record/items"
import { ReportCard } from "@/features/task/record/report-card"
import { t } from "@/i18n"
import { attachmentsOf } from "@/lib/api"
import type { Task } from "@/lib/types"
import { size } from "@/lib/format"
import { isActive } from "@/lib/status"

/** The pull request approval opens: the repository's template with the last stage's values in it. Nothing for a repository without a template. */
export function PullRequestCard({ task, className }: { task: Task; className?: string }) {
  if (!task.pr_body) return null
  return (
    <article className={cn("border bg-card", className)}>
      <header className="flex min-h-10 items-center border-b bg-muted px-3.5">
        <h2 className="label text-foreground">{t("task.pullRequest.heading")}</h2>
      </header>
      <p className="border-b px-4 py-2.5 text-sm font-medium">{task.pr_title}</p>
      <Prose className="px-4 py-4">{task.pr_body}</Prose>
    </article>
  )
}

/** What goes beside the session: the changes, the summary with the pull request, the request itself, and its runs compared. */
export function SidePanel({ task, files, loading, report }: { task: Task; files: DiffFile[]; loading: boolean; report?: Report }) {
  const [tab, setTab] = useState("changes")
  const live = isActive(task.status)
  return (
    <Tabs value={tab} onValueChange={value => setTab(String(value))} className="flex h-full min-h-0 flex-col gap-0">
      <div className="flex h-12 shrink-0 items-center border-b px-4">
        <TabsList>
          <TabsTrigger value="changes">
            {t("task.panel.changes")}
            {files.length > 0 && <span className="text-xs text-muted-foreground tabular-nums">{files.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="summary">{t("task.panel.summary")}</TabsTrigger>
          <TabsTrigger value="request">{t("task.panel.request")}</TabsTrigger>
          <TabsTrigger value="compare">{t("task.panel.compare")}</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="changes" className="min-h-0 flex-1 overflow-y-auto">
        <ChangesPanel taskId={task.id} files={files} loading={loading} live={live} />
      </TabsContent>
      <TabsContent value="summary" className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        {task.summary ? (
          <>
            <div className="mb-3 flex justify-end">
              <Button
                size="xs"
                variant="ghost"
                onClick={() => navigator.clipboard.writeText(task.summary ?? "").then(() => toast.success(t("task.panel.summaryCopied")))}
              >
                <CopyIcon /> {t("task.panel.copyMarkdown")}
              </Button>
            </div>
            {report ? <ReportCard title={report.title} sections={report.sections} /> : <Prose>{task.summary}</Prose>}
            <PullRequestCard task={task} className="mt-6" />
          </>
        ) : (
          <p className="py-5 text-center text-sm text-muted-foreground">{t("task.panel.noSummary")}</p>
        )}
      </TabsContent>
      <TabsContent value="request" className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <p className="text-sm leading-relaxed whitespace-pre-wrap">{task.prompt || task.title}</p>
        {attachmentsOf(task).length > 0 && (
          <div className="mt-5 flex flex-col gap-1.5">
            <p className="label">{t("task.panel.attachments")}</p>
            <ul className="flex flex-col gap-1 font-mono text-xs">
              {attachmentsOf(task).map(attachment => (
                <li key={attachment.path} className="flex gap-3">
                  <span className="min-w-0 flex-1 break-all">{attachment.path}</span>
                  <span className="shrink-0 text-muted-foreground">{size(attachment.size)}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">{t("task.panel.attachmentsNote")}</p>
          </div>
        )}
        <dl className="mt-6 grid grid-cols-[7rem_1fr] gap-y-2 border-t pt-4 text-xs">
          <dt className="text-muted-foreground">{t("task.panel.task")}</dt>
          <dd className="font-mono">{task.id}</dd>
          <dt className="text-muted-foreground">{t("task.panel.repository")}</dt>
          <dd className="font-mono">{task.repo}</dd>
          <dt className="text-muted-foreground">{t("task.panel.node")}</dt>
          <dd className="font-mono">{task.node ?? "—"}</dd>
          <dt className="text-muted-foreground">{t("task.panel.branch")}</dt>
          <dd className="font-mono">{task.branch ?? "—"}</dd>
          <dt className="text-muted-foreground">{t("task.panel.container")}</dt>
          <dd className="font-mono">
            actor-{task.id}-{task.repo}
          </dd>
          <dt className="text-muted-foreground">{t("task.panel.session")}</dt>
          <dd className="font-mono break-all">{task.session_id ?? "—"}</dd>
        </dl>
      </TabsContent>
      <TabsContent value="compare" className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <ComparisonPanel task={task} />
      </TabsContent>
    </Tabs>
  )
}
