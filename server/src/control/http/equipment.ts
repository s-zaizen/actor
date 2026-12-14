import { Hono } from 'hono'
import { addSkill, equipmentView, findSkills, removeSkill, setSkill, setTool, updateSkill } from '../equipment.ts'
import { said } from '../../core/i18n.ts'

/** The skills and tools a task's environment is given: finding and taking skills, and turning each on or off. */
export const routes = new Hono()

routes.get('/api/equipment', c => c.json(equipmentView()))

/** The skills under a repository or a folder of one, to read before any is taken. */
routes.post('/api/skills/find', async c => {
  const body = (await c.req.json()) as { source?: string }
  try {
    return c.json({ skills: await findSkills(body.source ?? '') })
  } catch (error) {
    return c.json({ error: said(error) }, 400)
  }
})

routes.post('/api/skills', async c => {
  const body = (await c.req.json()) as { github?: string; sha?: string; path?: string }
  try {
    return c.json({ skill: await addSkill(body.github ?? '', body.sha ?? '', body.path ?? '') })
  } catch (error) {
    return c.json({ error: said(error) }, 400)
  }
})

routes.post('/api/skills/:name/update', async c => {
  try {
    return c.json({ skill: await updateSkill(c.req.param('name')) })
  } catch (error) {
    return c.json({ error: said(error) }, 400)
  }
})

routes.post('/api/skills/:name/enabled', async c => {
  setSkill(c.req.param('name'), Boolean(((await c.req.json()) as { enabled?: boolean }).enabled))
  return c.json({ ok: true })
})

routes.post('/api/skills/:name/remove', c => {
  removeSkill(c.req.param('name'))
  return c.json({ ok: true })
})

routes.post('/api/tools/:id/enabled', async c => {
  setTool(c.req.param('id'), Boolean(((await c.req.json()) as { enabled?: boolean }).enabled))
  return c.json({ ok: true })
})
