/**
 * A task and its record, as both sides speak of them. The server keeps them
 * (`control/db.ts`); a node gets a task with its job.
 */

export type Status = 'queued' | 'preparing' | 'running' | 'review' | 'publishing' | 'done' | 'failed' | 'discarded'

export interface Task {
  id: string
  title: string
  prompt: string
  repo: string
  status: Status
  stage: string | null
  branch: string | null
  base_sha: string | null
  session_id: string | null
  summary: string | null
  pr_url: string | null
  /** What became of the pull request, as GitHub last said: still open, merged, or closed without a merge. Null before there is one. */
  pr_state: 'open' | 'merged' | 'closed' | null
  /** The pull request as the repository's template has it, filled in by the last stage; null without a template. */
  pr_title: string | null
  pr_body: string | null
  /** The name the last stage gave the pull request's branch, where the definition or the repository's guides have a rule for it; the branch takes it when the pull request is opened. */
  pr_branch: string | null
  error: string | null
  cost_usd: number
  /** The node the task's checkout and containers are on, once it has been placed. */
  node: string | null
  /** The files handed over with the request, as JSON (`Attachment[]` of `attachments.ts`); null when there are none. */
  attachments: string | null
  /** The stage after which the task waits for the operator before it goes on; null to run through to the review. */
  hold: string | null
  /** The model and the effort this task runs with, where they were chosen for it; null for the definition's. */
  model: string | null
  effort: string | null
  /** Whether this task's stages judge their gates, where that was chosen for it (`on` or `off`); null for the definition's. */
  gates: string | null
  /** The task whose request this one runs again, to compare the two runs; null for a request of the operator's own. A repeat is never published. */
  repeats: string | null
  /** The commit the task's branch has to start from, in place of the head of the base branch: for a repeat, the commit the task it repeats started from. */
  start_sha: string | null
  created_at: string
  updated_at: string
}

export interface TaskEvent {
  seq: number
  task_id: string
  at: string
  stage: string | null
  data: unknown
}

/** A change to a task. The diff of its changes is saved with it, and read on its own (`getDiff`): it can be megabytes. */
export type TaskPatch = Partial<Omit<Task, 'id' | 'created_at'>> & { diff?: string | null }
