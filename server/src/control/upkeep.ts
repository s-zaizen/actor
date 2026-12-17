import { listTasks, prune, updateTask } from './db.ts'
import { bus, note } from './events.ts'
import { record } from './journal.ts'
import { ghEnv } from '../core/credentials.ts'
import { log } from '../core/logger.ts'
import { run } from '../core/exec.ts'
import { each } from '../core/i18n.ts'

/**
 * Keeping what the server knows up to date by itself: what became of the pull requests it opened, and a
 * journal that does not grow for ever.
 */

const PULL_STATE = { OPEN: 'open', MERGED: 'merged', CLOSED: 'closed' } as const

/**
 * Ask GitHub what became of the pull requests that were open when last asked. A task is done once its pull
 * request is there; whether that was merged is decided elsewhere, by people, and is only read here.
 */
async function pulls(): Promise<void> {
  for (const listed of listTasks()) {
    if (listed.status !== 'done' || !listed.pr_url || listed.pr_state === 'merged' || listed.pr_state === 'closed') continue
    const answer = await run('gh', ['pr', 'view', listed.pr_url, '--json', 'state', '--jq', '.state'], { env: ghEnv() })
    const state = PULL_STATE[answer.stdout.trim() as keyof typeof PULL_STATE]
    if (answer.code !== 0 || !state || state === listed.pr_state) continue
    // That it is open is no news; that it was merged or closed is.
    bus.emit('task', updateTask(listed.id, { pr_state: state }, state === 'open'))
    if (state !== 'open')
      record(
        'info',
        'server',
        'pull',
        each(
          language =>
            `${listed.title}: ${state === 'merged' ? { ja: 'PR がマージされました', en: 'pull request merged' }[language] : { ja: 'PR がマージされずに閉じられました', en: 'pull request closed without a merge' }[language]}`,
        ),
        { task: listed.id, data: { state, url: listed.pr_url } },
      )
    if (state === 'merged') note(listed.id, 'publish', { ja: 'Pull request がマージされました', en: 'The pull request was merged' })
    if (state === 'closed') note(listed.id, 'publish', { ja: 'Pull request はマージされずに閉じられました', en: 'The pull request was closed without a merge' })
  }
}

/** Ask GitHub about the pull requests every two minutes, the first time shortly after the start, and prune the journal every hour. */
export function startUpkeep(): void {
  const asked = () => void pulls().catch(error => log.warn('pulls.failed', { error }))
  setInterval(asked, 120_000).unref()
  setTimeout(asked, 10_000).unref()
  setInterval(() => {
    try {
      prune()
    } catch (error) {
      // Tried again in an hour.
      log.warn('journal.prune.failed', { error })
    }
  }, 3_600_000).unref()
}
