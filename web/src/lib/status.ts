import { t } from "@/i18n"

import type { Status, Task } from "./types"

/** Read when a label is shown, so each is in the language in use then. */
export const STATUS_LABEL: Record<Status, string> = {
  get queued() {
    return t("common.status.queued")
  },
  get preparing() {
    return t("common.status.preparing")
  },
  get running() {
    return t("common.status.running")
  },
  get review() {
    return t("common.status.review")
  },
  get publishing() {
    return t("common.status.publishing")
  },
  get done() {
    return t("common.status.done")
  },
  get failed() {
    return t("common.status.failed")
  },
  get discarded() {
    return t("common.status.discarded")
  },
}

type Pull = Pick<Task, "status" | "pr_url" | "pr_state">

/** Done with a pull request that nobody has merged or closed yet: the work is out, the outcome is not in. */
export const awaitsMerge = (task: Pull) => task.status === "done" && Boolean(task.pr_url) && task.pr_state !== "merged" && task.pr_state !== "closed"

/** A task's state in words; one that is done says what became of its pull request. */
export const statusLabel = (task: Pull) =>
  task.status !== "done" || !task.pr_url
    ? STATUS_LABEL[task.status]
    : task.pr_state === "merged"
      ? t("common.pull.merged")
      : task.pr_state === "closed"
        ? t("common.pull.closed")
        : t("common.pull.waiting")

export type Tone = "idle" | "active" | "attention" | "success" | "danger"

export const toneOf = (status: Status): Tone =>
  status === "review"
    ? "attention"
    : status === "failed"
      ? "danger"
      : status === "done"
        ? "success"
        : status === "preparing" || status === "running" || status === "publishing"
          ? "active"
          : "idle"

/**
 * Text, marker and filled label per tone: blue works, lime waits on the operator, an outline has shipped.
 * A marker that is a fill alone keeps one where the browser paints its own colours (forced colors).
 */
export const TONE: Record<Tone, { text: string; dot: string; soft: string }> = {
  idle: { text: "text-muted-foreground", dot: "hatch border border-foreground/25", soft: "bg-muted text-muted-foreground" },
  active: { text: "text-brand", dot: "bg-brand forced-colors:bg-[CanvasText]", soft: "bg-brand-soft text-brand dark:text-foreground" },
  attention: {
    text: "text-foreground",
    dot: "bg-highlight border border-foreground/60",
    soft: "bg-highlight text-highlight-foreground",
  },
  success: { text: "text-foreground", dot: "border border-foreground", soft: "border border-foreground/40 text-foreground" },
  danger: { text: "text-destructive", dot: "bg-destructive forced-colors:bg-[CanvasText]", soft: "bg-destructive/10 text-destructive" },
}

export const isActive = (status: Status) => status === "queued" || status === "preparing" || status === "running" || status === "publishing"

/** The operator has to do something before this task moves again. */
export const needsAttention = (task: Pick<Task, "status">) => task.status === "review" || task.status === "failed"
