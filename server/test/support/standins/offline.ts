import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { STANDINS } from './state.ts'

/**
 * Loaded into the server, its agent and their workers in a test's factory (`--import`), where nothing reaches
 * the outside. The one thing actor itself asks of the outside world is whether a node gets to GitHub; that is
 * answered here, by whether the test has put the node offline. Anything else that would leave the machine
 * fails at once, so a test cannot come to depend on the network without anybody noticing.
 */
const real = globalThis.fetch

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return real(input, init)
  if (url.href === 'https://api.github.com/zen' && !existsSync(join(process.env[STANDINS] ?? '', 'offline'))) return new Response('Keep it logically awesome.')
  throw new TypeError(`fetch failed: a test's factory reaches nothing outside the machine (${url.origin})`)
}
