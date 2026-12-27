import { useState } from "react"
import { CheckIcon, ExternalLinkIcon, LoaderIcon, PlayIcon, SquareIcon, TriangleAlertIcon } from "lucide-react"
import { cn } from "cn"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { href } from "@/hooks/use-route"
import { localize, t } from "@/i18n"
import { api } from "@/lib/api"
import type { PreviewState, Task } from "@/lib/types"

/** The chip's shape: the size and face of the state's label it stands beside, with an edge that says it can be pressed. */
const CHIP =
  "label inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 border border-field bg-background px-2 text-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-3 [&_svg]:shrink-0"

/** Where the browser finds the preview: this page's own address, at the preview's port. */
const addressOf = (preview: PreviewState) => `${window.location.protocol}//${window.location.hostname}:${preview.port}${preview.path}`

/**
 * A task's preview, beside its state at the head of the page: a button that starts the task's application on its
 * node, what the start is doing while it takes, then the link that opens the application and a button that stops
 * it. Shown while the task waits for review, on a server that previews at all.
 */
export function PreviewChip({ task, preview }: { task: Task; preview: PreviewState | undefined }) {
  const state = preview?.state
  // The window opens by itself when a start begins or fails while the page is open, and stays shut on a page that
  // is opened later: the chip says what there is to see.
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(state)
  if (seen !== state) {
    setSeen(state)
    if (seen !== undefined) setOpen(state === "starting" || state === "failed")
  }
  if (!preview || preview.port === null || task.status !== "review") return null
  // A repository with nothing to show in a browser has no button, unless a try has just said so.
  if (preview.none && preview.state === "off") return null

  const failed = (error: unknown) => void toast.error(error instanceof Error ? error.message : String(error))
  const start = () => {
    setOpen(true)
    api.startPreview(task.id).catch(failed)
  }
  const stop = () => void api.stopPreview(task.id).catch(failed)

  if (preview.state === "off")
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <button type="button" className={CHIP} onClick={start}>
              <PlayIcon /> {t("task.preview.start")}
            </button>
          }
        />
        <TooltipContent className="max-w-64">
          {preview.other ? t("task.preview.startHelpOther", { id: preview.other }) : t("task.preview.startHelp")}
        </TooltipContent>
      </Tooltip>
    )

  if (preview.state === "live") {
    const address = addressOf(preview)
    return (
      <span className="inline-flex shrink-0">
        <Tooltip>
          <TooltipTrigger
            render={
              <a className={cn(CHIP, "border-brand bg-brand text-brand-foreground hover:bg-brand/90")} href={address} target="_blank" rel="noopener noreferrer">
                {/* On a phone's width the whole name would push the button that leads back onto a line of its own. */}
                <ExternalLinkIcon /> <span className="max-sm:hidden">{t("task.preview.open")}</span>
                <span className="sm:hidden">{t("task.preview.openShort")}</span>
              </a>
            }
          />
          <TooltipContent className="max-w-72 flex-col items-start gap-0.5">
            <span className="font-mono break-all">{address}</span>
            <span>{preview.idle > 0 ? t("task.preview.liveHelp", { minutes: preview.idle }) : t("task.preview.liveHelpNoIdle")}</span>
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger
            render={
              <button type="button" className={cn(CHIP, "border-l-0 px-1.5")} aria-label={t("task.preview.stop")} onClick={stop}>
                <SquareIcon />
              </button>
            }
          />
          <TooltipContent>{t("task.preview.stop")}</TooltipContent>
        </Tooltip>
      </span>
    )
  }

  const starting = preview.state === "starting"
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button type="button" className={cn(CHIP, !starting && "border-destructive text-destructive")}>
            {starting ? <LoaderIcon className="animate-spin motion-reduce:animate-none" /> : <TriangleAlertIcon />}
            {starting ? t("task.preview.starting") : t("task.preview.failed")}
          </button>
        }
      />
      <PopoverContent align="end">
        <PopoverTitle className={cn(!starting && "text-destructive")}>
          {starting ? t("task.preview.startingTitle") : t("task.preview.failedTitle")}
        </PopoverTitle>
        {starting && preview.steps.length > 0 && (
          <ol className="flex flex-col gap-1.5 text-[0.8125rem]">
            {preview.steps.map((step, index) => {
              const last = index === preview.steps.length - 1
              return (
                <li
                  key={step.at + index}
                  className={cn("flex items-start gap-2", !last && "text-muted-foreground", step.level === "error" && "text-destructive")}
                >
                  {last ? (
                    <LoaderIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />
                  ) : step.level === "error" ? (
                    <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                  ) : (
                    <CheckIcon aria-hidden className="mt-0.5 size-3.5 shrink-0 text-added" />
                  )}
                  <span className="min-w-0 wrap-anywhere">{localize(step.text)}</span>
                </li>
              )
            })}
          </ol>
        )}
        {starting && preview.line && (
          <pre className="overflow-x-auto border-l-2 bg-foreground/5 px-2.5 py-1.5 font-code text-xs leading-relaxed text-muted-foreground">{preview.line}</pre>
        )}
        {!starting && preview.error !== undefined && (
          <pre className="max-h-64 overflow-auto border-l-2 border-destructive/60 bg-foreground/5 px-2.5 py-1.5 font-code text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap">
            {localize(preview.error)}
          </pre>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {starting ? (
            <Button variant="outline" size="xs" onClick={stop}>
              <SquareIcon /> {t("task.preview.cancel")}
            </Button>
          ) : (
            <>
              <Button size="xs" onClick={start}>
                <PlayIcon /> {t("task.preview.again")}
              </Button>
              <Button variant="outline" size="xs" render={<a href={href({ page: "factory" })} />}>
                {t("task.preview.recipe")}
              </Button>
            </>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}
