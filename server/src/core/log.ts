import { complete, inLanguage } from './i18n.ts'
import type { Localized } from './i18n.ts'

/**
 * A stage's running record: what Claude Code says while it works, as lines of
 * fixed kinds instead of free commentary. The kinds are part of the factory's
 * definition, like a stage's report form. Claude Code is asked to write them;
 * nothing holds it to them, and the page shows whatever else it says as it is.
 */

/** One kind of line in a stage's running record. The first kind of a stage opens a step; the others say something about the step they follow. */
export interface LogLine {
  /** What a line of this kind starts with, in brackets; lower case, digits and `_`. */
  key: string
  /** Its name on the pages: one text, or one per language. */
  title: Localized
  /** What belongs in it, told to Claude Code. */
  description?: string
}

/** What is wrong with a stage's kinds of lines, if anything, in the operator's language. */
export function logProblem(stage: Localized, lines: LogLine[]): Localized | undefined {
  const keys = new Set<string>()
  const of = (problem: { ja: string; en: string }): Localized => ({
    ja: `「${inLanguage(stage, 'ja')}」の log: ${problem.ja}`,
    en: `The log of "${inLanguage(stage, 'en')}": ${problem.en}`,
  })
  for (const line of lines) {
    if (!/^[a-z][a-z0-9_]*$/.test(line.key ?? '')) {
      return of({
        ja: `key「${line.key}」は使えません（英小文字で始め、英小文字・数字・_ のみ）。`,
        en: `the key "${line.key}" cannot be used (start with a lower-case letter; lower-case letters, digits and _ only).`,
      })
    }
    if (keys.has(line.key)) return of({ ja: `key「${line.key}」が重なっています。`, en: `the key "${line.key}" is used twice.` })
    keys.add(line.key)
    if (!line.title || (typeof line.title === 'string' && !line.title.trim()))
      return of({ ja: `${line.key} に title がありません。`, en: `${line.key} has no title.` })
    if (!complete(line.title))
      return of({ ja: `${line.key} の title は ja と en の両方を書いてください。`, en: `the title of ${line.key} needs both ja and en.` })
  }
  return undefined
}

/** What Claude Code is told about a stage's running record. */
export function logInstructions(lines: LogLine[]): string {
  const [opener, ...others] = lines
  return [
    'The operator follows this stage in a running record, which the page builds from tagged lines in your messages. Work in steps, and write each of these on a line of its own that starts with its tag:',
    '',
    ...lines.map(line => `- \`[${line.key}] …\` ${inLanguage(line.title, 'en')}${line.description ? `: ${line.description}` : ''}`),
    '',
    `A \`[${opener.key}]\` line opens a step, and the page shows everything you do until the next one under it${others.length ? `; ${others.map(line => `\`[${line.key}]\``).join(' and ')} ${others.length === 1 ? 'belongs to the step it follows' : 'belong to the step they follow'}` : ''}.${others.length ? ` Close every step that way before you open the next one or fill in the report, the last step too.` : ''} Write these lines in the language of the request, each as one short line that makes sense on its own. They are the whole of your running commentary: what does not fit a line belongs in the report.`,
  ].join('\n')
}
