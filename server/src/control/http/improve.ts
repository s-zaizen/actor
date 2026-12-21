import { Hono } from 'hono'
import { keep } from '../effect.ts'
import { apply, improvements, lastLook, lookOnRecord, reject, standing, startLook, stopLook, waiting } from '../improve.ts'
import { claudeToken } from '../../core/credentials.ts'

/** Self improvement: the changes to the definition that were proposed from the tasks' records, and the operator's answer to each. */
export const routes = new Hono()

routes.get('/api/improvements', c =>
  c.json({
    proposals: improvements(),
    look: lastLook() ?? lookOnRecord() ?? null,
    // Whether the factory makes looks by itself, and how far it is from the next.
    auto: standing(),
    signedIn: Boolean(claudeToken()),
  }),
)

/** How many proposals wait for an answer: what the navigation shows on every page. */
routes.get('/api/improvements/waiting', c => c.json({ waiting: waiting() }))

/** Have Claude Code read the records and propose. Answers at once; the proposals appear when it is done. */
routes.post('/api/improvements/look', c => {
  const problem = startLook()
  return problem ? c.json({ error: problem }, 409) : c.json({ ok: true })
})

routes.post('/api/improvements/look/stop', c => {
  stopLook()
  return c.json({ ok: true })
})

routes.post('/api/improvements/:id/approve', c => {
  const problem = apply(c.req.param('id'))
  return problem ? c.json({ error: problem }, 409) : c.json({ ok: true })
})

/** Take an approved proposal out of the definition again. */
routes.post('/api/improvements/:id/revert', c => {
  const problem = apply(c.req.param('id'), true)
  return problem ? c.json({ error: problem }, 409) : c.json({ ok: true })
})

/** Answer that an approved change stays in the definition, although it was found to do nothing or harm. */
routes.post('/api/improvements/:id/keep', c => {
  const problem = keep(c.req.param('id'))
  return problem ? c.json({ error: problem }, 409) : c.json({ ok: true })
})

routes.post('/api/improvements/:id/reject', async c => {
  const { note = '' } = (await c.req.json().catch(() => ({}))) as { note?: string }
  const problem = reject(c.req.param('id'), String(note))
  return problem ? c.json({ error: problem }, 409) : c.json({ ok: true })
})
