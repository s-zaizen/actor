import { createHash } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import { log } from '../../core/logger.ts'
import { sameSecret } from '../nodes.ts'

/** When set, the page and its API ask for this token first. */
const ACCESS_TOKEN = process.env.ACTOR_ACCESS_TOKEN?.trim() || undefined

const accessCookie = ACCESS_TOKEN && createHash('sha256').update(`actor:${ACCESS_TOKEN}`).digest('hex')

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
  const sent = c.req.header('cookie')?.match(/(?:^|;\s*)actor_access=([0-9a-f]+)/)?.[1]
  if (!sent || !sameSecret(sent, accessCookie)) return c.json({ error: { ja: 'アクセストークンを入れてください。', en: 'Enter the access token.' } }, 401)
  await next()
}
