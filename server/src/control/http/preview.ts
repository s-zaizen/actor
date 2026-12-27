import { Agent, createServer, request as ask } from 'node:http'
import type { ClientRequest, IncomingHttpHeaders, IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { admitted } from './access.ts'
import { PREVIEW_HOST, PREVIEW_PORT, connect, previewListening, shown } from '../preview.ts'
import { log } from '../../core/logger.ts'
import { PORT } from '../../core/paths.ts'

/**
 * The preview's listener: what a browser opens to use the application of a task under review. Each request goes
 * on to the application, in the task's environment on its node, down a connection that node opened
 * (`../preview.ts`). The application is asked as it would be on its own machine, for `localhost` at its own port,
 * which is what a development server expects; and the cookie that lets the operator into actor's page, which the
 * browser sends here too, is taken off before anything the task made sees it.
 */

/** Headers that belong to one connection, and are not passed on. */
const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
])

/** What a proxy in front of actor added about the browser: the application is to believe it is asked directly. */
const FORWARDED = /^(?:forwarded|x-forwarded-.*|x-real-ip)$/

/** A cookie of the name of actor's own, as a browser reads the name: without the spaces around it. */
const OWN_COOKIE = /^\s*actor_access\s*=/

/**
 * A request's headers as the application gets them. An address that names this listener (`Origin`, `Referer`)
 * names the application's own instead; one that names another site stays, so that the application's own checks
 * of where a request comes from still see it.
 */
function toApplication(headers: IncomingHttpHeaders, port: number): OutgoingHttpHeaders {
  const own = `localhost:${port}`
  const named = new Set((headers.connection ?? '').split(',').map(name => name.trim().toLowerCase()))
  const here = headers.host
  const moved = (address: string) => {
    if (!URL.canParse(address) || new URL(address).host !== here) return address
    const url = new URL(address)
    return `http://${own}${address.slice(url.origin.length)}`
  }
  const out: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || HOP.has(name) || named.has(name) || FORWARDED.test(name)) continue
    if (name === 'host') out.host = own
    else if (name === 'origin' || name === 'referer') out[name] = moved(String(value))
    else if (name === 'cookie') {
      const kept = String(value)
        .split(';')
        .filter(cookie => !OWN_COOKIE.test(cookie))
        .join(';')
        .trim()
      if (kept) out.cookie = kept
    } else out[name] = value
  }
  return out
}

/** The names the application may call itself in an address it sends the browser to. */
const ITSELF = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])$/

/** An answer's headers as the browser gets them. */
function toBrowser(headers: IncomingHttpHeaders, port: number): OutgoingHttpHeaders {
  const out: OutgoingHttpHeaders = {}
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || HOP.has(name)) continue
    if (name === 'location') {
      // Sent to its own address, the browser would look on the operator's machine: the path alone leads back here.
      const to = String(value)
      const url = URL.canParse(to) ? new URL(to) : undefined
      out.location = url && ITSELF.test(url.hostname) && Number(url.port || 80) === port ? `${url.pathname}${url.search}${url.hash}` : to
    } else if (name === 'set-cookie') {
      // A cookie for `localhost` would be refused under the address the browser knows; and actor's own is not the application's to set.
      const kept = [value]
        .flat()
        .filter(cookie => !OWN_COOKIE.test(cookie))
        .map(cookie => cookie.replace(/;\s*domain=[^;]*/i, ''))
      if (kept.length) out['set-cookie'] = kept
    } else out[name] = value
  }
  return out
}

/** The node's connections as an HTTP client's: each new one is asked of the preview. */
class Tunnels extends Agent {
  createConnection(_options: unknown, callback?: (error: Error | null, socket: Duplex) => void): undefined {
    connect().then(
      socket => callback?.(null, socket),
      error => callback?.(error as Error, undefined as unknown as Duplex),
    )
    return undefined
  }
}

/**
 * Requests that carry nothing go down connections that are kept for the next one, which a page of many files
 * needs; one kept unused is closed before the application would close it (after five seconds, by Node's default),
 * and a request that still meets a closed one is asked again. A request that carries something is not asked twice,
 * so it gets a connection of its own.
 */
const kept = new Tunnels({ keepAlive: true, maxSockets: 32, maxFreeSockets: 8, timeout: 4000 })

const once = new Tunnels({ keepAlive: false })

const says = (request: IncomingMessage, ja: string, en: string) => (/^ja\b/i.test(request.headers['accept-language'] ?? '') ? ja : en)

/** A page of this listener's own, when there is no application to answer. */
function page(request: IncomingMessage, response: ServerResponse, status: number, text: string): void {
  if (response.headersSent) return void response.destroy()
  const escaped = text.replace(/[&<>]/g, character => `&#${character.charCodeAt(0)};`)
  response.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  response.end(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>actor</title><body style="font:16px/1.6 system-ui,sans-serif;max-width:34rem;margin:18vh auto;padding:0 1.5rem"><p>${escaped}</p>`,
  )
  request.resume()
}

/**
 * Send one request on to the application and its answer back. What the application answers is the task's own
 * making: an answer no browser can be given (a status under 100, a header that cannot be written) is said as a
 * failure of the application's, and ends nothing of this server's.
 */
function forward(request: IncomingMessage, response: ServerResponse, port: number, again = false): void {
  const carries = request.method !== 'GET' && request.method !== 'HEAD'
  const headers = toApplication(request.headers, port)
  // What a request without a body says of one is not passed on: the application would wait for it, and take the start of the next request for it.
  if (!carries) delete headers['content-length']
  const unreached = (error: unknown) => {
    log.debug('preview.request.failed', { path: request.url, error })
    page(
      request,
      response,
      502,
      says(request, 'プレビューのアプリにつながりませんでした。もう一度開いてみてください。', 'The previewed application could not be reached. Try again.'),
    )
  }
  let out: ClientRequest
  try {
    out = ask({ agent: carries ? once : kept, method: request.method, path: request.url, headers, setHost: false }, answer => {
      answer.on('error', () => response.destroy())
      try {
        // Without the answer's own reason phrase, which may hold what no header can: the status's usual one is written.
        response.writeHead(answer.statusCode ?? 502, toBrowser(answer.headers, port))
      } catch (error) {
        answer.destroy()
        return unreached(error)
      }
      answer.pipe(response)
    })
  } catch (error) {
    // A path or a header that no request can be made with.
    return unreached(error)
  }
  out.on('error', error => {
    // Said already, above.
    if (response.writableEnded) return
    // The application closed a kept connection just as this request went down it: nothing of the request was heard.
    if (!carries && !again && out.reusedSocket && !response.headersSent && !response.destroyed) return forward(request, response, port, true)
    unreached(error)
  })
  response.on('close', () => out.destroy())
  if (carries) request.pipe(out)
  else {
    request.resume()
    out.end()
  }
}

function handle(request: IncomingMessage, response: ServerResponse): void {
  if (!admitted(request.headers))
    return page(
      request,
      response,
      401,
      says(request, 'actor のページでアクセストークンを入れてから、もう一度開いてください。', "Enter the access token on actor's page, then open this again."),
    )
  const application = shown()
  if (!application)
    return page(
      request,
      response,
      503,
      says(
        request,
        'いま動いているプレビューはありません。タスクのページで「プレビュー」を押すと起動します。',
        "No preview is up. Start one with Preview on the task's page.",
      ),
    )
  forward(request, response, application.port)
}

/** A WebSocket, or whatever else a request asks to become: the two connections are joined, and actor reads no more of it. */
function upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void {
  const refuse = (status: string) => void socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  socket.on('error', () => socket.destroy())
  if (!admitted(request.headers)) return refuse('401 Unauthorized')
  const application = shown()
  if (!application) return refuse('503 Service Unavailable')
  connect().then(
    there => {
      const headers = { ...toApplication(request.headers, application.port), connection: 'Upgrade', upgrade: request.headers.upgrade }
      const lines = Object.entries(headers).flatMap(([name, value]) => [value].flat().map(one => `${name}: ${one}`))
      there.write(`${request.method} ${request.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`)
      if (head.length) there.write(head)
      there.pipe(socket)
      socket.pipe(there)
      there.on('close', () => socket.destroy())
      socket.on('close', () => there.destroy())
    },
    () => refuse('502 Bad Gateway'),
  )
}

/** Start the listener, where previews are on. A port that is taken costs the previews, and nothing else of the server. */
export function startPreviewListener(): void {
  if (!(PREVIEW_PORT > 0) || PREVIEW_PORT === PORT) return
  const server = createServer(handle)
  server.on('upgrade', upgrade)
  server.on('error', error => {
    previewListening(false)
    log.error('server.preview.unavailable', { address: PREVIEW_HOST, port: PREVIEW_PORT, error })
  })
  server.listen(PREVIEW_PORT, PREVIEW_HOST, () => {
    previewListening(true)
    log.info('server.preview.listening', { address: PREVIEW_HOST, port: PREVIEW_PORT })
  })
}
