import type { Localized } from './i18n.ts'
import type { ModelSource } from './source.ts'

/**
 * A call that was refused for the account it was made with, and not for what was asked: a key that is wrong or
 * past its date, no credit left, a plan's limit reached. Asking again changes nothing until the operator has put
 * it right or the limit has passed, and every other call made with that account ends the same way. So a task
 * that meets one is not failed: it waits, with every task that would ask the same place (`control/scheduler.ts`).
 *
 * An agent says what it was told in its own words, with the API's status where there is one; these are the
 * statuses and the words. A place that is busy (429, 5xx) is not among them: the agent asks it again.
 */
const STATUS = /(?:^|API Error:?\s*|status(?: code)?:?\s*|HTTP\s*)(?:401|402)\b/i
const WORDS =
  /invalid[ _]api[ _]key|api key (?:has )?expired|authentication_error|no auth credentials|unauthorized|requires more credits|available credits|insufficient[ _](?:credits?|quota|balance|funds)|credit balance is too low|payment required|key limit exceeded|usage limit reached|hit your (?:usage )?limit|oauth token has expired|please run \/login/i

/** Whether what an agent said of a failed call is the account's doing. */
export const accountProblem = (text: string): boolean => STATUS.test(text.trim()) || WORDS.test(text)

/** A place models are asked at, as the operator is told of it. */
export const PLACES: Record<ModelSource['kind'], Localized> = {
  claude: { ja: 'Claude のアカウント', en: 'the Claude account' },
  openrouter: 'OpenRouter',
  own: { ja: 'ローカルモデル', en: 'your own model' },
}
