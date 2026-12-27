import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { compress } from 'hono/compress'
import { gate, login, ownHost, sameOrigin, unframed } from './control/http/access.ts'
import { AGENT_HOST, AGENT_PORT, agents, tunnel } from './control/http/agents.ts'
import { routes as connections } from './control/http/connections.ts'
import { routes as equipment } from './control/http/equipment.ts'
import { routes as factory } from './control/http/factory.ts'
import { routes as improve } from './control/http/improve.ts'
import { routes as journal } from './control/http/journal.ts'
import { logged } from './control/http/logged.ts'
import { startPreviewListener } from './control/http/preview.ts'
import { startFleet } from './control/fleet.ts'
import { startImproving } from './control/improve.ts'
import { record } from './control/journal.ts'
import { routes as nodes } from './control/http/nodes.ts'
import { routes as tasks } from './control/http/tasks.ts'
import { joinToken, startNodes } from './control/nodes.ts'
import { startPreviews } from './control/preview.ts'
import { startGoals } from './control/goals.ts'
import { resume, startScheduler } from './control/scheduler.ts'
import { startUpkeep } from './control/upkeep.ts'
import { claudeToken } from './core/credentials.ts'
import { said } from './core/i18n.ts'
import { log } from './core/logger.ts'
import { HOST, PORT, ROOT } from './core/paths.ts'
import { runAgent } from './node/agent.ts'

/**
 * The server: the page and its API on one listener, the nodes' agents on
 * another, and on a third the application of a task under review, for the
 * operator's browser. `core/` holds the factory's own terms, which both sides share;
 * `control/` is this process, which keeps the tasks and decides where each
 * runs; `node/` is the work on a task, done on the node that holds it. The
 * two sides know each other through `core/protocol.ts` alone. This file is
 * the one place that starts both: the machine the server is on is a node too.
 */
const app = new Hono()

// What nobody caught ends the process, as it did before; the log has why. A stop that was asked for is said too.
for (const kind of ['uncaughtException', 'unhandledRejection'] as const) {
  process.on(kind, error => {
    log.error('server.crashed', { kind, error: error instanceof Error ? error : new Error(String(error)) })
    process.exit(1)
  })
}
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    log.info('server.stopping', { signal })
    process.exit(0)
  })
}

app.onError((error, c) => c.json({ error: said(error) }, 500))
app.use('*', logged('page'))

// A task's record and changes are text by the megabyte. The record's stream is left alone: compressed, its lines would wait in a buffer.
const squeeze = compress()
app.use('*', (c, next) => (c.req.path.endsWith('/events') ? next() : squeeze(c, next)))

app.use('*', unframed)
app.use('/api/*', ownHost)
app.use('/api/*', sameOrigin)
app.post('/api/login', login)
app.use('/api/*', gate)
for (const routes of [connections, equipment, factory, improve, journal, nodes, tasks]) app.route('/', routes)

const dist = join(ROOT, 'web', 'dist')
if (existsSync(dist)) {
  app.use('*', serveStatic({ root: dist }))
  app.get('*', serveStatic({ path: join(dist, 'index.html') }))
}

// The server's own rounds, started before any agent can ask for work: the jobs of silent nodes, the line of
// waiting tasks, the nodes' attendance and samples, the pull requests and the journal, self improvement's own looks, and the goals.
startNodes()
startScheduler()
startFleet()
startUpkeep()
startImproving()
startPreviews()
startGoals()

// A node hands over a saved environment of gigabytes in one request: no limit on how long a request may take to arrive.
const agentServer = serve({ fetch: agents.fetch, hostname: AGENT_HOST, port: AGENT_PORT, serverOptions: { requestTimeout: 0 } }, info => {
  log.info('server.agents.listening', { address: info.address, port: info.port })
  // This machine is a node too, unless its agent is run apart from the server or it runs no tasks.
  if (process.env.ACTOR_LOCAL_AGENT !== '0') {
    void runAgent({
      server: `http://${AGENT_HOST === '0.0.0.0' ? '127.0.0.1' : AGENT_HOST}:${info.port}`,
      token: joinToken(),
      name: process.env.ACTOR_NODE_NAME ?? 'local',
    })
  }
})

// The connections a node opens for a preview are asked for here, and are plain pipes from then on.
agentServer.on('upgrade', tunnel)

// Made now, so that an agent started beside the server finds it.
joinToken()
record('info', 'server', 'start', { ja: 'サーバーが起動しました', en: 'The server started' })
resume()

startPreviewListener()

serve({ fetch: app.fetch, hostname: HOST, port: PORT }, info => {
  log.info('server.listening', { address: info.address, port: info.port })
  if (!claudeToken())
    log.warn('server.no-claude-token', { message: 'No Claude token is set: tasks will stop at the first Claude Code call. Set one on the settings page.' })
})
