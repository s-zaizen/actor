import type { MiddlewareHandler } from 'hono'
import { Problem } from '../../core/i18n.ts'
import { log } from '../../core/logger.ts'

/** From how long on a request of the page counts as slow: the page asks for most things every few seconds. */
const SLOW = 2000

/** Whether a request is one that takes as long as it lasts: a task's record as it is written, a file as it arrives. */
const lasting = (path: string) => path.endsWith('/events') || path.includes('/attachments')

/**
 * Every request in the log, by its method, its path without what follows the `?`, its status and how long it
 * took: nothing of what it carried. Most are heard only at `debug`. Louder are the ones that ended in an error
 * (with the error, when one was thrown), the ones the agents' listener refused, and the page's slow ones. A page
 * that is not signed in yet is refused all the time and is no news; a wrong access token is (`access.ts`).
 */
export const logged =
  (listener: 'page' | 'agents'): MiddlewareHandler =>
  async (c, next) => {
    const began = performance.now()
    await next()
    const status = c.res.status
    const said = { listener, method: c.req.method, path: c.req.path, status, ms: Math.round(performance.now() - began) }
    // What a handler threw on purpose, to tell the operator something, is no fault of the server's.
    if (c.error && !(c.error instanceof Problem)) log.error('http.failed', { ...said, error: c.error })
    else if (status >= 500) log.warn('http.failed', { ...said, message: c.error?.message })
    else if (listener === 'agents' && (status === 401 || status === 403)) log.warn('http.refused', said)
    else if (listener === 'page' && said.ms >= SLOW && !lasting(said.path)) log.warn('http.slow', said)
    else log.debug('http', said)
  }
