import type { Localized } from "@/i18n"

/** What the server answers, as the page reads it: the counterpart of the server's own types. */

export type Status = "queued" | "preparing" | "running" | "review" | "publishing" | "done" | "failed" | "discarded"

export interface Task {
  id: string
  title: string
  prompt: string
  repo: string
  status: Status
  stage: string | null
  branch: string | null
  /** The commit the task's branch started from, once it has been cloned. */
  base_sha: string | null
  session_id: string | null
  summary: string | null
  pr_url: string | null
  /** What became of the pull request: still open, merged, or closed without a merge. */
  pr_state: "open" | "merged" | "closed" | null
  /** The pull request as the repository's template has it, filled in by the last stage; null without a template. The body comes with a single task only. */
  pr_title: string | null
  pr_body?: string | null
  /** The name the pull request's branch is to get, where the repository has a rule for branch names. */
  pr_branch: string | null
  /** Why the task failed. It may be the JSON of a localized text, which `localize` reads. */
  error: string | null
  cost_usd: number
  /** The node the task's checkout and containers are on, once it has been placed. */
  node: string | null
  /** The files handed over with the request, as JSON: `{ path, size }[]`. */
  attachments: string | null
  /** The stage after which the task waits for the operator before it goes on; null to run through to the review. */
  hold: string | null
  /** The model and the effort chosen for this task; null for the definition's. */
  model: string | null
  effort: string | null
  /** Whether this task's stages judge their gates, where that was chosen for it (`on` or `off`); null for the definition's. */
  gates: string | null
  /** The goal the task is a part of; null for a task that stands alone. */
  goal: string | null
  /** `factory` for a goal's own run, which settles its conditions, checks them and asks for tasks; null for a task that changes the repository. */
  role: "factory" | null
  /** The task whose request this one runs again, to compare the runs; null for a request of the operator's own. A repeat is never published. */
  repeats: string | null
  created_at: string
  updated_at: string
}

/** One run of a request in a comparison: the original task, or a repeat of it. Seconds are seconds at work; tokens are every token sent and written. */
export interface ComparedRun {
  id: string
  repeat: boolean
  status: Status
  pr_url: string | null
  pr_state: Task["pr_state"]
  /** Whether it came before the operator with every stage done; a repeat is discarded afterwards whatever it was worth. */
  reviewed: boolean
  model: string | null
  effort: string | null
  cost: number
  seconds: number
  turns: number
  tokens: number
  /** How the checks went in the last report that listed any. */
  checks: { passed: number; failed: number; skipped: number } | null
  scores: { scorer: string; title: Localized; label: "pass" | "fail" | "unclear"; reason: Localized }[]
  created_at: string
}

/** A task's request as it went each time it was run: the original first, then its repeats. */
export interface Comparison {
  original: string
  /** Whether the original has a commit to repeat it from. */
  repeatable: boolean
  runs: ComparedRun[]
}

export interface TaskEvent {
  seq: number
  at: string
  stage: string | null
  data: Record<string, unknown>
}

/** Something that runs beside a repository's environment: a backend from another repository, or an image. */
export interface Service {
  name: string
  repository?: string
  image?: string
  command?: string
  port?: number
  env?: Record<string, string>
  timeout?: number
  caches?: string[]
}

/** How a repository's own CI is run on a node: which of its workflows, the image a runner's jobs run in where it is not the usual one, and its variables. */
export interface Ci {
  workflows: string[]
  runners: Record<string, string>
  vars: Record<string, string>
}

/** How a repository's own application is started for a preview: its command, the port it listens on, and the page to open first. */
export interface Preview {
  command: string
  port: number
  path?: string
  env?: Record<string, string>
  timeout?: number
}

/** A task's preview as its page shows it: the task's application, started on its node for the operator to open in a browser. */
export interface PreviewState {
  /** The port the browser opens, on the address it reached this page at; null on a server that previews nothing. */
  port: number | null
  state: "off" | "starting" | "live" | "failed"
  /** What was done on the way up, oldest first. */
  steps: { text: Localized; level: "info" | "error"; at: string }[]
  /** The latest line the application printed as it started. */
  line: string
  /** The page the link opens. */
  path: string
  error?: Localized
  since?: string
  /** Minutes without a request after which it is stopped; 0 for never. */
  idle: number
  /** Another task's preview is up; starting this one ends it. */
  other?: string
  /** The recipe says the repository has nothing a browser could open. */
  none: boolean
}

/** What a repository needs running beside it. Claude Code works it out in the repository's first task. */
export interface Recipe {
  services: Service[]
  env: Record<string, string>
  /** What the environment itself has installed: done once, and kept with the saved environment. */
  install?: string[]
  /** The project's own setup, run once the services are up. */
  setup: string[]
  /** The project's own tests and checks. */
  checks: string[]
  /** Folders kept on the node between the repository's tasks. */
  caches: string[]
  /** What a task may use on its node: CPUs, and memory in GiB. */
  resources?: Partial<Resources>
  /** How the application is started for a preview; null where there is nothing to show, left out where nobody has looked. */
  preview?: Preview | null
  /** How the repository's own CI is run by a stage that checks the work; null where it is not run on the nodes, left out where nobody has looked. */
  ci?: Ci | null
  /** The most memory (GiB) one container of a task was seen to hold. */
  measured?: { memory: number; at: string }
  /** Values only the operator has, by the name they are entered under. */
  secrets: { name: string; description: string; required: boolean }[]
  missing: string[]
  /** Checks found to fail on the unchanged base. */
  known: { command: string; failure: string; cause: string; commit: string }[]
  notes: string
  source: "agent" | "operator"
  updatedAt: string
  lastStart?: { ok: boolean; at: string; error?: Localized }
}

export interface Resources {
  cpus: number
  memory: number
}

/** A machine tasks run on, with what it has and what runs there. Sizes are in bytes, `capacity` and `used` in CPUs and GiB. */
export interface Node {
  name: string
  joinedAt: string
  /** The operator's limits; left out, all CPUs and 80% of the memory. */
  cpus?: number
  memory?: number
  /** Whether its agent is asking for work right now, and when it last did. */
  there: boolean
  seenAt: string | null
  status: {
    cpus: number
    memory: number
    available: number | null
    /** Whether the node reaches GitHub. */
    online: boolean
    disk: { free: number; total: number } | null
    tools: Record<"docker" | "devcontainer" | "git" | "gh", string | null>
    caches: { volume: string; repository: string; path: string; size: number | null }[]
    /** Environments saved as images, so that a repository's next task does not create its environment from the start. */
    snapshots: { image: string; repository: string; size: number | null }[]
    pool: { parent: string; memory: number } | null
  } | null
  error: Localized | null
  capacity: Resources | null
  used: Resources
  tasks: { id: string; title: string }[]
  kept: number
}

export interface Nodes {
  nodes: Node[]
  /** What a machine runs to join, and whether this server has the agent's image to hand out. */
  join: { command: string; image: boolean }
}

/** A stage of the line: what Claude Code is told in it, and the form its report has to fit. */
export interface Stage {
  id: string
  title: Localized
  prompt: string
  /** The form the stage's final answer has to fit; edited in the YAML. */
  report?: { key: string; title: Localized; type: "text" | "list" | "files" | "checks" | "images"; description?: string; attention?: boolean }[]
  /** The kinds of lines the stage's running record is made of; the first opens a step. Edited in the YAML. */
  log?: LogLine[]
  /** The model, the effort and the agent this stage runs with, where they differ from the definition's. */
  model?: string
  effort?: string
  harness?: Harness
  /** A condition, in words, under which the task goes past this stage. Edited in the YAML. */
  skip?: string
  /** A condition under which the task waits for the operator after this stage. Edited in the YAML. */
  gate?: string
  /** Set for a stage actor runs itself, with no agent: the repository's checks. Its settings, where they differ from `CHECK`. */
  check?: { retries?: number; minutes?: number }
}

/** What a check stage does where its settings say nothing: how often a failure sends the work back, and the minutes one run may take. */
export const CHECK = { retries: 3, minutes: 60 }

/** One kind of line in a stage's running record: Claude Code writes it as `[key] …`. */
export interface LogLine {
  key: string
  title: Localized
  description?: string
}

/** One line of the factory's journal. */
export interface LogEntry {
  seq: number
  at: string
  level: "info" | "warn" | "error"
  /** Who says it: `server`, or a node's name. */
  source: string
  task_id: string | null
  kind: string
  text: Localized
  data: unknown
}

/** What a node held at a moment: memory in GiB, CPUs as counts. */
export interface Sample {
  at: string
  node: string
  memory_total: number
  memory_used: number
  memory_tasks: number
  cpus_total: number
  cpus_tasks: number
  working: number
  /** The load average over a minute, and the free disk in GiB; null where the node did not say. */
  load: number | null
  disk_free: number | null
}

/** What Claude Code did over a span of time, read from the tasks' records. Tokens are counts; seconds are seconds. */
export interface LlmMetrics {
  totals: {
    cost: number
    input: number
    cacheRead: number
    cacheWrite: number
    output: number
    turns: number
    answers: number
    toolCalls: number
    toolErrors: number
    runs: number
    failedRuns: number
    tasks: number
    seconds: number
  }
  series: { at: string; cost: number; tokens: number; runs: number }[]
  stages: {
    id: string
    title: Localized
    repo: string
    runs: number
    cost: number
    tokens: number
    output: number
    turns: number
    seconds: number
    longest: number
    failed: number
    /** Tokens the model was sent at its first and its last answer (the median over the runs) and the most any run reached; null where no run said. */
    context: { start: number; end: number; peak: number } | null
    /** The subagents' share of the tokens sent, 0 to 1; null where nothing was counted. */
    subagents: number | null
  }[]
  /** `results` are the calls that came back, and `chars` the characters of text they gave the model to read. */
  tools: { name: string; calls: number; errors: number; results: number; chars: number; seconds: number; median: number; longest: number }[]
  models: string[]
  /** Tokens by kind and cost by model, as Claude Code reports them, subagents' calls included. */
  byModel: { model: string; input: number; cacheRead: number; cacheWrite: number; output: number; cost: number; runs: number }[]
  tasks: {
    id: string
    title: string
    repo: string
    at: string
    runs: number
    cost: number
    tokens: number
    cacheRead: number
    output: number
    turns: number
    toolCalls: number
    seconds: number
    failed: boolean
  }[]
}

/** Why a run failed, as far as its error says. */
export type FailureCause = "login" | "killed" | "memory" | "environment" | "stopped" | "restart" | "other"

/** How the factory itself is doing over a span of time. Seconds are seconds; costs are dollars. */
export interface FactoryAnalytics {
  funnel: { requested: number; reviewed: number; published: number; merged: number }
  standing: { working: number; review: number; open: number; failed: number; discarded: number; closed: number }
  quality: { firstPass: number; published: number; sendBacks: number; sentBack: number }
  time: { worked: number; waited: number; toReview: number; toPull: number; waitPerTask: number }
  cost: { total: number; perPull: number | null; perMerged: number | null; rework: number; lost: number }
  causes: { cause: FailureCause; count: number }[]
  /** Runs of a stage by the instructions, model and effort they ran with: what a change to the definition did. */
  versions: {
    stage: string
    repo: string
    title: Localized
    version: { instructions: string; model: string | null; effort: string | null }
    runs: number
    seconds: number
    cost: number
  }[]
  tasks: {
    id: string
    title: string
    repo: string
    at: string
    outcome: "merged" | "open" | "closed" | "review" | "working" | "failed" | "discarded"
    reviewed: boolean
    published: boolean
    sendBacks: number
    worked: number
    waited: number
    toReview: number | null
    toPull: number | null
    cost: number
    rework: number
    causes: FailureCause[]
  }[]
}

export interface Telemetry {
  nodes: Record<string, Sample[]>
  /** How each stage went over the last week: seconds, and what it cost. */
  stages: { id: string; title: Localized; repo: string; runs: number; median: number; shortest: number; longest: number; cost: number }[]
  /** What happened to tasks on each day of the span, and what the tasks asked for that day cost. */
  days: { day: string; started: number; review: number; published: number; failed: number; cost: number }[]
  totals: { started: number; review: number; published: number; failed: number; cost: number }
}

export interface FactoryConfig {
  /** `stages` of a repository are the stages its tasks go through; `ownStages` says they are not the factory's. */
  /** `env` holds the names of the variables entered for the repository; their values never leave the server. `resources` is what a task of it asks its node for. */
  repositories: {
    name: string
    github: string
    base: string
    pr_template: string
    pr_title: string
    pr_branch: string
    pr_label: string
    stages: Stage[]
    ownStages: boolean
    /** Its line as the definition has it: a stage of the factory by its ID, or a stage of its own; null where it has none of its own. */
    line: (string | Stage)[] | null
    recipe: Recipe | null
    env: string[]
    resources: Resources
  }[]
  stages: Stage[]
  model: string | null
  /** Claude Code's effort level; null leaves it to Claude Code. */
  effort: string | null
  /** The agent that runs the model; null for the one chosen for the model's place in the connections. */
  harness: Harness | null
  /** The model Claude Code's subagents run on; null for the same model. */
  subagents: string | null
  /** Whether the stages' gates hold a task that was not asked otherwise. */
  gates: boolean
  improve: ImproveSettings
  automatic: AutomaticSettings
  /** The workflow of a goal's own run: the definition's own (`workflowOwn`), or the shipped one, which `workflowShipped` always is. */
  workflow: Stage
  workflowOwn: boolean
  workflowShipped: Stage
  /** The design template a goal with screens starts from: the definition's own, or the shipped one, which `templateShipped` always is. */
  template: string
  templateShipped: string
  /** Whether the template is given at all: turned off, it is kept as it is written and given to nobody. */
  design: boolean
  signedIn: boolean
  /** Saved from the settings page, as opposed to read from `factory.yaml`. */
  custom: boolean
  /** The pull request template of a repository that has none of its own. */
  prTemplateDefault: string
  /** The rule for pull request titles of a repository that states none of its own. */
  prTitleDefault: string
}

/** A skill actor keeps: a folder of instructions from a GitHub repository, at one commit. */
export interface Skill {
  name: string
  description: string
  github: string
  path: string
  sha: string
  enabled: boolean
  files: number
  /** Whether it holds anything to run rather than to read. */
  scripts: boolean
}

/** A skill found on GitHub, before it is taken; `text` is its SKILL.md. */
export interface FoundSkill {
  github: string
  sha: string
  path: string
  name: string
  description: string
  files: { path: string; size: number }[]
  scripts: boolean
  text: string
}

/** The skills and tools a task's environment is given, and the skills the page offers to add. */
export interface Equipment {
  skills: Skill[]
  /** `missing`: the server's variable of a key the tool needs and the server has not got; turned on, the tool is given to no task until that is set. */
  tools: { id: string; title: string; description: Localized; homepage: string; licence: string; version: string; enabled: boolean; missing?: string }[]
  suggested: { github: string; path: string; why: Localized }[]
}

/** Where a credential in use comes from. */
type Source = "saved" | "env"

/** The agent that runs the stages on a model asked elsewhere than Claude: pi, or Claude Code pointed at that place. */
export type Harness = "pi" | "claude-code" | "codex"

/** What actor is signed in to, as checked by the server. No secret ever comes back. */
export interface Connections {
  claude: { connected: boolean; source: Source | null; masked: string | null; lastSuccess: string | null }
  github: {
    connected: boolean
    source: Source | "gh" | null
    masked: string | null
    login: string | null
    error: Localized | null
    repositories: { name: string; github: string; push: boolean; error: Localized | null }[]
  }
  git: { name: string | null; email: string | null; source: Source | "gitconfig" | null }
  /** The operator's own model, when one is set; `error` is why its API did not answer with it. */
  local: { url: string; model: string; harness: Harness; error: Localized | null } | null
  /**
   * OpenRouter, when a key is saved: the models chosen from it, by OpenRouter's names for them (`author/model`, or
   * `author/model@provider` where one provider is to serve the model), and why OpenRouter did not take the key.
   */
  openrouter: { masked: string | null; models: string[]; harness: Harness; error: Localized | null } | null
}

/** A provider that serves one of OpenRouter's models: its slug there, and what a million tokens read and answered cost, in USD. */
export interface RoutedProvider {
  slug: string
  name: string
  quantization: string | null
  tools: boolean
  input: number
  output: number
}

/**
 * Self improvement as the definition sets it: whether the factory looks at its records by itself, how many tasks
 * sent back, failed or discarded (`setbacks`) or come to their end (`finished`) start a look (null for a count
 * that starts none), the most looks it makes by itself in a day, how many days of records a look reads, and the
 * model a look asks (null for the definition's).
 */
/**
 * Something to be made that takes more than one task; its tasks say themselves that they are parts of it. Its own
 * runs (tasks with the role `factory`) settle what it is measured by and ask for the tasks; the factory carries
 * them out round after round until every condition holds, or it stops.
 */
export interface Goal {
  id: string
  title: string
  prompt: string
  repo: string
  /** At work; waiting for the operator, or for another day; every condition met; or stopped until it is told to go on. */
  status: "active" | "waiting" | "done" | "stopped"
  /** Why it waits or stopped. */
  reason: Localized | null
  model: string | null
  effort: string | null
  /** How many conditions it is measured by; 0 until its first run has settled them. */
  conditions: number
  /** How many of them held, round by round. */
  rounds: number[]
  /** The tasks asked for in the round it is in. */
  planned: number
  /** Those of them that have not been started and still can be: each with the tasks it comes after that have not been merged yet. */
  queued: { title: string; after: string[] }[]
  /** The factory carries it through: it has a run of its own, whatever became of that. Without one it is a group of tasks, each the operator's. */
  carried?: boolean
  /** The tasks of its round the factory has left to the operator: any other of its tasks that waits for its review or has failed is the factory's to take up. */
  handed?: string[]
  created_at: string
  updated_at: string
}

/** A stage of a task over all the runs it took: what they cost, how much of that was run again, and their tokens. */
export interface StageCost {
  stage: string
  title: Localized
  /** The model its last run asked; null where no answer said. */
  model: string | null
  runs: number
  cost: number
  /** Of the cost, the runs after the first: what was run again after a failed check, a send-back or a failure. */
  again: number
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
}

/** What one tool paid for one thing it asked: how often, what that came to, and how many payments named no amount. */
export interface ToolCost {
  /** The tool's name as it wrote it down; null where it named none. */
  tool: string | null
  /** The name the settings page has for it, where it is one of actor's tools. */
  title: string | null
  /** The model or the endpoint it asked; null where the record does not say. */
  asked: string | null
  count: number
  cost: number
  unknown: number
  why?: string
}

/** What a run or a task cost, taken apart: by stage, by what its tools paid, and what neither accounts for. */
export interface Spent {
  stages: StageCost[]
  tools: ToolCost[]
  other: number
}

/** A run of a goal's own, or a task it asked for, as the goal's page lists it: what only its record says. */
export interface GoalPart {
  /** The round it belongs to; 0 for a task made a part of the goal by hand. */
  round: number
  title: string
  /** The task, once there is one; null while it waits to be started. */
  task: string | null
  /** A run of the goal's own, and not a task it asked for. */
  own: boolean
  /** How the task stands and what it cost, as the server last knew: for one the list of tasks does not have, as a discarded one. */
  status: Status | null
  cost: number
  /** For one that has not been started: the tasks it comes after that have not been merged yet. */
  after: string[]
  /** Asked for and never to be started: a task it was to come after was given up, or its round ended without it. */
  barred?: boolean
  /** Milliseconds at work, as the task's own page counts them. */
  worked: number
  /** How often the factory ran it again after a failure, and how often it was sent back. */
  retries: number
  sentBack: number
  /** What it cost, taken apart; null before there is a task. */
  spent: Spent | null
  /** The place that refuses calls and so keeps it waiting, since when, and what the place said; null where none does. */
  held: { place: Localized; since: string; why: Localized } | null
}

/** A goal with all of its runs and tasks in one place, for its own page. */
export interface GoalDetail {
  goal: Goal
  /** Where it stops: what it may cost, and how many rounds it may take. */
  limits: { cost: number; rounds: number }
  /** What all of its runs and tasks cost, discarded ones too, and its own runs of that. */
  cost: { all: number; own: number }
  /** Each condition with what every round found of it. */
  conditions: { id: string; text: string; results: ("passed" | "failed" | "skipped")[] }[]
  /** The rounds that have looked: the run that did, how many conditions held, how many tasks it asked for. */
  rounds: { task: string; at: string; passed: number; asked: number }[]
  parts: GoalPart[]
  /** What the factory did with the tasks, oldest first. */
  events: { at: string; task: string; what: string; text: Localized }[]
}

/** The amounts at which a goal is given back to the operator, and how many of its tasks are at work at once: the most each may be, and whether it is a whole number. */
export const LIMITS = {
  goal_cost: { most: 100_000, whole: false },
  goal_rounds: { most: 1000, whole: true },
  task_reworks: { most: 100, whole: true },
  daily_cost: { most: 100_000, whole: false },
  stall_rounds: { most: 100, whole: true },
  parallel: { most: 50, whole: true },
} as const

export type Limit = keyof typeof LIMITS

/** Where a goal the factory carries through stops, and how many of its tasks are at work at once. */
export interface AutomaticSettings {
  limits: Record<Limit, number>
}

export interface ImproveSettings {
  auto: boolean
  setbacks: number | null
  finished: number | null
  daily: number
  days: number
  model: string | null
  /** After how many tasks an approved change is judged for its effect; null where none is. */
  effect: number | null
}

/** The figures a change to the definition can be measured by; each is better the lower it is. */
export type ImproveMetric = "stage_cost" | "stage_seconds" | "task_cost" | "sent_back" | "lost"

/** A figure over some tasks: a median cost (dollars) or time (seconds), or a share of the tasks; null where there were none. */
export interface FigureSide {
  value: number | null
  count: number
}

/** What had the factory look at its records by itself, and how many of them had come. With `repo`, in that repository, whose instructions alone the look was at. */
export interface LookCause {
  kind: "setbacks" | "finished"
  count: number
  repo?: string
}

/** A change to the definition that Claude Code proposed from the tasks' records. */
export interface Improvement {
  id: string
  created_at: string
  status: "proposed" | "approved" | "rejected" | "reverted"
  decided_at: string | null
  /** What the operator said when rejecting it. */
  note: string | null
  title: Localized
  problem: Localized
  change: Localized
  expected: Localized
  /** The tasks it rests on; a task that is gone has no title. */
  tasks: { id: string; title: string | null }[]
  /** Replacements in the definition's YAML; in the instructions of `own.stage` where the change is one the factory made by itself. */
  edits: { old: string; new: string }[]
  /**
   * On a change the factory made by itself, without an approval: the repository whose instructions it changed, and
   * the stage, with the stage's name. The factory takes such a change out again when it is judged to have done nothing or harm.
   */
  own?: { repo: string; stage: string; title?: Localized }
  /** What had the factory make it by itself; none on a proposal the operator asked for. */
  cause?: LookCause
  /** The figure it should lower, by which its effect is judged once approved; `title` is its stage's name. */
  measure?: { metric: ImproveMetric; stage?: string; title?: Localized }
  /** While an approved change waits to be judged: the tasks that came since, of those it takes, and the figure before and so far. */
  watch?: { have: number; need: number; before: FigureSide; after: FigureSide }
  /** How an approved change came out. `kept` once the operator answered that it stays although it did nothing or harm. */
  effect?: {
    verdict: "effective" | "unchanged" | "worse" | "unclear"
    finding: Localized
    before: FigureSide
    after: FigureSide
    at: string
    cost?: number
    kept?: true
  }
}

/** The scorers with what they found in the tasks' results, and how the last scoring went. */
export interface Scores {
  scorers: {
    id: string
    title: Localized
    question: Localized
    pass: number
    fail: number
    unclear: number
    /** The tasks that did not pass, newest first. */
    failed: { task: string; title: string; label: "fail" | "unclear"; reason: Localized; at: string }[]
  }[]
  /** Tasks with a result and no score yet; `most` of them are scored in one go. */
  waiting: number
  most: number
  run: { at: string; running: boolean; scored?: number; cost?: number; error?: Localized } | null
  signedIn: boolean
}

export interface Improvements {
  proposals: Improvement[]
  /** How the last look at the records went; null when there has been none. */
  look: { at: string; running: boolean; found?: number; dropped?: number; note?: Localized; cost?: number; error?: Localized; cause?: LookCause } | null
  /**
   * Where the factory stands with looking by itself: whether it does, how much has come since the last look of what
   * starts one (null for a count that starts none), and whether the looks of the day are used up (`spent`).
   */
  auto: {
    on: boolean
    setbacks: { have: number; need: number } | null
    finished: { have: number; need: number } | null
    daily: number
    days: number
    spent: boolean
    /** After how many tasks an approved change is judged; null where none is. */
    effect: number | null
    /**
     * The repositories the factory carries goals through, each with how much has come there: their instructions it
     * changes by itself, one change at a time (`watching` while one waits to be judged).
     */
    repositories: { repo: string; setbacks: { have: number; need: number } | null; finished: { have: number; need: number } | null; watching: boolean }[]
  }
  signedIn: boolean
}

export type Action = "approve" | "message" | "ask" | "retry" | "stop" | "discard"

/** The effort levels Claude Code takes; what each is for is in the texts, under its name. */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const

/** A model there is to choose, where it is asked, and the efforts it takes; `efforts` is null where that is not known, and then any may be chosen. */
export interface ListedModel {
  id: string
  name: string
  place: "claude" | "own" | "openrouter"
  efforts: string[] | null
}

/** What a task would cost and take, by the runs of its stages before; `missing` names the stages with none to go by. */
export interface Estimate {
  cost: number
  seconds: number
  runs: number
  missing: Localized[]
}
