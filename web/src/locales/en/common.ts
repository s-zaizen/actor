import type { ja } from "../ja"

export const common: typeof ja.common = {
  steps: {
    prepare: "Environment",
    review: "Review",
    publish: "PR",
  },
  status: {
    queued: "Queued",
    preparing: "Preparing the environment",
    running: "Running",
    review: "Waiting for review",
    publishing: "Creating the PR",
    done: "Done",
    failed: "Failed",
    discarded: "Discarded",
  },
  pull: {
    waiting: "Awaiting merge",
    merged: "Merged",
    closed: "Closed unmerged",
  },
  format: {
    justNow: "just now",
    seconds: "{{seconds}} s",
    minutes: "{{minutes}} min {{seconds}} s",
    hours: "{{hours}} h {{minutes}} min",
  },
  list: {
    separator: ", ",
    and: " and ",
  },
  save: "Save",
  copy: "Copy",
  saved: "Saved.",
  attention: "needs setting",
  reorder: {
    handle: "Move {{name}}",
    how: "Drag, or use the up and down arrow keys",
    moved: "Moved {{name}} to {{position}} of {{count}}.",
    cancelled: "Stopped moving {{name}}.",
  },
  copied: "Copied",
  checking: "Checking…",
  recheck: "Check again",
  close: "Close",
  defaultModel: "default model",
  spend: { start: "Start", cancel: "Cancel", stop: "Stop" },
}
