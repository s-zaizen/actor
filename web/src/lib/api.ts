import { localize } from "@/i18n"
import type {
  Action,
  AutomaticSettings,
  Comparison,
  Connections,
  Equipment,
  Estimate,
  FactoryAnalytics,
  FactoryConfig,
  FoundSkill,
  Goal,
  GoalDetail,
  Improvements,
  ImproveSettings,
  ListedModel,
  LlmMetrics,
  LogEntry,
  Nodes,
  RoutedProvider,
  Scores,
  Skill,
  Stage,
  Task,
  TaskEvent,
  Telemetry,
} from "@/lib/types"

/** How the page asks the server: one function per question, each answering with what the server said or throwing its error. */

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await response.json().catch(() => ({}))
  // The server wants its access token first; the app shows the form for it.
  if (response.status === 401 && path !== "/api/login") window.dispatchEvent(new Event("actor:locked"))
  if (!response.ok) throw new Error(json.error ? localize(json.error) : `HTTP ${response.status}`)
  return json as T
}

/** A form with files: the fields, the files, and `paths` (JSON) saying where each file goes. */
async function upload<T>(path: string, fields: Record<string, string | undefined>, files: { file: File; path: string }[]): Promise<T> {
  const form = new FormData()
  for (const [name, value] of Object.entries(fields)) if (value) form.set(name, value)
  form.set("paths", JSON.stringify(files.map(entry => entry.path)))
  for (const entry of files) form.append("files", entry.file)
  const response = await fetch(path, { method: "POST", body: form })
  const json = await response.json().catch(() => ({}))
  if (response.status === 401) window.dispatchEvent(new Event("actor:locked"))
  if (!response.ok) throw new Error(json.error ? localize(json.error) : `HTTP ${response.status}`)
  return json as T
}

/** The stages a repository's tasks go through: its own where it has them, else the factory's. */
export const stagesOf = (config: FactoryConfig | undefined, repository: string): Stage[] =>
  config?.repositories.find(candidate => candidate.name === repository)?.stages ?? config?.stages ?? []

/** The stages one task goes through: its repository's, or for a goal's own run the one workflow of such a run. */
export const stagesFor = (config: FactoryConfig | undefined, task: Pick<Task, "repo" | "role">): Stage[] =>
  task.role === "factory" ? (config?.workflow ? [config.workflow] : []) : stagesOf(config, task.repo)

export const attachmentsOf = (task: Pick<Task, "attachments">) => (task.attachments ? (JSON.parse(task.attachments) as { path: string; size: number }[]) : [])

export const api = {
  config: () => request<FactoryConfig>("/api/config"),
  tasks: () => request<Task[]>("/api/tasks"),
  goals: () => request<Goal[]>("/api/goals"),
  /** One goal with all of its runs and tasks in one place. */
  goal: (id: string) => request<GoalDetail>(`/api/goals/${id}`),
  /** Stop a goal with its tasks, or let a stopped one go on. */
  stopGoal: (id: string) => request<{ ok: true }>(`/api/goals/${id}/stop`, {}),
  resumeGoal: (id: string) => request<{ ok: true }>(`/api/goals/${id}/resume`, {}),
  /** End a stopped goal as it is. */
  closeGoal: (id: string) => request<{ ok: true }>(`/api/goals/${id}/close`, {}),
  task: (id: string) => request<Task>(`/api/tasks/${id}`),
  diff: (id: string) => request<{ diff: string | null; live: boolean }>(`/api/tasks/${id}/diff`),
  /** One event whole; the record's stream cuts long tool input and output. */
  event: (id: string, seq: number) => request<TaskEvent>(`/api/tasks/${id}/events/${seq}`),
  connections: (fresh = false) => request<Connections>(`/api/connections${fresh ? "?fresh=1" : ""}`),
  /** Save a credential; an empty value removes the saved one. Answers with the state after the change. */
  connect: (kind: "claude" | "github" | "git" | "local" | "openrouter", body: object) => request<Connections>(`/api/connections/${kind}`, body),
  /** The providers that serve one of OpenRouter's models, in OpenRouter's order. */
  routedProviders: (model: string) => request<{ providers: RoutedProvider[] }>(`/api/connections/openrouter/providers?model=${encodeURIComponent(model)}`),
  saveFactory: (definition: {
    repositories: {
      name: string
      github: string
      base: string
      pr_template: string
      pr_title: string
      pr_branch: string
      pr_label: string
      /** The repository's own line of workflows; null for the factory's. Left out, it stays as the definition has it. */
      line?: (string | Stage)[] | null
    }[]
    stages: FactoryConfig["stages"]
    model: string | null
    effort: string | null
    harness: string | null
    subagents: string | null
    gates: boolean
    improve: ImproveSettings
    automatic: AutomaticSettings
    /** The workflow of a goal's own run; the server writes it down only where it is not the shipped one. */
    workflow: FactoryConfig["workflow"]
    /** The design template; written down only where it is not the shipped one, and empty for none. */
    template: string
    /** Whether the template is given at all. */
    design: boolean
  }) => request<{ ok: true }>("/api/factory", definition),
  /** A repository's own pull request template, read from GitHub. */
  prTemplate: (github: string, base: string) => request<{ path: string; template: string }>("/api/github/pr-template", { github, base }),
  /** The models there are to choose: the local model's, OpenRouter's chosen ones, then the connected Claude account's, newest first. */
  models: () => request<{ models: ListedModel[] }>("/api/models"),
  /** What a task of a repository would cost and take, with a model and an effort of its own or the definition's. */
  estimate: (repo: string, choice: { model?: string; effort?: string }) =>
    request<Estimate>(
      `/api/estimate?${new URLSearchParams({ repo, ...(choice.model ? { model: choice.model } : {}), ...(choice.effort ? { effort: choice.effort } : {}) })}`,
    ),
  /** The shipped stages, for a stage added on the settings page to start from. */
  stageTemplates: () => request<{ stages: Stage[] }>("/api/stage-templates"),
  /** The whole definition as YAML, and saving it as written. */
  factoryYaml: () => request<{ text: string }>("/api/factory/yaml"),
  saveFactoryYaml: (text: string) => request<{ ok: true }>("/api/factory/yaml", { text }),
  /** Replace a repository's recipe with the operator's own. */
  saveRecipe: (name: string, recipe: unknown) => request<{ ok: true }>(`/api/recipes/${encodeURIComponent(name)}`, recipe),
  /** Take a task's correction as the repository's recipe, or drop it. */
  /** Set one of a repository's environment variables or secrets; an empty value removes it. */
  setEnv: (repository: string, name: string, value: string) =>
    request<{ ok: true }>(`/api/repositories/${encodeURIComponent(repository)}/env`, { name, value }),
  /** Forget a repository's recipe, so its next task works it out again. */
  resetRecipe: (name: string) => request<{ ok: true }>(`/api/recipes/${encodeURIComponent(name)}/reset`, {}),
  login: (token: string) => request<{ ok: true }>("/api/login", { token }),
  journal: (level?: string, before?: number) =>
    request<{ entries: LogEntry[] }>(`/api/journal?${new URLSearchParams({ ...(level ? { level } : {}), ...(before ? { before: String(before) } : {}) })}`),
  /** The changes to the definition Claude Code proposed, and how its last look at the records went. */
  scores: () => request<Scores>("/api/scores"),
  runScores: () => request<{ ok: true }>("/api/scores/run", {}),
  stopScores: () => request<{ ok: true }>("/api/scores/stop", {}),
  improvements: () => request<Improvements>("/api/improvements"),
  /** How many proposals wait for an answer. */
  waitingImprovements: () => request<{ waiting: number }>("/api/improvements/waiting"),
  lookForImprovements: () => request<{ ok: true }>("/api/improvements/look", {}),
  stopLook: () => request<{ ok: true }>("/api/improvements/look/stop", {}),
  approveImprovement: (id: string) => request<{ ok: true }>(`/api/improvements/${id}/approve`, {}),
  rejectImprovement: (id: string, note: string) => request<{ ok: true }>(`/api/improvements/${id}/reject`, { note }),
  revertImprovement: (id: string) => request<{ ok: true }>(`/api/improvements/${id}/revert`, {}),
  /** Answer that an approved change stays, although it was found to do nothing or harm. */
  keepImprovement: (id: string) => request<{ ok: true }>(`/api/improvements/${id}/keep`, {}),
  factoryAnalytics: (range = "7d") => request<FactoryAnalytics>(`/api/factory-analytics?range=${range}`),
  llm: (range = "24h") => request<LlmMetrics>(`/api/llm?range=${range}`),
  telemetry: (range = "24h") => request<Telemetry>(`/api/telemetry?range=${range}`),
  equipment: () => request<Equipment>("/api/equipment"),
  findSkills: (source: string) => request<{ skills: FoundSkill[] }>("/api/skills/find", { source }),
  addSkill: (github: string, sha: string, path: string) => request<{ skill: Skill }>("/api/skills", { github, sha, path }),
  updateSkill: (name: string) => request<{ skill: Skill }>(`/api/skills/${encodeURIComponent(name)}/update`, {}),
  setSkill: (name: string, enabled: boolean) => request<unknown>(`/api/skills/${encodeURIComponent(name)}/enabled`, { enabled }),
  removeSkill: (name: string) => request<unknown>(`/api/skills/${encodeURIComponent(name)}/remove`, {}),
  setTool: (id: string, enabled: boolean) => request<unknown>(`/api/tools/${encodeURIComponent(id)}/enabled`, { enabled }),
  nodes: (fresh = false) => request<Nodes>(`/api/nodes${fresh ? "?fresh=1" : ""}`),
  limitNode: (node: string, limits: { cpus: string | null; memory: string | null }) =>
    request<{ ok: true }>(`/api/nodes/${encodeURIComponent(node)}/limits`, limits),
  removeNode: (node: string) => request<{ ok: true }>(`/api/nodes/${encodeURIComponent(node)}/remove`, {}),
  renewJoinToken: () => request<{ ok: true }>("/api/nodes/join-token", {}),
  removeCache: (node: string, volume: string) => request<unknown>(`/api/nodes/${encodeURIComponent(node)}/caches/remove`, { volume }),
  removeSnapshot: (node: string, image: string) => request<unknown>(`/api/nodes/${encodeURIComponent(node)}/snapshots/remove`, { image }),
  resetFactory: () => request<{ ok: true }>("/api/factory/reset", {}),
  /** Start a task. Files go along as a form, each with the path it keeps under the attachments folder. */
  create: async (input: {
    prompt: string
    repo: string
    hold?: string
    model?: string
    effort?: string
    /** `on` or `off` where the task is not to judge the stages' gates as the definition says. */
    gates?: string
    /** `new` where the request is a goal and this its first task; a goal's ID where the task is one more part of that goal. */
    goal?: string
    files?: { file: File; path: string }[]
  }): Promise<Task> => {
    const fields = { prompt: input.prompt, repo: input.repo, hold: input.hold, model: input.model, effort: input.effort, gates: input.gates, goal: input.goal }
    return input.files?.length ? upload<Task>("/api/tasks", fields, input.files) : request<Task>("/api/tasks", fields)
  },
  /** Run a task's request again from the commit it started from, under another model or effort. */
  repeat: (id: string, choice: { model?: string; effort?: string }) => request<Task>(`/api/tasks/${id}/repeat`, choice),
  comparison: (id: string) => request<Comparison>(`/api/tasks/${id}/comparison`),
  /** Start the task's application on its node, to be opened in a browser; what becomes of it comes over the task's stream. */
  startPreview: (id: string) => request<{ ok: true }>(`/api/tasks/${id}/preview`, {}),
  stopPreview: (id: string) => request<{ ok: true }>(`/api/tasks/${id}/preview/stop`, {}),
  /** Something done to a task; words written to it may bring files, as a form. */
  act: (id: string, action: Action, body: Record<string, string> = {}, files: { file: File; path: string }[] = []) =>
    files.length ? upload<{ ok: true }>(`/api/tasks/${id}/${action}`, body, files) : request<{ ok: true }>(`/api/tasks/${id}/${action}`, body),
}
