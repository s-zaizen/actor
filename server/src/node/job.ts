import type { ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Localized } from '../core/i18n.ts'
import { DATA } from '../core/paths.ts'
import type { Resources, Upstream } from '../core/protocol.ts'
import type { Recipe, Service } from '../core/recipe.ts'
import type { Filled } from '../core/report.ts'
import type { Task, TaskPatch } from '../core/task.ts'

/**
 * What the parts of a job's work share: the job as it stands, and how what
 * they find out goes back to the server. A worker process (`worker.ts`) does
 * one job, so there is one of each. It has no database and no settings of
 * its own, only what the job brought. The other files read these; they are
 * set here alone.
 */

/** How a message reaches the server. */
export let report: (message: Upstream) => void = () => {}

/** The task as this job has changed it so far. */
export let current: Task | undefined

/** The repository's recipe as it stands, and what the task may use; set by a `run` job. */
export let recipeNow: Recipe | undefined

export let limits: Resources | undefined

/** The node's shared pool, where it has one: its cgroup, and the most one container may hold there, in GiB. */
export let pool: { parent: string; ceiling: number } | undefined

export const children = new Map<string, ChildProcess>()

export const stopped = new Set<string>()

/** What the operator said while a stage was running; the next stage gets it. */
export const pending = new Map<string, string[]>()

/** The task's attachments as the operator's last words with files left them, until the next stage fetches the new ones. */
export const arrived = new Map<string, string>()

/**
 * The commands the agent has started in the environment and not heard back from, by the ID of the call: what
 * each runs, since when, its time limit in seconds where that is known, and whether the operator was told that
 * it sits there.
 */
export const underway = new Map<string, { text: string; since: number; limit?: number; told?: boolean }>()

/** The variables and secrets of the task's repository, as entered on the settings page, while the task runs. */
export const operatorEnv = new Map<string, Record<string, string>>()

/**
 * How the operator's values reach a container without being written to a file
 * or a command line: the devcontainer CLI gets each one in its own environment
 * under this name, and the config's `remoteEnv` refers to it from there.
 */
export const carried = (name: string) => `ACTOR_ENV_${name}`

/** Fill `${NAME}` in a recipe's value with the operator's value of that name. */
export const filled = (task: Task, value: string) => value.replace(/\$\{(\w+)\}/g, (whole, name: string) => operatorEnv.get(task.id)?.[name] ?? whole)

export function emit(_taskId: string, stage: string | null, data: unknown): void {
  report({ type: 'event', stage, data })
}

export function note(taskId: string, stage: string | null, text: Localized, level: 'info' | 'error' = 'info'): void {
  emit(taskId, stage, { type: 'actor', level, text })
}

export function set(_taskId: string, patch: TaskPatch): Task {
  // The diff goes to the server and is not kept here.
  const { diff: _diff, ...rest } = patch
  const task = { ...current!, ...rest }
  current = task
  report({ type: 'task', patch })
  return task
}

export const getTask = (_taskId: string) => current

let lastProgress = { text: '', at: 0 }

/** Say what is happening right now. Shown on the page while it is true, and not kept. */
export function progress(text: string): void {
  // Colours and cursor movement of a terminal, then the last line that says something.
  const line =
    text
      .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
      .split(/[\r\n]+/)
      .filter(part => part.trim())
      .at(-1)
      ?.trim()
      .slice(0, 240) ?? ''
  if (line === lastProgress.text || (line && Date.now() - lastProgress.at < 500)) return
  lastProgress = { text: line, at: Date.now() }
  report({ type: 'progress', text: line })
}

export const workDir = (task: Task) => join(DATA, 'work', task.id, task.repo)

export const overrideConfig = (task: Task) => join(workDir(task), '.devcontainer', '.actor.devcontainer.json')

/** The kind of environment the task runs in, kept so that a later run does not choose again. */
export const chosenEnvironment = (task: Task) => join(DATA, 'work', task.id, `.environment-${task.repo}`)

/** The network a task's environment shares with the services started beside it. */
export const network = (task: Task) => `actor-${task.id}`.toLowerCase()

/**
 * A service started from a repository is handled as the task's own checkout is: the same functions, its own
 * folder beside the checkout, named with this before the service's name.
 */
const SERVICE = 'svc-'

export const serviceUnit = (task: Task, service: Service): Task => ({ ...task, repo: `${SERVICE}${service.name}` })

/** The service a unit stands for; undefined for the task's own checkout. */
export const serviceOf = (unit: Task): string | undefined => (unit.repo.startsWith(SERVICE) ? unit.repo.slice(SERVICE.length) : undefined)

/** The folders of a task's work that hold its services' checkouts, as units to handle like the task's own. */
export const serviceUnits = (task: Task, folders: string[]): Task[] => folders.filter(name => name.startsWith(SERVICE)).map(repo => ({ ...task, repo }))

export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export const projectName = (task: Task) => `actor-${task.id}-${task.repo}`.toLowerCase().replace(/[^a-z0-9_-]/g, '-')

export function track(taskId: string) {
  return (child: ChildProcess) => {
    children.set(taskId, child)
    child.on('close', () => children.delete(taskId))
  }
}

/** A step's closing report: the same sections every time, shown as a form and not as prose. */
export function conclude(taskId: string, stage: string | null, title: Localized, sections: Filled[]): void {
  emit(taskId, stage, { type: 'actor', level: 'report', text: title, sections })
}

/** Where this node keeps the recipe a task of a repository last saved, for the tasks of it that were waiting meanwhile. */
const savedRecipe = (repo: string) => join(DATA, 'recipes', `${repo.replace(/[^\w.-]+/g, '-')}.json`)

/** When this worker took its task up: what was saved here before that, the server has given it already. */
let began = Date.now()

/** The recipe is kept on the server; this node only works from it. */
export function saveRecipe(recipe: Recipe): Recipe {
  recipeNow = recipe
  report({ type: 'recipe', recipe })
  if (current) {
    mkdirSync(dirname(savedRecipe(current.repo)), { recursive: true })
    writeFileSync(savedRecipe(current.repo), JSON.stringify(recipe))
  }
  return recipe
}

/**
 * Take the recipe another task of the same repository saved on this node since this one was taken up: a task
 * that waited for another to make the repository's environment works from the recipe as that one left it, and
 * not from the one it was handed before, which the other may have corrected.
 */
export function refreshRecipe(): void {
  const file = current && savedRecipe(current.repo)
  if (!file || !existsSync(file) || statSync(file).mtimeMs <= began) return
  try {
    recipeNow = JSON.parse(readFileSync(file, 'utf8')) as Recipe
  } catch {
    // Half written, or not a recipe: the one this task was handed stands.
  }
}

/** What the recipe had installed in the task's environment, kept beside its checkout: the commands, as the recipe lists them. */
export const installMarker = (task: Task) => join(DATA, 'work', task.id, '.install')

/** Left in the task's folder when its containers were stopped to wait for the operator. */
export const restMarker = (task: Task) => join(DATA, 'work', task.id, '.rested')

/** Take a job up: where its messages go, the task it is about, and for a run what the task may use. */
export function begin(
  send: (message: Upstream) => void,
  task?: Task,
  run?: { recipe?: Recipe; resources: Resources; pool?: string; ceiling?: number; env: Record<string, string> },
): void {
  report = send
  current = task
  if (!task || !run) return
  began = Date.now()
  recipeNow = run.recipe
  limits = run.resources
  pool = run.pool && run.ceiling ? { parent: run.pool, ceiling: run.ceiling } : undefined
  operatorEnv.set(task.id, run.env)
}
