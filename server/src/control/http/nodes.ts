import { Hono } from 'hono'
import { existsSync } from 'node:fs'
import { AGENT_IMAGE_FILE, AGENT_URL } from './agents.ts'
import { listTasks } from '../db.ts'
import { joinToken, limitNode, removeNode } from '../nodes.ts'
import { overview, removeCache, removeSnapshot } from '../fleet.ts'
import { mapped, said } from '../../core/i18n.ts'

/** The machines tasks run on: what each has, its limits, its caches and saved environments. */
export const routes = new Hono()

/** The machines tasks run on, with what each has and what runs there, and what a new one runs to join. */
routes.get('/api/nodes', async c =>
  c.json({
    nodes: await overview(c.req.query('fresh') === '1'),
    join: {
      command: `curl -fsS ${AGENT_URL}/join.sh | ACTOR_JOIN_TOKEN=${joinToken()} sh`,
      // Without the image file a machine cannot fetch the agent from here.
      image: existsSync(AGENT_IMAGE_FILE),
    },
  }),
)

/** A new join token; the old one stops working. Nodes that have joined keep their own keys. */
routes.post('/api/nodes/join-token', c => {
  joinToken(true)
  return c.json({ ok: true })
})

/** What tasks may use on a node; an empty amount goes back to the default. */
routes.post('/api/nodes/:name/limits', async c => {
  const body = (await c.req.json()) as { cpus?: number | string | null; memory?: number | string | null }
  const amount = (value: number | string | null | undefined) => (value === undefined || value === null || value === '' ? undefined : Number(value))
  try {
    limitNode(c.req.param('name'), { cpus: amount(body.cpus), memory: amount(body.memory) })
  } catch (error) {
    return c.json({ error: said(error) }, 400)
  }
  return c.json({ ok: true })
})

routes.post('/api/nodes/:name/remove', c => {
  const name = c.req.param('name')
  // A task's checkout and containers are on its node; without the node nothing can reach them.
  const stranded = listTasks().find(task => !['done', 'discarded'].includes(task.status) && task.node === name)
  if (stranded) {
    return c.json(
      {
        error: {
          ja: `ノード ${name} には進行中のタスク（${stranded.title}）があります。先にそのタスクを終えてください。`,
          en: `The node ${name} has a task in progress (${stranded.title}). End that task first.`,
        },
      },
      400,
    )
  }
  removeNode(name)
  return c.json({ ok: true })
})

routes.post('/api/nodes/:name/caches/remove', async c => {
  const { volume = '' } = (await c.req.json()) as { volume?: string }
  try {
    await removeCache(c.req.param('name'), volume)
  } catch (error) {
    return c.json({ error: mapped(said(error), text => text.split('\n').slice(0, 3).join('\n')) }, 400)
  }
  return c.json(await overview())
})

routes.post('/api/nodes/:name/snapshots/remove', async c => {
  const { image = '' } = (await c.req.json()) as { image?: string }
  try {
    await removeSnapshot(c.req.param('name'), image)
  } catch (error) {
    return c.json({ error: mapped(said(error), text => text.split('\n').slice(0, 3).join('\n')) }, 400)
  }
  return c.json(await overview())
})
