import { SANDBOX } from './env.ts'
import { DATA } from '../../src/core/paths.ts'

/**
 * A data folder of the test's own. A test of anything that keeps or reads what actor knows (the database, the
 * saved definition, the recipes, the credentials) imports this file before it imports anything of `src`:
 *
 *   import '../support/data.ts'
 *
 * Each test file runs in a process of its own, so each gets its own folder, and the checkout's `data/` is never
 * touched. Loaded too late, actor has already settled on the real folder, and the test stops here.
 */
if (!DATA.startsWith(SANDBOX)) {
  throw new Error(`test/support/data.ts has to be the first import of a test: actor's data folder is already ${DATA}.`)
}

export { DATA, SANDBOX }
