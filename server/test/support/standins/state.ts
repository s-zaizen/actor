import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * What the stand-ins know. A test's factory runs the real server, agent and workers, and in the place of
 * Docker, the devcontainer CLI, Claude Code and gh it puts the commands of this folder on their `PATH`. Each call
 * of a stand-in is a process of its own, so what they know is kept in files of one folder under the test's
 * sandbox: Docker's containers, volumes and images, what Claude Code is to do, the pull requests gh opened, and
 * a line for every call any of them got. The test reads and writes the same files.
 */

/** The variable that names the folder to a stand-in. */
export const STANDINS = 'ACTOR_STANDINS'

/**
 * The variable that names the folder GitHub is in. Each machine of a factory has stand-ins and a Docker of its
 * own; GitHub, with its repositories and pull requests, is one for all of them: the first machine's folder.
 */
export const GITHUB = 'ACTOR_STANDIN_GITHUB'

export interface Container {
  id: string
  name: string
  image: string
  labels: Record<string, string>
  running: boolean
}

/** What the stand-in for Docker has, and the machine it says it runs on. */
export interface Docker {
  containers: Container[]
  volumes: { name: string; labels: Record<string, string> }[]
  images: { name: string; labels: Record<string, string>; size: string }[]
  networks: string[]
  /** CPUs, and bytes of memory in all and free right now; the load average; bytes of disk free and in all. */
  machine: { cpus: number; memory: number; available: number; load: number; disk: { free: number; total: number } }
}

export const GIB = 2 ** 30

const DOCKER: Docker = {
  containers: [],
  volumes: [],
  images: [],
  networks: [],
  machine: { cpus: 8, memory: 32 * GIB, available: 24 * GIB, load: 0.5, disk: { free: 400 * GIB, total: 500 * GIB } },
}

/** A pull request the stand-in for gh opened. */
export interface Pull {
  number: number
  url: string
  repo: string
  base: string | null
  head: string
  title: string
  body: string
  draft: boolean
  state: 'OPEN' | 'MERGED' | 'CLOSED'
}

/** Something a test told a stand-in to get wrong: how many more times, and what it says when it does. */
export interface Fault {
  times: number
  message?: string
  [more: string]: unknown
}

/** One call a stand-in got: its arguments as given, where it ran, and what it found out about the call. */
export interface Call {
  tool: string
  args: string[]
  cwd: string
  at: string
  [more: string]: unknown
}

/** The files of one folder of stand-ins. */
export function stateIn(dir: string) {
  mkdirSync(dir, { recursive: true })
  const file = (name: string) => join(dir, `${name}.json`)

  /** One process at a time between the lock's making and its removal; a lock left by a process that died is taken over. */
  function alone<T>(work: () => T): T {
    const lock = join(dir, '.lock')
    const tick = new Int32Array(new SharedArrayBuffer(4))
    for (;;) {
      try {
        closeSync(openSync(lock, 'wx'))
        break
      } catch {
        try {
          if (Date.now() - statSync(lock).mtimeMs > 5000) rmSync(lock, { force: true })
        } catch {
          // Released between the two looks.
        }
        Atomics.wait(tick, 0, 0, 3)
      }
    }
    try {
      return work()
    } finally {
      rmSync(lock, { force: true })
    }
  }

  function read<T>(name: string, initial: T): T {
    return existsSync(file(name)) ? (JSON.parse(readFileSync(file(name), 'utf8')) as T) : structuredClone(initial)
  }

  /** Read a file, change what it holds, and write it back, with no other stand-in in between. Returns what `change` returns. */
  function update<T, R>(name: string, initial: T, change: (value: T) => R): R {
    return alone(() => {
      const value = read(name, initial)
      const result = change(value)
      writeFileSync(`${file(name)}.tmp`, JSON.stringify(value, null, 2))
      renameSync(`${file(name)}.tmp`, file(name))
      return result
    })
  }

  return {
    dir,
    read,
    update,
    docker: <R>(change: (docker: Docker) => R): R => update('docker', DOCKER, change),
    pulls: <R>(change: (pulls: Pull[]) => R): R => update('pulls', [] as Pull[], change),
    /** Tell a stand-in to fail at something, `times` times: `devcontainer up`, `gh pr create`, … */
    break(what: string, fault: Fault): void {
      update('faults', {} as Record<string, Fault>, faults => void (faults[what] = fault))
    },
    /** Whether a stand-in is to fail at this now; each time it is asked counts as one. */
    fault(what: string, applies: (fault: Fault) => boolean = () => true): Fault | undefined {
      return update('faults', {} as Record<string, Fault>, faults => {
        const fault = faults[what]
        if (!fault || fault.times <= 0 || !applies(fault)) return undefined
        fault.times--
        return fault
      })
    },
    /** Note a call. One line per call, in the order the calls began. */
    called(tool: string, args: string[], more: Record<string, unknown> = {}): void {
      appendFileSync(join(dir, 'calls.jsonl'), `${JSON.stringify({ tool, args, cwd: process.cwd(), at: new Date().toISOString(), ...more })}\n`)
    },
    calls(tool?: string): Call[] {
      if (!existsSync(join(dir, 'calls.jsonl'))) return []
      return readFileSync(join(dir, 'calls.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line) as Call)
        .filter(call => !tool || call.tool === tool)
    },
  }
}

export type State = ReturnType<typeof stateIn>

/** The state of the stand-in that is running: the folder its environment names. Without one it is not in a test's factory, and stops. */
export function ownState(): State {
  const dir = process.env[STANDINS]
  if (!dir) {
    console.error(`${STANDINS} is not set: this command only stands in for the real one inside a test's factory.`)
    process.exit(70)
  }
  return stateIn(dir)
}

/** GitHub as the stand-in that is running sees it: the folder with the repositories and the pull requests. */
export const ownGithub = (): State => stateIn(process.env[GITHUB] ?? process.env[STANDINS] ?? '')

/** A stand-in that was asked for something it does not know says so loudly: the test then shows what actor asked that the stand-in lacks. */
export function notUnderstood(state: State, tool: string, args: string[]): never {
  state.called(tool, args, { unknown: true })
  console.error(`The stand-in for ${tool} does not know: ${tool} ${args.join(' ')}`)
  process.exit(64)
}

/** The value after a flag, each time the flag is given: `--filter a --filter b`. */
export const valuesOf = (args: string[], ...flags: string[]): string[] => args.flatMap((arg, index) => (flags.includes(arg) ? [args[index + 1]] : []))

/** `key=value` pairs as a map. */
export const pairs = (entries: string[]): Record<string, string> =>
  Object.fromEntries(
    entries.map(entry => {
      const at = entry.indexOf('=')
      return at === -1 ? [entry, ''] : [entry.slice(0, at), entry.slice(at + 1)]
    }),
  )
