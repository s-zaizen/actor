import { readFileSync } from 'node:fs'
import { log } from './core/logger.ts'
import { runAgent } from './node/agent.ts'

// Started on its own: `node src/agent.ts`, configured by the environment.
if (import.meta.main) {
  const amount = (value: string | undefined) => (value?.trim() ? Number(value) : undefined)
  if (!process.env.ACTOR_SERVER) {
    log.error('agent.unconfigured', { message: "Set ACTOR_SERVER to the address of the server's agent endpoint." })
    process.exit(1)
  }
  runAgent({
    server: process.env.ACTOR_SERVER,
    // The token itself, or the file that holds it: the server's own, on the machine both run on.
    token: process.env.ACTOR_JOIN_TOKEN || (process.env.ACTOR_JOIN_TOKEN_FILE ? readFileSync(process.env.ACTOR_JOIN_TOKEN_FILE, 'utf8').trim() : undefined),
    name: process.env.ACTOR_NODE_NAME,
    cpus: amount(process.env.ACTOR_NODE_CPUS),
    memory: amount(process.env.ACTOR_NODE_MEMORY),
  }).catch(error => {
    log.error('agent.ended', { error })
    process.exit(1)
  })
}
