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
  /** The goal the task is a part of (`Goal`); null for a task that stands alone. */
  goal: string | null
  /**
   * `factory` for a goal's own run: the one workflow that settles what the goal is measured by, checks it, and
   * says which tasks come next. Null for a task that changes the repository.
   */
  role: 'factory' | null
  /** The commit the task's branch has to start from, in place of the head of the base branch: for a repeat, the commit the task it repeats started from. */
  start_sha: string | null
  created_at: string
  updated_at: string
}

/**
 * What a goal's task is sent back with when it cannot be published as it is: the base branch has had other tasks'
 * changes since this one started, and they do not merge with its own. The node says so in these words; the server
 * knows the case by them.
 */
export const BASE_MOVED = {
  ja: 'ベースのブランチが進んでいて、このタスクの変更とそのままでは合いません。',
  en: "The base branch has moved, and its changes do not merge with this task's as they are.",
}

/** A condition a goal's result has to meet, as the goal's first run settled it: what has to hold, and how that is checked. */
export interface Condition {
  /** `C1`, `C2`, …: the name it keeps through every round. */
  id: string
  text: string
}

/** One look at a goal's conditions on the base branch as it stood: which of them held. */
export interface Round {
  /** The run that looked. */
  task: string
  at: string
  passed: string[]
  /** The ones that could not be checked there. */
  skipped: string[]
  /** The operator let the goal go on after this round although a limit had stopped it there. */
  go?: true
  /** What the goal had cost when it was let go on: the cost limit is held against what it has cost since. */
  from?: number
}

/** A task a goal's run asked for: its request, the planned tasks that have to land before it, and the task made from it. */
export interface Planned {
  key: string
  title: string
  request: string
  after: string[]
  /** The round it was asked for in. */
  round: number
  task?: string
  /**
   * When the task last changed, as of the factory's last look at it that left it to the operator: until the task
   * changes again there is nothing more for the factory to do about it, or to say.
   */
  seen?: string
}

/**
 * Something to be made that takes more than one task: the tasks that make it are its parts, each a task like
 * any other, with its own review and pull request. What was asked for is kept as it was written. A run of its
 * own (`role`) settles what it is measured by, checks that again after its tasks have landed, and asks for the
 * tasks that come next, until every condition holds or the goal is stopped (`control/goals.ts`).
 */
export interface Goal {
  id: string
  title: string
  prompt: string
  repo: string
  /**
   * At work; waiting for something the operator does, or for another day, and going on by itself after it; every
   * condition met; or stopped short of that, by a limit or by the operator, until it is told to go on.
   */
  status: 'active' | 'waiting' | 'done' | 'stopped'
  /** Why it waits or was stopped, for the operator; null while it is at work. */
  reason: string | null
  /** The model and the effort its tasks run with, where they were chosen for it. */
  model: string | null
  effort: string | null
  /** Settled by the first run and not changed after it. */
  conditions: Condition[]
  rounds: Round[]
  plan: Planned[]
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
