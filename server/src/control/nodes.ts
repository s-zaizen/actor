import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Problem, inLanguage } from '../core/i18n.ts'
import { log } from '../core/logger.ts'
import { DATA, save } from '../core/paths.ts'
import { PROTOCOL } from '../core/protocol.ts'
import type { Command, Downstream, Job, Report, Upstream } from '../core/protocol.ts'

/**
 * The machines tasks run on. Each runs an agent (`agent.ts`) that joined this
 * server with the join token and keeps asking it for work; the server never
 * connects to a node. This file is the server's end of that: who has joined,
 * who is there right now, and the jobs handed to each.
 */
export interface NodeDef {
  name: string
  /** A hash of the key the node got when it joined; the key itself is only on the node. */
  key: string
  joinedAt: string
  /** What tasks may use there in all: CPUs, and memory in GiB. Left out, all CPUs and 80% of the memory. */
  cpus?: number
  memory?: number
}

const FILE = join(DATA, 'nodes.json')

const TOKEN = join(DATA, 'join-token')

export function readNodes(): NodeDef[] {
  if (!existsSync(FILE)) return []
  return JSON.parse(readFileSync(FILE, 'utf8')) as NodeDef[]
}

function saveNodes(nodes: NodeDef[]): void {
  save(FILE, JSON.stringify(nodes, null, 2), 0o600)
}

const secret = () => randomBytes(24).toString('base64url')

const hash = (text: string) => createHash('sha256').update(text).digest('hex')

/** Whether two secrets are the same, in a time that does not tell how much of one was right. A text of other characters than were sent is not the same, and no error. */
export function sameSecret(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}

/** What a machine shows to join. Whoever has it can add a node, so it is kept readable by the operator only. */
export function joinToken(renew = false): string {
  // A file that holds nothing is no token: kept, it would let in a machine that shows none.
  const kept = !renew && existsSync(TOKEN) ? readFileSync(TOKEN, 'utf8').trim() : ''
  if (kept) return kept
  const token = secret()
  save(TOKEN, token, 0o600)
  return token
}

export const isJoinToken = (token: string) => sameSecret(token, joinToken())

/**
 * Take a machine in as a node and give it the key it speaks with from then on.
 * A name that is taken is taken over: a machine that was set up again joins
 * under its old name.
 */
export function joinNode(input: { name: string; cpus?: number; memory?: number }): { name: string; key: string } {
  const name =
    input.name
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'node'
  const key = secret()
  const nodes = readNodes()
  const known = nodes.find(node => node.name === name)
  const amount = (value: number | undefined) => (value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined)
  const node: NodeDef = {
    name,
    key: hash(key),
    joinedAt: new Date().toISOString(),
    // What the operator set on the page stays; what the machine suggests counts the first time.
    cpus: known?.cpus ?? amount(input.cpus),
    memory: known?.memory ?? amount(input.memory),
  }
  saveNodes([...nodes.filter(other => other.name !== name), node])
  log.info('node.joined', { node: name, again: Boolean(known) })
  changed()
  return { name, key }
}

/** The node a key belongs to. */
export function nodeOfKey(key: string): NodeDef | undefined {
  const hashed = hash(key)
  return readNodes().find(node => sameSecret(node.key, hashed))
}

/** Change what tasks may use on a node; an amount left out goes back to the default. */
export function limitNode(name: string, limits: { cpus?: number; memory?: number }): void {
  const nodes = readNodes()
  const node = nodes.find(candidate => candidate.name === name)
  if (!node) throw new Problem({ ja: 'そのノードは参加していません。', en: 'That node has not joined.' })
  for (const amount of [limits.cpus, limits.memory]) {
    if (amount !== undefined && !(Number.isFinite(amount) && amount > 0))
      throw new Problem({ ja: 'CPU とメモリは正の数で入れてください。', en: 'Enter CPU and memory as positive numbers.' })
  }
  saveNodes(nodes.map(other => (other.name === name ? { name, key: other.key, joinedAt: other.joinedAt, ...limits } : other)))
  changed()
}

/** Forget a node. Its agent is refused from then on. */
export function removeNode(name: string): void {
  saveNodes(readNodes().filter(node => node.name !== name))
  live.delete(name)
  changed()
}

/** Called when the nodes, or what they may use, change. */
let changed: () => void = () => {}

/** Called when an agent reports a task's job that this server does not know: it was started before a restart. */
let adopt: (node: string, job: Report, handle: Handle) => void = () => {}

export function watch(hooks: { changed: () => void; adopt: typeof adopt }): void {
  changed = hooks.changed
  adopt = hooks.adopt
}

export interface Handle {
  /** The job's answer. Rejects when the job fails, or its node loses it. */
  done: Promise<unknown>
  tell(message: Downstream): void
}

interface Running {
  node: string
  on: (message: Upstream) => void
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  /** The last message taken, so one sent twice is taken once. */
  seq: number
  startedAt: number
  /** What the job is, for the log: its kind and its task, as far as this server knows them. */
  op?: string
  task?: string
}

/** A job as the log names it. One for a task is worth a line; a node's own errands (its status, its caches) come by the minute. */
const named = (id: string, job: Running) => ({ job: id, node: job.node, op: job.op, task: job.task })

interface Live {
  seenAt: number
  /** The jobs the agent said it has. */
  reported: Set<string>
  commands: Command[]
  /** Wakes the agent's waiting question when there is something to tell it. */
  wake?: () => void
}

const live = new Map<string, Live>()

const jobs = new Map<string, Running>()

/** The previews an agent reported that this server does not know, and told it to end. */
const orphaned = new Set<string>()

/** How long a node may be silent before it counts as away. An agent asks again at least every 25 seconds. */
const AWAY = 60_000

/** When the node's agent last asked for work; undefined when it has not since this server started. */
export const seenAt = (name: string) => live.get(name)?.seenAt

export const isThere = (name: string) => Date.now() - (seenAt(name) ?? 0) < AWAY

/** Whether the node's agent has asked this server for work since the server started: from then on the server knows the jobs the agent has. */
export const hasAsked = (name: string) => live.has(name)

function command(node: string, entry: Command): void {
  const state = live.get(node)
  if (!state) return
  state.commands.push(entry)
  state.wake?.()
}

type Body = Job extends infer One ? (One extends { protocol: number } ? Omit<One, 'protocol'> : never) : never

/** Hand a job to a node's agent. Every message but the last goes to `on`. */
export function launch(node: Pick<NodeDef, 'name'>, job: Body, on: (message: Upstream) => void = () => {}): Handle {
  if (!isThere(node.name))
    return {
      done: Promise.reject(new Problem({ ja: `ノード ${node.name} が応答していません。`, en: `The node ${node.name} is not responding.` })),
      tell: () => {},
    }
  const id = `${job.op}-${'task' in job ? `${job.task.id}-` : ''}${randomBytes(4).toString('hex')}`
  const task = 'task' in job ? job.task.id : undefined
  const done = new Promise<unknown>((resolve, reject) => {
    jobs.set(id, { node: node.name, on, resolve, reject, seq: -1, startedAt: Date.now(), op: job.op, task })
  })
  log[task ? 'info' : 'debug']('job.handed', { job: id, node: node.name, op: job.op, task })
  command(node.name, { type: 'start', id, job: { protocol: PROTOCOL, ...job } as Job })
  return { done, tell: message => command(node.name, { type: 'tell', id, message }) }
}

/**
 * An agent asks what to do and says which jobs it has. The answer waits up to
 * 25 seconds for something to say.
 */
export async function poll(node: NodeDef, reported: Report[], aborted: Promise<void>): Promise<Command[]> {
  let state = live.get(node.name)
  if (!state) live.set(node.name, (state = { seenAt: 0, reported: new Set(), commands: [] }))
  const back = !isThere(node.name)
  state.seenAt = Date.now()
  state.reported = new Set(reported.map(job => job.id))
  for (const job of reported) {
    if (jobs.has(job.id)) continue
    // A preview from before this server started, or one it gave up waiting for, is nobody's now: its node ends it.
    // Said once: the agent asks again at once after an answer, and the job takes a moment to end.
    if (job.id.startsWith('preview-') && !orphaned.has(job.id)) {
      orphaned.add(job.id)
      state.commands.push({ type: 'tell', id: job.id, message: { type: 'stop' } })
    }
    if (!job.task) continue
    // The work went on while this server was away; take up listening to it.
    const taken = new Promise<unknown>((resolve, reject) => {
      jobs.set(job.id, { node: node.name, on: () => {}, resolve, reject, seq: -1, startedAt: Date.now(), task: job.task })
    })
    log.info('job.taken-up', { job: job.id, node: node.name, task: job.task })
    // Nobody may take it up, when its task has ended here meanwhile; how it ends is then nobody's to hear, and no error of this server's.
    taken.catch(() => {})
    adopt(node.name, job, { done: taken, tell: message => command(node.name, { type: 'tell', id: job.id, message }) })
  }
  for (const [id, job] of jobs) {
    // Started a while ago, and the agent does not have it: the agent was restarted under it. A job whose start still
    // waits here was never handed over: the agent gets it with this answer.
    const handedOver = !state.commands.some(entry => entry.type === 'start' && entry.id === id)
    if (job.node === node.name && !state.reported.has(id) && handedOver && Date.now() - job.startedAt > 30_000) {
      jobs.delete(id)
      log.warn('job.lost', named(id, job))
      job.reject(
        new Problem({
          ja: `ノード ${node.name} のエージェントが再起動し、実行が失われました。`,
          en: `The agent of the node ${node.name} restarted, and the run was lost.`,
        }),
      )
    }
  }
  if (back) changed()
  if (state.commands.length === 0) {
    const current = state
    await Promise.race([new Promise<void>(resolve => (current.wake = resolve)), new Promise(resolve => setTimeout(resolve, 25_000)), aborted])
    current.wake = undefined
    current.seenAt = Date.now()
  }
  return state.commands.splice(0)
}

/** Messages from an agent's jobs, in the order they were said. */
export function push(node: NodeDef, messages: { id: string; seq: number; message: Upstream }[]): void {
  const state = live.get(node.name)
  if (state) state.seenAt = Date.now()
  for (const { id, seq, message } of messages) {
    const job = jobs.get(id)
    if (!job || job.node !== node.name || seq <= job.seq) continue
    job.seq = seq
    if (message.type === 'done' || message.type === 'failed') {
      jobs.delete(id)
      const ms = Date.now() - job.startedAt
      if (message.type === 'done') log[job.task ? 'info' : 'debug']('job.done', { ...named(id, job), ms })
      else log.warn('job.failed', { ...named(id, job), ms, message: inLanguage(message.message, 'en') })
      if (message.type === 'done') job.resolve(message.value)
      // The worker's words keep their translations across the node boundary.
      else job.reject(new Problem(message.message))
    } else if (message.type !== 'hello') job.on(message)
  }
}

/** Let a taken-up job's messages reach whoever keeps them. */
export function listen(id: string, on: (message: Upstream) => void): void {
  const job = jobs.get(id)
  if (job) job.on = on
}

/** What a machine runs to join: it fetches the image from this server and starts the agent. */
export function joinScript(server: string, image: string): string {
  return `#!/bin/sh

# Joins this machine to actor at ${server} as a node. It needs Docker and nothing else.

set -eu

SERVER="${server}"

TOKEN="\${ACTOR_JOIN_TOKEN:?set ACTOR_JOIN_TOKEN to the join token from the settings page of actor}"

NAME="\${ACTOR_NODE_NAME:-$(hostname)}"

DATA="\${ACTOR_DATA:-$HOME/actor}"

command -v docker >/dev/null || { echo "Docker is needed on this machine." >&2; exit 1; }

mkdir -p "$DATA"

echo "Fetching the agent's image from $SERVER ..."

curl -fsS -H "Authorization: Bearer $TOKEN" "$SERVER/agent/image" | gunzip | docker load

SOCKET="\${DOCKER_SOCKET:-/var/run/docker.sock}"

GROUP="$(stat -c %g "$SOCKET" 2>/dev/null || stat -f %g "$SOCKET")"

docker rm -f actor-agent >/dev/null 2>&1 || true

# The image knows only its own users, and the devcontainer CLI asks for the

# name of the one it runs as: this user gets one inside.

PASSWD="$DATA/passwd"

docker run --rm ${image} cat /etc/passwd > "$PASSWD"

grep -q "^[^:]*:[^:]*:$(id -u):" "$PASSWD" || echo "actor:x:$(id -u):$(id -g)::$DATA/home:/bin/sh" >> "$PASSWD"

# As this user, so that the clones belong to them, and with the data folder at

# the same path inside: the Docker daemon resolves bind mounts on the host.

docker run -d --name actor-agent --restart unless-stopped \\
  --log-opt max-size=10m --log-opt max-file=5 \\
  --user "$(id -u):$(id -g)" --group-add "$GROUP" \\
  -v "$PASSWD:/etc/passwd:ro" \\
  -e ACTOR_DATA="$DATA" -e HOME="$DATA/home" \\
  -e ACTOR_SERVER="$SERVER" -e ACTOR_JOIN_TOKEN="$TOKEN" -e ACTOR_NODE_NAME="$NAME" \\
  -e ACTOR_NODE_CPUS="\${ACTOR_NODE_CPUS:-}" -e ACTOR_NODE_MEMORY="\${ACTOR_NODE_MEMORY:-}" \\
  -e ACTOR_CGROUP_PARENT="\${ACTOR_CGROUP_PARENT:-}" -e ACTOR_TASK_RUNTIME="\${ACTOR_TASK_RUNTIME:-}" \\
  -e ACTOR_LOG_LEVEL="\${ACTOR_LOG_LEVEL:-info}" \\
  -v "$DATA:$DATA" -v "$SOCKET:/var/run/docker.sock" \\
  ${image} node src/agent.ts >/dev/null

echo "Started the agent as node $NAME. It shows on actor's settings page in a few seconds."
`
}

/** A job whose node has gone silent cannot end: every 15 seconds, say so of the short ones instead of waiting for ever. */
export function startNodes(): void {
  setInterval(() => {
    for (const [id, job] of jobs) {
      if (id.startsWith('run-') || id.startsWith('publish-') || isThere(job.node)) continue
      jobs.delete(id)
      job.reject(new Problem({ ja: `ノード ${job.node} が応答していません。`, en: `The node ${job.node} is not responding.` }))
    }
  }, 15_000).unref()
}
