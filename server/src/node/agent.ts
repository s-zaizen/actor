import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { inLanguage } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { isLogLine, log, relay } from '../core/logger.ts'
import { DATA } from '../core/paths.ts'
import type { Command, Job, Report, Upstream } from '../core/protocol.ts'

/**
 * A node's agent: the one process that stays running on a machine tasks run
 * on. It joins a server once, then keeps asking it for work, starts a worker
 * per job and carries the worker's messages back. All connections go from
 * here to the server. A job goes on while the server is away; its messages
 * wait here until the server takes them.
 */
export interface AgentOptions {
  /** The address of the server's agent endpoint, e.g. `http://192.168.1.10:12001`. */
  server: string
  /** The join token from the settings page; only needed the first time. */
  token?: string
  name?: string
  /** Suggested limits for tasks on this node, used when the operator has set none. */
  cpus?: number
  memory?: number
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export async function runAgent(options: AgentOptions): Promise<never> {
  const server = options.server.replace(/\/+$/, '')
  const file = join(DATA, 'agent.json')
  const jobs = new Map<string, { child: ChildProcess; report: Report; seq: number }>()
  const outbox: { id: string; seq: number; message: Upstream }[] = []
  let wake: (() => void) | undefined
  /** Since when the server has not answered, to say so once and to say when it is back. */
  let lostAt: number | undefined

  /** The server answered, or did not: the log hears of the change, not of every try. */
  function reached(error?: unknown): void {
    if (error === undefined) {
      if (lostAt !== undefined) log.info('agent.server.back', { server, after_ms: Date.now() - lostAt })
      lostAt = undefined
    } else if (lostAt === undefined) {
      lostAt = Date.now()
      log.warn('agent.server.unreachable', { server, error })
    }
  }

  async function post<T>(path: string, body: unknown, key: string, timeout: number): Promise<T> {
    const response = await fetch(`${server}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    })
    if (!response.ok) throw Object.assign(new Error(`${path}: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`), { status: response.status })
    return (await response.json()) as T
  }

  /** The key this node speaks with: saved from an earlier join, or got now with the join token. */
  async function identity(): Promise<{ name: string; key: string }> {
    if (existsSync(file)) {
      const saved = JSON.parse(readFileSync(file, 'utf8')) as { server: string; name: string; key: string }
      if (saved.server === server) return saved
    }
    if (!options.token) throw new Error('This node has not joined yet: give it the join token from the settings page.')
    for (;;) {
      try {
        const joined = await post<{ name: string; key: string }>(
          '/agent/join',
          { name: options.name || hostname(), cpus: options.cpus, memory: options.memory },
          options.token,
          15_000,
        )
        mkdirSync(DATA, { recursive: true })
        writeFileSync(file, JSON.stringify({ server, ...joined }), { mode: 0o600 })
        chmodSync(file, 0o600)
        return joined
      } catch (error) {
        if ((error as { status?: number }).status === 401) throw new Error('The server refused the join token.')
        reached(error)
        await sleep(5000)
      }
    }
  }

  function say(id: string, message: Upstream): void {
    const job = jobs.get(id)
    if (!job) return
    outbox.push({ id, seq: job.seq++, message })
    wake?.()
  }

  function start(id: string, job: Job): void {
    if (jobs.has(id)) return
    const child = spawn(process.execPath, [join(import.meta.dirname, 'worker.ts')], {
      stdio: ['pipe', 'pipe', 'pipe'],
      // A worker fetches a task's attachments from the server itself.
      env: { ...process.env, ACTOR_SERVER: server, ACTOR_NODE_KEY: key },
    })
    const report: Report = job.op === 'run' ? { id, task: job.task.id, resources: job.resources } : { id }
    jobs.set(id, { child, report, seq: 0 })
    // A job for a task is worth a line; the node's own errands (its status, its caches) come by the minute.
    const about = { job: id, op: job.op, task: 'task' in job ? job.task.id : undefined }
    const began = Date.now()
    log[about.task ? 'info' : 'debug']('job.started', about)
    let stderr = ''
    let ended = false
    // The worker's log goes on as it is; what else it writes there is what it said as it died.
    createInterface({ input: child.stderr }).on('line', line => {
      if (isLogLine(line)) relay(line)
      else stderr = `${stderr}${line}\n`.slice(-2000)
    })
    child.stdin.on('error', () => {})
    createInterface({ input: child.stdout }).on('line', line => {
      let message: Upstream
      try {
        message = JSON.parse(line) as Upstream
      } catch {
        return
      }
      if (!ended && message.type === 'done') log[about.task ? 'info' : 'debug']('job.ended', { ...about, ms: Date.now() - began })
      if (!ended && message.type === 'failed') log.warn('job.failed', { ...about, ms: Date.now() - began, message: inLanguage(message.message, 'en') })
      if (message.type === 'done' || message.type === 'failed') ended = true
      say(id, message)
    })
    const fail = (text: Localized) => {
      if (!ended) {
        log.warn('job.failed', { ...about, ms: Date.now() - began, message: inLanguage(text, 'en') })
        say(id, { type: 'failed', message: text })
      }
      ended = true
    }
    child.on('error', error => fail({ ja: `ワーカーを起動できません: ${error.message}`, en: `The worker cannot be started: ${error.message}` }))
    child.on('close', code =>
      fail({
        ja: `ワーカーが答えずに終わりました（終了コード ${code}）。\n${stderr.trim()}`,
        en: `The worker ended without an answer (exit code ${code}).\n${stderr.trim()}`,
      }),
    )
    child.stdin.write(`${JSON.stringify(job)}\n`)
  }

  const { name, key } = await identity()
  reached()
  log.info('agent.started', { node: name, server })

  // Messages go as soon as there are some; a job leaves the list once its last word has arrived.
  void (async () => {
    for (;;) {
      if (outbox.length === 0) await new Promise<void>(resolve => (wake = resolve))
      wake = undefined
      const batch = outbox.slice(0, 200)
      try {
        await post('/agent/push', { messages: batch }, key, 30_000)
        reached()
        outbox.splice(0, batch.length)
        for (const { id, message } of batch) if (message.type === 'done' || message.type === 'failed') jobs.delete(id)
      } catch (error) {
        if ((error as { status?: number }).status === 401) fatal()
        reached(error)
        await sleep(2000)
      }
    }
  })()

  function fatal(): never {
    log.error('agent.refused', { server, message: 'The server no longer knows this node. Join again with a join token.' })
    process.exit(1)
  }

  for (;;) {
    try {
      const { commands } = await post<{ commands: Command[] }>('/agent/poll', { jobs: [...jobs.values()].map(job => job.report) }, key, 40_000)
      reached()
      for (const entry of commands) {
        if (entry.type === 'start') start(entry.id, entry.job)
        else jobs.get(entry.id)?.child.stdin?.write(`${JSON.stringify(entry.message)}\n`)
      }
    } catch (error) {
      if ((error as { status?: number }).status === 401) fatal()
      reached(error)
      await sleep(3000)
    }
  }
}
