import { spawn, spawnSync } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { delimiter, dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { parse, stringify } from 'yaml'
import { SANDBOX } from './env.ts'
import type { Step } from './standins/claude.ts'
import type { Router } from './standins/openrouter.ts'
import type { CodexStep } from './standins/codex.ts'
import type { PiStep } from './standins/pi.ts'
import { GITHUB, STANDINS, stateIn } from './standins/state.ts'
import type { Call, Docker, Pull, State } from './standins/state.ts'
import type { Localized } from '../../src/core/i18n.ts'
import type { Status, Task, TaskEvent } from '../../src/core/task.ts'

/**
 * A factory of the test's own: the real server, with its agent and the workers the agent starts, in a folder
 * under the test's sandbox. What a factory needs from outside is stood in for (`standins/`): Docker, the
 * devcontainer CLI, Claude Code and gh are commands that keep notes instead of doing the work, and GitHub is a
 * folder of bare repositories that git is pointed at. Everything of actor's own runs as it is: a test asks the
 * API what the page asks, and reads what the stand-ins were told.
 */

const SERVER = join(import.meta.dirname, '../..')

const STANDIN_FILES = join(import.meta.dirname, 'standins')

/**
 * A factory starts hundreds of short processes that read the same files: every call of a stand-in, every worker.
 * What Node made of a file once is kept here for the next process, and for the next run of the tests.
 */
const COMPILED = join(SERVER, 'node_modules', '.cache', 'actor-tests')

/** Where a plain tool is on this machine. */
function onPath(name: string): string | undefined {
  return (process.env.PATH ?? '')
    .split(delimiter)
    .map(folder => join(folder, name))
    .find(file => existsSync(file))
}

/** The plain tools a command run "inside" a stand-in container finds, and nothing else of the machine. */
const INSIDE = [
  'sh',
  'bash',
  'env',
  'cat',
  'ls',
  'mkdir',
  'rm',
  'cp',
  'mv',
  'ln',
  'chmod',
  'touch',
  'sleep',
  'true',
  'false',
  'test',
  'dirname',
  'basename',
].concat(['head', 'tail', 'grep', 'sed', 'tr', 'printf', 'date', 'uname', 'id', 'pwd', 'wc', 'sort', 'tee', 'kill', 'git'])

/**
 * Put the stand-ins of one machine in a folder: `bin/`, to go first on the `PATH` of whatever is to find them in
 * place of the real commands, and `inside/`, the whole `PATH` of a command run in a stand-in container. `github`
 * is the folder of the machine that holds GitHub, for a machine that is not the first.
 */
export function standins(dir: string, github = dir): { state: State; bin: string } {
  const state = stateIn(dir)
  const bin = join(dir, 'bin')
  const inside = join(dir, 'inside')
  for (const folder of [bin, inside, join(dir, 'remotes'), join(dir, 'released')]) mkdirSync(folder, { recursive: true })
  // A stand-in finds its notes whoever calls it and with whatever environment: where they are is written into the command.
  const command = (file: string, standin: string) => {
    const run = `exec '${process.execPath}' '${join(STANDIN_FILES, `${standin}.ts`)}' "$@"`
    writeFileSync(file, `#!/bin/sh\nexport ${STANDINS}='${dir}' ${GITHUB}='${github}' NODE_COMPILE_CACHE='${COMPILED}'\n${run}\n`)
    chmodSync(file, 0o755)
  }
  for (const standin of ['docker', 'devcontainer', 'claude', 'gh']) command(join(bin, standin), standin)
  command(join(inside, 'claude'), 'claude')
  command(join(inside, 'pi'), 'pi')
  command(join(inside, 'codex'), 'codex')
  for (const tool of INSIDE) {
    const real = onPath(tool)
    if (real && !existsSync(join(inside, tool))) symlinkSync(real, join(inside, tool))
  }
  if (!existsSync(join(inside, 'node'))) symlinkSync(process.execPath, join(inside, 'node'))
  // Nothing inside reaches the network either.
  writeFileSync(join(inside, 'curl'), `#!/bin/sh\necho "curl: (6) Could not resolve host: a test's factory reaches nothing outside the machine" >&2\nexit 6\n`)
  chmodSync(join(inside, 'curl'), 0o755)
  return { state, bin }
}

function git(cwd: string, ...words: string[]): string {
  const ran = spawnSync('git', ['-c', 'user.name=Somebody', '-c', 'user.email=somebody@example.test', '-c', 'init.defaultBranch=main', ...words], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' },
  })
  if (ran.status !== 0) throw new Error(`git ${words.join(' ')}: ${ran.stderr}`)
  return ran.stdout
}

/** A repository as GitHub has it, in the stand-ins' folder. */
export class Remote {
  readonly dir: string

  constructor(github: State, repository: string) {
    this.dir = join(github.dir, 'remotes', `${repository}.git`)
  }

  /** Make the repository with a first commit of these files on `main`. */
  create(files: Record<string, string>): this {
    mkdirSync(dirname(this.dir), { recursive: true })
    git(dirname(this.dir), 'init', '-q', '--bare', this.dir)
    this.commit(files, 'First commit')
    return this
  }

  /** Add a commit to a branch, as somebody pushing to GitHub would; `null` removes a file. Returns the commit. */
  commit(files: Record<string, string | null>, message: string, branch = 'main'): string {
    const scratch = mkdtempSync(join(SANDBOX, 'scratch-'))
    try {
      git(scratch, 'init', '-q')
      git(scratch, 'remote', 'add', 'origin', this.dir)
      if (this.branches().includes(branch)) {
        git(scratch, 'fetch', '-q', 'origin', branch)
        git(scratch, 'checkout', '-q', '-B', branch, 'FETCH_HEAD')
      } else git(scratch, 'checkout', '-q', '-B', branch)
      for (const [path, text] of Object.entries(files)) {
        if (text === null) rmSync(join(scratch, path), { recursive: true, force: true })
        else {
          mkdirSync(dirname(join(scratch, path)), { recursive: true })
          writeFileSync(join(scratch, path), text)
        }
      }
      git(scratch, 'add', '-A')
      git(scratch, 'commit', '-q', '--allow-empty', '-m', message)
      git(scratch, 'push', '-q', 'origin', `HEAD:refs/heads/${branch}`)
      return git(scratch, 'rev-parse', 'HEAD').trim()
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }

  git(...words: string[]): string {
    return git(this.dir, ...words)
  }

  branches(): string[] {
    return this.git('for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n').filter(Boolean)
  }

  /** A file as a branch or commit has it; undefined when it has none. */
  read(ref: string, path: string): string | undefined {
    const ran = spawnSync('git', ['--git-dir', this.dir, 'show', `${ref}:${path}`], { encoding: 'utf8' })
    return ran.status === 0 ? ran.stdout : undefined
  }

  head(ref = 'main'): string {
    return this.git('rev-parse', ref).trim()
  }
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => resolve(port))
    })
  })

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * How long a test waits for the factory to come to something, in milliseconds. Nothing takes this long when all is
 * well: it only says how soon a wait that will never be answered gives up. The shared machines that run the checks
 * (they set `CI`) are several times slower than the one a test is written on, and what takes five seconds here
 * has taken twenty there, so they get that many times the patience.
 */
const PATIENCE = (process.env.CI ? 4 : 1) * 30_000

/** One machine of a factory, as a test sees it: what its stand-ins are to do, and what they were asked. */
export class Machine {
  readonly standins: State

  constructor(state: State) {
    this.standins = state
  }

  /** What the stand-in for Claude Code does on this machine from now on: the first step that fits a call is taken. */
  claude(steps: Step[]): void {
    this.standins.update('claude', [] as Step[], kept => void kept.splice(0, kept.length, ...steps))
  }

  /**
   * What the stand-in for pi does on this machine from now on: the first step that fits a call is taken.
   * `catalog` is what pi has in its own catalog of models, each as `provider/id`.
   */
  pi(steps: PiStep[], catalog: string[] = []): void {
    this.standins.update('pi', [] as PiStep[], kept => void kept.splice(0, kept.length, ...steps))
    this.standins.update('pi-catalog', [] as string[], kept => void kept.splice(0, kept.length, ...catalog))
  }

  /** What the stand-in for Codex does on this machine from now on: the first step that fits a call is taken. */
  codex(steps: CodexStep[]): void {
    this.standins.update('codex', [] as CodexStep[], kept => void kept.splice(0, kept.length, ...steps))
  }

  /**
   * What the stand-in for act prints on this machine from now on, a line an event as act prints them with `--json`:
   * for the runs on the task's work (`head`) and on the commit it started from (`base`), the runs in turn, the
   * last of them for every run after it.
   */
  ci(runs: { head?: string[][]; base?: string[][] }): void {
    this.standins.update('act', {} as Record<string, string[][]>, kept => void Object.assign(kept, { head: [], base: [], ...runs }))
  }

  /** What OpenRouter has, for this machine, from now on; `null` takes OpenRouter away again. */
  openrouter(router: Router | null): void {
    writeFileSync(join(this.standins.dir, 'openrouter.json'), JSON.stringify(router))
  }

  /** Let a call of the stand-in for Claude Code end that a step holds. */
  release(name: string): void {
    writeFileSync(join(this.standins.dir, 'released', name), '')
  }

  /** The calls a stand-in got on this machine, oldest first. */
  calls(tool?: string): Call[] {
    return this.standins.calls(tool)
  }

  /** The calls of the stand-in for Claude Code that were stages of a task, oldest first. */
  stages(task: string): Call[] {
    return this.calls('claude').filter(call => call.cwd.includes(`/work/${task}/`) && call.kind !== 'recipe')
  }

  /** What actor asked of a stand-in that the stand-in does not know: nothing, in a test that passes. */
  notUnderstood(): string[] {
    return this.calls()
      .filter(call => call.unknown)
      .map(call => `${call.tool} ${call.args.join(' ')}`)
  }

  /** What this machine's Docker has. */
  docker(): Docker {
    return this.standins.docker(docker => structuredClone(docker))
  }

  /** Whether the machine reaches GitHub; a machine that does not gets no task. */
  set online(reaches: boolean) {
    if (reaches) rmSync(join(this.standins.dir, 'offline'), { force: true })
    else writeFileSync(join(this.standins.dir, 'offline'), '')
  }
}

/** Another machine than the server's: an agent of its own, with its own data folder and its own Docker. */
export class Node extends Machine {
  readonly name: string
  readonly data: string
  private readonly agent: ChildProcess

  /** The agent's exit code, once it has ended. */
  readonly ended: Promise<number | null>

  constructor(name: string, data: string, state: State, agent: ChildProcess) {
    super(state)
    this.name = name
    this.data = data
    this.agent = agent
    this.ended = new Promise(resolve => agent.once('close', code => resolve(code)))
  }

  /** End the agent and its work at once, as a machine going away would. */
  async stop(): Promise<void> {
    if (this.agent.exitCode === null && this.agent.signalCode === null) process.kill(-this.agent.pid!, 'SIGKILL')
    await this.ended
  }
}

export interface FactoryOptions {
  /** The repositories GitHub has, by `owner/repo`: the files of each one's first commit on `main`. */
  repositories?: Record<string, Record<string, string>>
  /**
   * The definition the factory starts with, as YAML. Left out, it is the shipped one (its stages, with their
   * instructions and report forms) for the repositories above, each named by the last part of its `owner/repo`.
   */
  definition?: string
  /** More of the server's environment, over what the factory sets; an empty text takes a variable away. */
  env?: Record<string, string>
  /** Whether the server's machine is a node too. Without, no task runs until a node is started with `node()`. */
  local?: boolean
  /** The server's machine as its Docker describes it: CPUs, memory, free disk. */
  machine?: Partial<Docker['machine']>
  /** The port of the page and its API, with the agents' listener on the next one; free ones when left out. */
  port?: number
  /**
   * The files of the built page, by path. With them the server serves a page; without, it serves what the
   * checkout has built, or none. The tests of the API need no page.
   */
  page?: Record<string, string>
}

/** What an API call came back with. */
export interface Answer<T> {
  status: number
  body: T
  headers: Headers
}

let count = 0

/** The factories this process started, so that none outlives it. */
const started = new Set<Factory>()
process.on('exit', () => {
  for (const factory of started) factory.kill()
})

export class Factory extends Machine {
  readonly dir: string
  readonly data: string
  readonly port: number
  readonly agentPort: number
  /** Where a browser finds the preview of a task's application. */
  readonly previewPort: number
  /** The cookie of a signed-in page, where the factory asks for an access token; see `signIn`. */
  signedIn: Record<string, string> | undefined
  private readonly env: NodeJS.ProcessEnv
  private server: ChildProcess | undefined
  private nodes: ChildProcess[] = []
  private printed = ''

  private constructor(dir: string, bin: string, state: State, ports: [number, number, number], options: FactoryOptions) {
    super(state)
    this.dir = dir
    this.data = join(dir, 'data')
    this.port = ports[0]
    this.agentPort = ports[1]
    this.previewPort = ports[2]
    this.env = {
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      HOME: join(dir, 'home'),
      TMPDIR: process.env.TMPDIR,
      LANG: process.env.LANG,
      [STANDINS]: state.dir,
      // Named, so that actor does not ask the docker command for it before every call.
      DOCKER_HOST: 'unix:///var/run/standin-docker.sock',
      NODE_OPTIONS: `--import=${pathToFileURL(join(STANDIN_FILES, 'offline.ts')).href}`,
      NODE_COMPILE_CACHE: COMPILED,
      // GitHub is a folder here: every URL of it leads there.
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `url.${pathToFileURL(join(state.dir, 'remotes')).href}/.insteadOf`,
      GIT_CONFIG_VALUE_0: 'https://github.com/',
      GIT_TERMINAL_PROMPT: '0',
      ACTOR_DATA: this.data,
      ACTOR_HOST: '127.0.0.1',
      ACTOR_PORT: String(this.port),
      ACTOR_AGENT_HOST: '127.0.0.1',
      ACTOR_AGENT_PORT: String(this.agentPort),
      ACTOR_PREVIEW_PORT: String(this.previewPort),
      ACTOR_NODE_NAME: 'local',
      ACTOR_LOCAL_AGENT: options.local === false ? '0' : '1',
      CLAUDE_CODE_OAUTH_TOKEN: 'sk-ant-oat01-standin',
      GH_TOKEN: 'ghs_standin',
      ACTOR_GIT_NAME: 'actor',
      ACTOR_GIT_EMAIL: 'actor@example.test',
      ...options.env,
    }
    for (const [name, value] of Object.entries(this.env)) if (value === '' || value === undefined) delete this.env[name]
  }

  /** Set a factory up and start its server. It is ready when this returns: the page answers, and the server's own node has said what it has. */
  static async start(options: FactoryOptions = {}): Promise<Factory> {
    const dir = join(SANDBOX, `factory-${++count}`)
    for (const folder of ['data', 'home']) mkdirSync(join(dir, folder), { recursive: true })
    const { state, bin } = standins(join(dir, 'standins'))
    if (options.machine) state.docker(docker => void Object.assign(docker.machine, options.machine))
    const repositories = options.repositories ?? {}
    for (const [github, files] of Object.entries(repositories)) new Remote(state, github).create(files)
    if (options.page) {
      // An installation of its own: the checkout's definition, stages and scorers, and this page.
      const root = join(dir, 'root')
      mkdirSync(root, { recursive: true })
      for (const shipped of ['factory.yaml', 'stages', 'scorers']) symlinkSync(join(SERVER, '..', shipped), join(root, shipped))
      for (const [path, text] of Object.entries(options.page)) {
        mkdirSync(dirname(join(root, 'web/dist', path)), { recursive: true })
        writeFileSync(join(root, 'web/dist', path), text)
      }
      options = { ...options, env: { ACTOR_ROOT: root, ...options.env } }
    }
    const ports: [number, number, number] = options.port
      ? [options.port, options.port + 1, options.port + 2]
      : [await freePort(), await freePort(), await freePort()]
    const factory = new Factory(dir, bin, state, ports, options)
    const named = Object.fromEntries(Object.keys(repositories).map(github => [github.split('/')[1], github]))
    writeFileSync(join(factory.data, 'factory.yaml'), options.definition ?? shippedFor(named))
    started.add(factory)
    await factory.up()
    return factory
  }

  get url(): string {
    return `http://127.0.0.1:${this.port}`
  }

  get agentUrl(): string {
    return `http://127.0.0.1:${this.agentPort}`
  }

  /** The address a browser on this machine opens a preview at. */
  get previewUrl(): string {
    return `http://127.0.0.1:${this.previewPort}`
  }

  /** actor's own log as the server and the nodes wrote it: each line that is whole, read. */
  log(): ({ time: string; level: string; event: string } & Record<string, unknown>)[] {
    return this.printed
      .split('\n')
      .filter(line => line.startsWith('{"time":') && line.endsWith('}'))
      .map(line => JSON.parse(line))
  }

  /** Everything the server and the nodes printed, as it is. */
  printedAll(): string {
    return this.printed
  }

  /** The end of what the server and the nodes printed, for the message of a test that fails. */
  output(): string {
    return this.printed.split('\n').slice(-40).join('\n')
  }

  private async up(): Promise<void> {
    const server = spawn(process.execPath, [join(SERVER, 'src/main.ts')], { cwd: SERVER, env: this.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
    this.server = server
    let ended = false
    server.stdout!.on('data', chunk => (this.printed += chunk))
    server.stderr!.on('data', chunk => (this.printed += chunk))
    server.on('close', () => (ended = true))
    const local = this.env.ACTOR_LOCAL_AGENT !== '0'
    for (let waited = 0; ; waited += 25) {
      if (ended) throw new Error(`The server ended as it started.\n${this.output()}`)
      if (waited > PATIENCE) throw new Error(`The server was not ready after ${PATIENCE / 1000} seconds.\n${this.output()}`)
      const nodes = await this.api<{ nodes: { name: string; there: boolean; status: unknown }[] }>('/api/nodes').catch(() => undefined)
      if (nodes?.status === 200 && (!local || nodes.body.nodes.some(node => node.name === 'local' && node.there && node.status))) return
      // It asks for an access token: it is up, and what its node has is for the test to ask once signed in.
      if (nodes?.status === 401) return
      await sleep(25)
    }
  }

  /** Sign in with the access token and keep the cookie for the calls that follow. */
  async signIn(token: string): Promise<Answer<unknown>> {
    const answer = await this.api('/api/login', { body: { token } })
    const cookie = answer.headers.get('set-cookie')?.split(';')[0]
    if (cookie) this.signedIn = { cookie }
    return answer
  }

  /** End the server and the nodes, and with them their work. */
  async stop(): Promise<void> {
    writeFileSync(join(this.standins.dir, 'shutdown'), '')
    const running = [this.server, ...this.nodes].filter(child => child !== undefined && child.exitCode === null && child.signalCode === null)
    const ended = Promise.all(running.map(child => new Promise<void>(resolve => child!.once('close', () => resolve()))))
    this.kill('SIGTERM')
    const force = setTimeout(() => this.kill('SIGKILL'), 3000)
    await ended
    clearTimeout(force)
    this.server = undefined
    this.nodes = []
    started.delete(this)
  }

  /** Signal the server and the nodes, each with everything it started. */
  kill(signal: NodeJS.Signals = 'SIGKILL'): void {
    for (const child of [this.server, ...this.nodes]) {
      if (!child?.pid) continue
      try {
        process.kill(-child.pid, signal)
      } catch {
        // Gone already.
      }
    }
  }

  /** Stop the server alone, as a deploy does, and start it again on what it kept. Nodes started with `node()` live on. */
  async restart(): Promise<void> {
    const server = this.server!
    const ended = new Promise<void>(resolve => server.once('close', () => resolve()))
    process.kill(-server.pid!, 'SIGTERM')
    await ended
    await this.up()
  }

  /** Start another machine, which joins this server. Returns once the server has heard what the machine has. */
  async node(name: string, machine: Partial<Docker['machine']> = {}): Promise<Node> {
    const dir = join(this.dir, `node-${name}`)
    mkdirSync(join(dir, 'data'), { recursive: true })
    const { state, bin } = standins(join(dir, 'standins'), this.standins.dir)
    state.docker(docker => void Object.assign(docker.machine, machine))
    const agent = spawn(process.execPath, [join(SERVER, 'src/agent.ts')], {
      cwd: SERVER,
      env: {
        ...this.env,
        PATH: `${bin}${delimiter}${process.env.PATH}`,
        [STANDINS]: state.dir,
        ACTOR_DATA: join(dir, 'data'),
        ACTOR_SERVER: this.agentUrl,
        ACTOR_JOIN_TOKEN_FILE: join(this.data, 'join-token'),
        ACTOR_NODE_NAME: name,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    })
    this.nodes.push(agent)
    agent.stdout!.on('data', chunk => (this.printed += chunk))
    agent.stderr!.on('data', chunk => (this.printed += chunk))
    await this.eventually(async () => {
      const { body } = await this.api<{ nodes: { name: string; there: boolean; status: unknown }[] }>('/api/nodes')
      return body.nodes.some(node => node.name === name && node.there && node.status)
    }, `the node ${name} to join`)
    return new Node(name, join(dir, 'data'), state, agent)
  }

  /** Ask the API, as the page does. A body is sent as JSON, or as it is when it is a form. */
  async api<T = any>(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<Answer<T>> {
    const form = init.body instanceof FormData
    const response = await fetch(`${this.url}${path}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: { ...(init.body === undefined || form ? {} : { 'content-type': 'application/json' }), ...this.signedIn, ...init.headers },
      body: init.body === undefined ? undefined : form ? (init.body as FormData) : JSON.stringify(init.body),
    })
    const text = await response.text()
    let body: unknown = text
    try {
      body = JSON.parse(text)
    } catch {
      // Not JSON: the page itself, or a file.
    }
    return { status: response.status, body: body as T, headers: response.headers }
  }

  /** Ask for a task, as the composer does. */
  async request(repo: string, prompt: string, more: { hold?: string; model?: string; effort?: string; gates?: string; goal?: string } = {}): Promise<Task> {
    const answer = await this.api<Task>('/api/tasks', { body: { repo, prompt, ...more } })
    if (answer.status !== 201) throw new Error(`The request was refused (${answer.status}): ${JSON.stringify(answer.body)}`)
    return answer.body
  }

  async task(id: string): Promise<Task> {
    return (await this.api<Task>(`/api/tasks/${id}`)).body
  }

  /** Do something to a task, as the buttons of its page do: `approve`, `message`, `retry`, `stop`, `discard`. */
  // `any`: each action answers with its own shape, and a test reads the one it asked for.
  act(task: Pick<Task, 'id'>, action: string, body?: object): Promise<Answer<any>> {
    return this.api(`/api/tasks/${task.id}/${action}`, { method: 'POST', body })
  }

  /** Wait until something holds; the error of a wait that runs out says what was waited for and what the server printed. */
  async eventually<T>(look: () => Promise<T | false | undefined> | T | false | undefined, what: string, timeout = PATIENCE): Promise<T> {
    const until = Date.now() + timeout
    for (;;) {
      const found = await look()
      if (found) return found
      if (Date.now() > until) throw new Error(`Waited ${timeout / 1000} seconds for ${what}.\n${this.output()}`)
      await sleep(20)
    }
  }

  /** Wait for a task to reach a status, or to be as `reached` says. A task that fails on its way to another status ends the wait at once. */
  async until(id: string, reached: Status | ((task: Task) => boolean), timeout = PATIENCE): Promise<Task> {
    const done = typeof reached === 'function' ? reached : (task: Task) => task.status === reached
    let last: Task | undefined
    try {
      return await this.eventually(
        async () => {
          last = await this.task(id)
          if (done(last)) return last
          if (last.status === 'failed' && typeof reached === 'string') throw new Error(`The task failed on its way to ${reached}: ${last.error}`)
          return undefined
        },
        `the task ${id} to be ${typeof reached === 'function' ? 'as expected' : reached}`,
        timeout,
      )
    } catch (error) {
      throw new Error(`${(error as Error).message}\nThe task: ${JSON.stringify(last)}\nIts record:\n  ${this.notes(id).join('\n  ')}`)
    }
  }

  /** Read from the server's database, which the test only ever reads. */
  private rows<T>(sql: string, ...values: string[]): T[] {
    const db = new DatabaseSync(join(this.data, 'actor.db'), { readOnly: true })
    try {
      return db.prepare(sql).all(...values) as unknown as T[]
    } finally {
      db.close()
    }
  }

  /** A task's record as the database has it, oldest first. */
  record(id: string): TaskEvent[] {
    return this.rows<Omit<TaskEvent, 'data'> & { data: string }>('SELECT * FROM events WHERE task_id = ? ORDER BY seq', id).map(row => ({
      ...row,
      data: JSON.parse(row.data),
    }))
  }

  /** actor's own notes in a task's record, in English, each as `level stage: text`. */
  notes(id: string): string[] {
    return this.record(id).flatMap(event => {
      const data = event.data as { type?: string; level?: string; text?: Localized }
      if (data.type !== 'actor') return []
      const text = typeof data.text === 'string' ? data.text : (data.text?.en ?? '')
      return [`${data.level} ${event.stage ?? '-'}: ${text}`]
    })
  }

  /** A repository as GitHub has it. */
  remote(repository: string): Remote {
    return new Remote(this.standins, repository)
  }

  /** The pull requests that were opened, oldest first. */
  pulls(): Pull[] {
    return this.standins.read('pulls', [] as Pull[])
  }
}

/** The model a test's factory runs on unless a task or a stage names another: a name of the tests' own, so that no test depends on the one actor ships with. */
export const MODEL = 'the-usual-model'

/**
 * The shipped stages most tests run: the work itself, without the triage before it and the code review after it.
 * The whole shipped line is run in `line.test.ts`.
 */
export const WORK = ['plan', 'implement', 'verify']

/** Every shipped stage, in the shipped order. */
export const WHOLE = (parse(readFileSync(join(SERVER, '..', 'factory.yaml'), 'utf8')) as { stages: { id: string }[] }).stages.map(stage => stage.id)

/**
 * The shipped definition (its stages, with their instructions and report forms) for other repositories than its
 * own: each by the name the definition gives it, as `owner/repo` or with more of what a repository can have. Of
 * its stages, those of `line`, in the shipped order; the first of them without the `skip` only a stage before it
 * could judge.
 */
export function shippedFor(repositories: Record<string, string | Record<string, unknown>>, line: string[] = WORK): string {
  const shipped = parse(readFileSync(join(SERVER, '..', 'factory.yaml'), 'utf8')) as Record<string, unknown>
  const written = Object.entries(repositories).map(([name, repo]) => [name, typeof repo === 'string' ? { github: repo, base: 'main' } : repo])
  const stages = (shipped.stages as { id: string; skip?: string }[]).filter(stage => line.includes(stage.id))
  if (stages[0]) delete stages[0].skip
  return stringify({ ...shipped, repositories: Object.fromEntries(written), agent: { model: MODEL }, stages }, { lineWidth: 0 })
}
