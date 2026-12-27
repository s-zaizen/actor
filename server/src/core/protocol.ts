import type { Secrets } from './credentials.ts'
import type { Equipment } from './equipment.ts'
import type { Factory, Stage } from './factory.ts'
import type { Localized } from './i18n.ts'
import type { Recipe } from './recipe.ts'
import type { Task, TaskPatch } from './task.ts'

/**
 * What the server and a node say to each other. On each node an agent
 * (`agent.ts`) asks the server for work and starts a worker (`worker.ts`), one
 * process per job. The worker reads the job as the first line of its input
 * and answers in lines of JSON; the agent carries those to the server.
 */
export const PROTOCOL = 1

/** What a task may use on its node: CPUs, and memory in GiB. */
export interface Resources {
  cpus: number
  memory: number
}

/** Asked for when neither the recipe nor a measurement says more. */
export const DEFAULT_RESOURCES: Resources = { cpus: 4, memory: 8 }

/** Everything a node needs to work on a task. It keeps none of it between jobs. */
interface TaskJob {
  task: Task
  factory: Factory
  /** The credentials in use on the server; the node has none of its own. */
  credentials: Secrets
}

export type Job = { protocol: number } & (
  | (TaskJob & {
      op: 'run'
      recipe?: Recipe
      /** The repository's variables and secrets, as entered on the settings page. */
      env: Record<string, string>
      resources: Resources
      /** The node's shared pool: the cgroup the task's containers go under. Left out, the task has `resources` to itself. */
      pool?: string
      /** The most one container of the task may hold, in GiB, where the node has a pool. */
      ceiling?: number
      /** The skills and tools that are on. */
      equipment?: Equipment
      stages: Stage[]
      /** The stage the operator let the task go on from; the node knows whether that stage skipped the one after it. */
      after?: string
      feedback: string
    })
  /**
   * Start the repository's application in the environment of a task that waits for review, and carry the
   * connections of the operator's browser to it until told to stop. `channel` names this preview to the server
   * when the node opens the connections they travel on. The rest is what a run gets, to start the environment
   * again with: a task's containers may have been stopped for the wait.
   */
  | (TaskJob & {
      op: 'preview'
      recipe?: Recipe
      env: Record<string, string>
      resources: Resources
      pool?: string
      ceiling?: number
      equipment?: Equipment
      channel: string
    })
  | (TaskJob & { op: 'publish' })
  | (TaskJob & { op: 'teardown' })
  /** Stop the task's containers and keep them; the task's next run starts them again. Answers how many were running. */
  | (TaskJob & { op: 'pause' })
  | (TaskJob & { op: 'diff' })
  | { op: 'status' }
  /** How large each cache is. Docker measures them file by file, which takes a while. */
  | { op: 'cache-sizes' }
  | { op: 'remove-cache'; volume: string }
  | { op: 'remove-snapshot'; image: string }
)

/** A build cache kept on a node between tasks. */
export interface CacheVolume {
  volume: string
  repository: string
  path: string
  /** Bytes, once it has been measured. */
  size: number | null
}

/** A repository's environment, saved on a node as an image right after it was first created there. */
export interface Snapshot {
  image: string
  repository: string
  /** Bytes, with the layers it shares with other images. */
  size: number | null
}

/** What a node is and has, as its worker finds it. */
export interface NodeStatus {
  cpus: number
  /** Bytes of memory Docker can use there. */
  memory: number
  /** Bytes of it that nothing holds right now; null when it could not be asked. */
  available: number | null
  /** How many processes wanted a CPU on average over the last minute (the load average); null when it could not be asked. */
  load: number | null
  /** Whether the node reaches GitHub, which every task needs. */
  online: boolean
  /** Bytes free and in all on Docker's disk; null when it could not be asked. */
  disk: { free: number; total: number } | null
  /** The tools a task needs, by name, with the version found or null. */
  tools: Record<'docker' | 'devcontainer' | 'git' | 'gh', string | null>
  caches: CacheVolume[]
  snapshots: Snapshot[]
  /**
   * The cgroup this node keeps the containers of all tasks under, with the bytes
   * they may hold together; null where the node has none, or one without a limit.
   */
  pool: { parent: string; memory: number } | null
}

/** From a worker to the server. */
export type Upstream =
  | { type: 'hello'; protocol: number }
  | { type: 'event'; stage: string | null; data: unknown }
  | { type: 'task'; patch: TaskPatch }
  | { type: 'recipe'; recipe: Recipe }
  /** What is happening right now, for the page only; it is not kept. */
  | { type: 'progress'; text: string }
  /** The most memory one of the task's containers held, in bytes. */
  | { type: 'usage'; memory: number }
  /** What a preview is doing as it starts, for the page only: it is no part of the task's record. */
  | { type: 'step'; text: Localized; level: 'info' | 'error' }
  /** A preview's application answers: the port it listens on in the environment, and the page to open first. */
  | { type: 'preview'; port: number; path: string }
  | { type: 'done'; value?: unknown }
  /** `message` is for the operator, with its translations when the worker wrote it itself. */
  | { type: 'failed'; message: Localized }

/**
 * From the server to a running worker. Words that came with files bring the task's attachments as they stand
 * now (the column), for the node to fetch the new ones before the stage that hears the words.
 */
export type Downstream = { type: 'stop' } | { type: 'say'; text: string; attachments?: string }

/** What the server tells a node's agent when the agent asks: start a job, or pass a word to one that runs. */
export type Command = { type: 'start'; id: string; job: Job } | { type: 'tell'; id: string; message: Downstream }

/** A job an agent has, as it tells the server. `task` and `resources` are there for a task's run, so a restarted server can take it up again. */
export interface Report {
  id: string
  task?: string
  resources?: Resources
}
