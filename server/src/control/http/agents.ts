import { Hono } from 'hono'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { logged } from './logged.ts'
import { attachmentFile } from '../attachments.ts'
import { getTask } from '../db.ts'
import { hasAsked, isJoinToken, joinNode, joinScript, nodeOfKey, poll, push } from '../nodes.ts'
import { offer, wantsTunnel } from '../preview.ts'
import { log } from '../../core/logger.ts'
import { DATA, PORT } from '../../core/paths.ts'
import type { Command, Report, Upstream } from '../../core/protocol.ts'

/** The agents' side: joining, asking for work, reporting. Everything here is authorised by a token in the request. */
export const agents = new Hono()

/** Where agents reach this server. A different listener from the page's, so each can be opened to its own network. */
export const AGENT_HOST = process.env.ACTOR_AGENT_HOST ?? '127.0.0.1'

export const AGENT_PORT = Number(process.env.ACTOR_AGENT_PORT ?? PORT + 1)

/** The same, as a machine that joins has to write it. */
export const AGENT_URL = (process.env.ACTOR_AGENT_URL ?? `http://${AGENT_HOST}:${AGENT_PORT}`).replace(/\/+$/, '')

/** The image a joining machine runs the agent from, and its saved copy that this server hands out. */
const AGENT_IMAGE = process.env.ACTOR_AGENT_IMAGE ?? 'actor'

export const AGENT_IMAGE_FILE = join(DATA, 'agent-image.tar.gz')

agents.onError((error, c) => c.json({ error: error.message }, 500))
agents.use('*', logged('agents'))

/** The networks agents may come from, as IPv4 ranges (`192.168.1.0/24`); empty for any. */
const AGENT_ALLOW = (process.env.ACTOR_AGENT_ALLOW ?? '')
  .split(',')
  .map(range => range.trim())
  .filter(Boolean)

const number = (address: string) => address.split('.').reduce((sum, part) => sum * 256 + Number(part), 0)

function inRange(address: string, range: string): boolean {
  const [base, bits = '32'] = range.split('/')
  const size = 2 ** (32 - Number(bits))
  return Math.floor(number(address) / size) === Math.floor(number(base) / size)
}

/** Whether the agents' listener answers an address at all. */
const fromHere = (address: string | undefined) => !AGENT_ALLOW.length || AGENT_ALLOW.some(range => inRange((address ?? '').replace(/^::ffff:/, ''), range))

agents.use('*', async (c, next) => {
  if (!fromHere((c.env as { incoming?: { socket?: { remoteAddress?: string } } }).incoming?.socket?.remoteAddress))
    return c.json({ error: 'Not from here.' }, 403)
  await next()
})

/**
 * A node opens a connection for a preview (`/agent/tunnel/<channel>`, asked as an upgrade): from then on it is
 * a plain pipe, which the preview's listener sends one of the browser's connections down. Taken from the node
 * the preview runs on and from no other; a node that asks about a preview that is over hears so (410) and stops
 * asking.
 */
export function tunnel(request: IncomingMessage, socket: Duplex): void {
  const refuse = (status: string) => void socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.on('error', () => socket.destroy())
  const channel = request.url?.match(/^\/agent\/tunnel\/([0-9a-f]{32})$/)?.[1]
  if (!channel || request.headers.upgrade !== 'actor-tunnel') return refuse('404 Not Found')
  if (!fromHere(request.socket.remoteAddress)) return refuse('403 Forbidden')
  const node = nodeOfKey(request.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '')
  if (!node) {
    log.warn('preview.tunnel.refused', { from: request.socket.remoteAddress })
    return refuse('401 Unauthorized')
  }
  if (!wantsTunnel(channel)) return refuse('410 Gone')
  socket.write('HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: actor-tunnel\r\n\r\n')
  if (!offer(channel, node.name, socket)) socket.destroy()
}

const bearer = (c: import('hono').Context) => c.req.header('authorization')?.replace(/^Bearer\s+/i, '') ?? ''

agents.get('/join.sh', c => c.text(joinScript(AGENT_URL, AGENT_IMAGE)))

agents.get('/agent/image', c => {
  if (!isJoinToken(bearer(c))) return c.json({ error: 'The join token is wrong.' }, 401)
  if (!existsSync(AGENT_IMAGE_FILE)) return c.json({ error: 'This server has no image to hand out.' }, 404)
  return c.body(Readable.toWeb(createReadStream(AGENT_IMAGE_FILE)) as ReadableStream, 200, {
    'content-type': 'application/gzip',
    'content-length': String(statSync(AGENT_IMAGE_FILE).size),
  })
})

/** Where a task's picture is kept; undefined for anything that is not the name of one. */
export const shotFile = (task: string, name: string) =>
  /^t[a-z0-9]+$/.test(task) && /^[a-z0-9_-]+-\d+\.(png|jpe?g|webp)$/.test(name) ? join(DATA, 'shots', task, name) : undefined

/** A node fetches a file of a task it works on. */
agents.get('/agent/attachments/:task', c => {
  if (!nodeOfKey(bearer(c))) return c.json({ error: 'This node is not known.' }, 401)
  const task = getTask(c.req.param('task'))
  const file = task && attachmentFile(task, c.req.query('path') ?? '')
  if (!file) return c.json({ error: 'No such attachment.' }, 404)
  return c.body(Readable.toWeb(createReadStream(file)) as ReadableStream, 200, {
    'content-type': 'application/octet-stream',
    'content-length': String(statSync(file).size),
  })
})

/** A picture a stage took, kept with its task: the page shows it in the stage's report. */
agents.put('/agent/shots/:task/:name', async c => {
  if (!nodeOfKey(bearer(c))) return c.json({ error: 'This node is not known.' }, 401)
  const file = shotFile(c.req.param('task'), c.req.param('name'))
  if (!file || !getTask(c.req.param('task'))) return c.json({ error: 'Not a picture of a task.' }, 400)
  const bytes = Buffer.from(await c.req.arrayBuffer())
  if (bytes.length === 0 || bytes.length > 5 * 2 ** 20) return c.json({ error: 'A picture may be 5 MB.' }, 413)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, bytes)
  return c.json({ ok: true })
})

/**
 * The environments nodes saved, for the nodes that lack them: one per repository as it was created, and one
 * more with what the repository's recipe has installed in it, whose name has a second part.
 */
const SNAPSHOTS = join(DATA, 'snapshots')

/** A saved environment's image name as a file here; undefined for anything that is not such a name. */
const snapshotFile = (image: string) =>
  /^actor-env-[a-z0-9-]+:[a-f0-9]{12}(-[a-f0-9]{12})?$/.test(image) ? join(SNAPSHOTS, `${image.replace(':', '@')}.tar`) : undefined

agents.get('/agent/snapshots/:image', c => {
  if (!nodeOfKey(bearer(c))) return c.json({ error: 'This node is not known.' }, 401)
  const file = snapshotFile(c.req.param('image'))
  if (!file || !existsSync(file)) return c.json({ error: 'No such environment.' }, 404)
  const size = { 'content-type': 'application/x-tar', 'content-length': String(statSync(file).size) }
  return c.req.method === 'HEAD' ? c.body(null, 200, size) : c.body(Readable.toWeb(createReadStream(file)) as ReadableStream, 200, size)
})

agents.put('/agent/snapshots/:image', async c => {
  if (!nodeOfKey(bearer(c))) return c.json({ error: 'This node is not known.' }, 401)
  const file = snapshotFile(c.req.param('image'))
  if (!file || !c.req.raw.body) return c.json({ error: 'Not an environment.' }, 400)
  mkdirSync(SNAPSHOTS, { recursive: true })
  // Written beside its place and moved there whole: a transfer cut short leaves nothing a node would load.
  // Two nodes may send the same environment at once: each writes a draft of its own.
  const draft = `${file}.${randomUUID()}.part`
  try {
    await pipeline(Readable.fromWeb(c.req.raw.body as import('node:stream/web').ReadableStream), createWriteStream(draft))
    renameSync(draft, file)
  } catch (error) {
    rmSync(draft, { force: true })
    throw error
  }
  // As on the nodes: the older ones were made from definitions, or with installs, that are gone. The one as created
  // stays beside the one with the installs, and the other way round.
  const [repository, tag] = c.req.param('image').split(':')
  const created = `${repository}@${tag.split('-')[0]}`
  const kept = (other: string) => other === `${created}.tar` || (tag.length === 12 && other.startsWith(`${created}-`))
  for (const other of readdirSync(SNAPSHOTS))
    if (other.startsWith(`${repository}@`) && !other.endsWith('.part') && join(SNAPSHOTS, other) !== file && !kept(other))
      rmSync(join(SNAPSHOTS, other), { force: true })
  return c.json({ ok: true })
})

agents.post('/agent/join', async c => {
  if (!isJoinToken(bearer(c))) return c.json({ error: 'The join token is wrong.' }, 401)
  return c.json(joinNode((await c.req.json()) as { name: string; cpus?: number; memory?: number }))
})

agents.post('/agent/poll', async c => {
  const node = nodeOfKey(bearer(c))
  if (!node) return c.json({ error: 'This node is not known.' }, 401)
  const { jobs = [] } = (await c.req.json()) as { jobs?: Report[] }
  const aborted = new Promise<void>(resolve => c.req.raw.signal.addEventListener('abort', () => resolve()))
  const commands: Command[] = await poll(node, jobs, aborted)
  return c.json({ commands })
})

agents.post('/agent/push', async c => {
  const node = nodeOfKey(bearer(c))
  if (!node) return c.json({ error: 'This node is not known.' }, 401)
  // A server that has just started hears of a node's jobs when the node next asks for work. What the node says of
  // them before that is not taken, so the node says it again, once the server knows which tasks it is about.
  if (!hasAsked(node.name)) return c.json({ error: 'Ask for work first.' }, 409)
  const { messages = [] } = (await c.req.json()) as { messages?: { id: string; seq: number; message: Upstream }[] }
  push(node, messages)
  return c.json({ ok: true })
})
