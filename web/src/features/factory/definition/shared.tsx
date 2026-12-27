import { lazy, Suspense } from "react"
import { cn } from "cn"

import type { AutomaticSettings, FactoryConfig, Harness, ImproveSettings, Stage } from "@/lib/types"

/** What "Save definition" saves. A repository's recipe is not part of it: Claude Code writes that, and it is saved on its own. */
export interface Definition {
  /** `pr_label` is the line a repository's pull requests are signed with; empty for none. `line` is the repository's own line of workflows; null for the factory's. */
  repositories: {
    name: string
    github: string
    base: string
    pr_template: string
    pr_title: string
    pr_branch: string
    pr_label: string
    line: (string | Stage)[] | null
  }[]
  stages: FactoryConfig["stages"]
  model: string | null
  effort: string | null
  harness: Harness | null
  subagents: string | null
  /** Whether the stages' gates hold a task. */
  gates: boolean
  /** When the factory looks at its records by itself, and what a look reads. */
  improve: ImproveSettings
  /** Whether the factory goes on by itself where it would wait for the operator, how far, and where it stops. */
  automatic: AutomaticSettings
  /** The workflow of a goal's own run. */
  workflow: FactoryConfig["workflow"]
  /** The design template a goal with screens starts from; empty for none. */
  template: string
  /** Whether the template is given at all. */
  design: boolean
}

// The editor is the heaviest thing on the page and most visits never open it.
const CodeEditor = lazy(() => import("@/components/ui/code-editor"))

/** A field for a file's worth of code. Sized by `className`; scrolls past its maximum height. */
export function Code(props: React.ComponentProps<typeof CodeEditor>) {
  return (
    <Suspense fallback={<div className={cn("rounded-lg border border-field", props.className)} />}>
      <CodeEditor {...props} />
    </Suspense>
  )
}

/** The line that opens a fold: small, underlined, without the browser's marker. */
export const FOLD =
  "w-fit cursor-pointer list-none text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground [&::-webkit-details-marker]:hidden"
