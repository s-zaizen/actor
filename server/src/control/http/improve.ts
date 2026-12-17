import { Hono } from 'hono'
import { apply, improvements, lastLook, reject, startLook, stopLook } from '../improve.ts'
import { claudeToken } from '../../core/credentials.ts'

/** Self improvement: the changes to the definition that were proposed from the tasks' records, and the operator's answer to each. */
export const routes = new Hono()

routes.get('/api/improvements', c =>
  c.json({
    proposals: improvements(),
    look: lastLook() ?? null,
    signedIn: Boolean(claudeToken()),
  }),
)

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

routes.post('/api/improvements/:id/reject', async c => {
  const { note = '' } = (await c.req.json().catch(() => ({}))) as { note?: string }
  const problem = reject(c.req.param('id'), String(note))
  return problem ? c.json({ error: problem }, 409) : c.json({ ok: true })
})
