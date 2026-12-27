import { createHash } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import { log } from '../../core/logger.ts'
import { sameSecret } from '../nodes.ts'

/** When set, the page and its API ask for this token first. */
const ACCESS_TOKEN = process.env.ACTOR_ACCESS_TOKEN?.trim() || undefined

const accessCookie = ACCESS_TOKEN && createHash('sha256').update(`actor:${ACCESS_TOKEN}`).digest('hex')

/** The names a browser on this machine reaches it by: `localhost` and what ends in it, and the loopback addresses. */
const OWN_HOST = /^(?:localhost|[\w-]+\.localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i

/**
 * Without an access token, only this machine is answered, and only under its own name. Listening on 127.0.0.1 keeps
 * other machines out, but not another site's page in the operator's browser whose name is made to point here (DNS
 * rebinding): its requests arrive from this machine, and name that site as their host. With a token they would
 * lack the cookie, which the browser keeps for the page's real address.
 */
export const ownHost: MiddlewareHandler = async (c, next) => {
  if (ACCESS_TOKEN || OWN_HOST.test((c.req.header('host') ?? '').replace(/:\d+$/, ''))) return next()
  return c.json(
    {
      error: {
        ja: 'アクセストークンのない actor は、このマシン自身のアドレス（localhost）でだけ応答します。ほかのアドレスから使うには ACTOR_ACCESS_TOKEN を設定してください。',
        en: "Without an access token, actor answers only at this machine's own address (localhost). Set ACTOR_ACCESS_TOKEN to use it at another.",
      },
    },
    403,
  )
}

/**
 * The page is shown in no frame but its own. A page of another origin that framed it could lay something over it
 * and have the operator's clicks land on it; and the application of a previewed task is such an origin on this
 * very address, where the browser sends the page's cookie along.
 */
export const unframed: MiddlewareHandler = async (c, next) => {
  await next()
  c.header('X-Frame-Options', 'SAMEORIGIN')
  c.header('Content-Security-Policy', "frame-ancestors 'self'")
}

/** A page on another site must not be able to start tasks or replace credentials through the operator's browser. */
export const sameOrigin: MiddlewareHandler = async (c, next) => {
  const origin = c.req.header('origin')
  // `Origin: null` (a sandboxed page, a file) and anything else that is no address is another origin too.
  const from = origin && (URL.canParse(origin) ? new URL(origin).host : null)
  if (c.req.method !== 'GET' && origin && from !== c.req.header('host')) {
    return c.json({ error: 'Cross-origin requests are not accepted.' }, 403)
  }
  await next()
}

/**
 * Whether a request to another listener of this server's comes from the operator's browser: with the page's cookie
 * where there is an access token, else under this machine's own name. A browser sends the cookie to every port of
 * the address it got it from.
 */
export function admitted(headers: { host?: string; cookie?: string }): boolean {
  if (!accessCookie) return OWN_HOST.test((headers.host ?? '').replace(/:\d+$/, ''))
  return shown(headers.cookie)
}

/**
 * Whether a request's cookies have the page's among them. Any cookie of its name may be the one: a browser keeps
 * cookies by address and not by port, so the application of a previewed task can set another of that name for a
 * narrower path, which the browser then sends first; reading the first alone would lock the operator out.
 */
function shown(cookies: string | undefined): boolean {
  if (!accessCookie || !cookies) return false
  for (const [, sent] of cookies.matchAll(/(?:^|;\s*)actor_access=([0-9a-f]+)/g)) if (sameSecret(sent, accessCookie)) return true
  return false
}

/** Take the access token and answer with the cookie that stands for it. */
export const login = async (c: Context) => {
  const { token = '' } = (await c.req.json().catch(() => ({}))) as { token?: string }
  if (ACCESS_TOKEN && !sameSecret(token.trim(), ACCESS_TOKEN)) {
    // Who tried is worth knowing; what they tried is not kept.
    const from = (c.env as { incoming?: { socket?: { remoteAddress?: string } } }).incoming?.socket?.remoteAddress
    log.warn('login.refused', { from })
    return c.json({ error: { ja: 'トークンが違います。', en: 'The token is wrong.' } }, 401)
  }
  if (accessCookie) c.header('Set-Cookie', `actor_access=${accessCookie}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`)
  return c.json({ ok: true })
}

/** Whoever reaches the page can run code with the operator's Claude account and Docker daemon: nothing is answered without the cookie. */
export const gate: MiddlewareHandler = async (c, next) => {
  if (!accessCookie || c.req.path === '/api/login') return next()
  if (!shown(c.req.header('cookie'))) return c.json({ error: { ja: 'アクセストークンを入れてください。', en: 'Enter the access token.' } }, 401)
  await next()
}
