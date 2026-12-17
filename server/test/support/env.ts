import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * The environment of a test: a folder of its own for everything actor keeps, a home of its own, and none of the
 * settings and tokens the developer's shell has. It is set as this file is loaded, and `data.ts` loads it before
 * anything of `src`: actor reads where its data is once, when `core/paths.ts` is loaded.
 */
for (const name of Object.keys(process.env)) {
  if (/^(ACTOR_|GH_|GITHUB_|CLAUDE_|ANTHROPIC_)/.test(name)) delete process.env[name]
}

/** Everything the test leaves behind is under this folder, which goes when the test's process ends. */
export const SANDBOX = mkdtempSync(join(tmpdir(), 'actor-test-'))

process.env.ACTOR_DATA = join(SANDBOX, 'data')
// git and gh look here for the developer's identity and logins; a test has none.
process.env.HOME = join(SANDBOX, 'home')
process.env.GIT_CONFIG_NOSYSTEM = '1'
// actor's own log would be written into the test's output; a test of the log sets the level it wants.
process.env.ACTOR_LOG_LEVEL = 'off'

process.on('exit', () => rmSync(SANDBOX, { recursive: true, force: true }))
