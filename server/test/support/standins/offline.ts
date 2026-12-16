import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { answer } from './openrouter.ts'
import type { Router } from './openrouter.ts'
import { STANDINS, stateIn } from './state.ts'

/**
 * Loaded into the server, its agent and their workers in a test's factory (`--import`), where nothing reaches
 * the outside. What actor itself asks of the outside world is answered here: whether a node gets to GitHub, by
 * whether the test has put the node offline, and what OpenRouter has, by what the test said it has. Anything
 * else that would leave the machine fails at once, so a test cannot come to depend on the network without
 * anybody noticing.
 */
const real = globalThis.fetch

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) return real(input, init)
  if (url.href === 'https://api.github.com/zen' && !existsSync(join(process.env[STANDINS] ?? '', 'offline'))) return new Response('Keep it logically awesome.')
  if (url.origin === 'https://openrouter.ai' && process.env[STANDINS]) {
    const state = stateIn(process.env[STANDINS])
    const router = state.read<Router | null>('openrouter', null)
    const answered = router && (await answer(new Request(input, init), router, chat => state.called('openrouter', [], { ...chat })))
    if (answered) return answered
  }
  throw new TypeError(`fetch failed: a test's factory reaches nothing outside the machine (${url.origin})`)
}
