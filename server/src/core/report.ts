import { flowForms } from './flow.ts'
import { complete, inLanguage } from './i18n.ts'
import type { Localized } from './i18n.ts'
import { PULL_REQUEST, templateSchema } from './template.ts'

/**
 * What a step hands the operator when it ends: a form with fixed sections,
 * not free text. A stage's form is part of the factory's definition; Claude
 * Code is held to it with a JSON schema, and the page, the review and the
 * pull request all show the same sections in the same order.
 */
const SECTION_TYPES = ['text', 'list', 'files', 'checks', 'images'] as const

export type SectionType = (typeof SECTION_TYPES)[number]

/** One section of a stage's form, as the definition writes it. */
export interface Section {
  /** The field's name in the form; lower case, digits and `_`. */
  key: string
  /** The heading it is shown under: one text, or one per language of the pages. Claude Code and the pull request get the English. */
  title: Localized
  /** `text` a short passage, `list` separate points, `files` a path and what changes there, `checks` a command and how it went, `images` screenshots Claude Code took, each with what it shows. */
  type: SectionType
  /** What belongs in it, told to Claude Code. */
  description?: string
  /** Pointed out to the operator beside the approval when it is not empty: what could not be checked, what is left. */
  attention?: boolean
}

export interface FileEntry {
  path: string
  change: Localized
}

export interface CheckEntry {
  command: string
  /** `known` is said by actor alone, of a check it ran itself: it fails, and fails on the commit the task started from too. */
  result: 'passed' | 'failed' | 'known' | 'skipped'
  detail: Localized
  /** How long it ran, where actor ran it. */
  seconds?: number
}

/** A picture Claude Code saved in the task's clone. `name` is the file as the server keeps it; it is missing when the file was not there to take. */
export interface ImageEntry {
  path: string
  caption: Localized
  name?: string
}

/** Where a stage puts the pictures it lists: in the clone, and outside what git sees. */
const SHOTS = '.actor/shots'

/**
 * A section with its value. What Claude Code filled in is plain text; what actor writes in its own reports has its
 * translations. A `table` is for actor's own reports only: rows of cells under `columns`.
 */
export type Filled = { title: Localized; attention?: boolean } & (
  | { type: 'text'; value: Localized }
  | { type: 'list'; value: Localized[] }
  | { type: 'files'; value: FileEntry[] }
  | { type: 'checks'; value: CheckEntry[] }
  | { type: 'images'; value: ImageEntry[] }
  | { type: 'table'; columns: Localized[]; value: string[][] }
)

/** What is wrong with a stage's form, if anything, in the operator's language. */
export function sectionsProblem(stage: Localized, sections: Section[]): Localized | undefined {
  const keys = new Set<string>()
  const of = (problem: { ja: string; en: string }): Localized => ({
    ja: `「${inLanguage(stage, 'ja')}」の report: ${problem.ja}`,
    en: `The report of "${inLanguage(stage, 'en')}": ${problem.en}`,
  })
  for (const section of sections) {
    if (!/^[a-z][a-z0-9_]*$/.test(section.key ?? '')) {
      return of({
        ja: `key「${section.key}」は使えません（英小文字で始め、英小文字・数字・_ のみ）。`,
        en: `the key "${section.key}" cannot be used (start with a lower-case letter; lower-case letters, digits and _ only).`,
      })
    }
    if (keys.has(section.key)) return of({ ja: `key「${section.key}」が重なっています。`, en: `the key "${section.key}" is used twice.` })
    keys.add(section.key)
    if (!section.title || (typeof section.title === 'string' && !section.title.trim()))
      return of({ ja: `${section.key} に title がありません。`, en: `${section.key} has no title.` })
    if (!complete(section.title))
      return of({ ja: `${section.key} の title は ja と en の両方を書いてください。`, en: `the title of ${section.key} needs both ja and en.` })
    if (!SECTION_TYPES.includes(section.type)) {
      return of({
        ja: `${section.key} の type は ${SECTION_TYPES.join('、')} のどれかです。`,
        en: `the type of ${section.key} is one of ${SECTION_TYPES.join(', ')}.`,
      })
    }
  }
  return undefined
}

const TYPE_SCHEMA: Record<SectionType, object> = {
  text: { type: 'string' },
  list: { type: 'array', items: { type: 'string' } },
  files: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The file, from the root of the repository; add line numbers where they help.' },
        change: { type: 'string', description: 'What changes there, in a sentence.' },
      },
      required: ['path', 'change'],
      additionalProperties: false,
    },
  },
  checks: {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'The command or check, as it was run.' },
        result: { type: 'string', enum: ['passed', 'failed', 'skipped'] },
        detail: { type: 'string', description: 'What it showed: counts, the failure, or why it was skipped.' },
      },
      required: ['command', 'result', 'detail'],
      additionalProperties: false,
    },
  },
  images: {
    type: 'array',
    maxItems: 8,
    items: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: `The picture as you saved it, from the root of the repository: a PNG or JPEG under \`${SHOTS}/\` (git does not see that folder).`,
        },
        caption: { type: 'string', description: 'What the picture shows and what to look at in it, in a sentence.' },
      },
      required: ['path', 'caption'],
      additionalProperties: false,
    },
  },
}

/** The JSON schema Claude Code's final answer of a stage has to fit. */
export function schemaOf(sections: Section[]): object {
  return {
    type: 'object',
    properties: Object.fromEntries(
      sections.map(section => [
        section.key,
        { ...TYPE_SCHEMA[section.type], description: [inLanguage(section.title, 'en'), section.description].filter(Boolean).join(': ') },
      ]),
    ),
    required: sections.map(section => section.key),
    additionalProperties: false,
  }
}

/**
 * The forms of all stages as one schema, a part per stage under the stage's id. Every stage of a task is
 * given this same schema and told which part is its own: a schema of its own per stage would change what
 * Claude Code sends ahead of the conversation, and the stage would pay for reading all of it anew.
 * A repository's pull request template is one more part, which a stage that can end the line fills in; so are
 * the parts in which a stage says whether the next stage is skipped and whether its own gate is open (`flow.ts`).
 */
export function formsOf(
  stages: { id: string; title: Localized; report?: Section[]; skip?: string; gate?: string }[],
  template?: string,
  titleRule = '',
  branchRule?: string,
): object | undefined {
  const forms = stages.filter(stage => stage.report)
  const flow = flowForms(stages)
  if (forms.length === 0 && !template && Object.keys(flow).length === 0) return undefined
  return {
    type: 'object',
    properties: {
      ...Object.fromEntries(
        forms.map(stage => [stage.id, { ...schemaOf(stage.report!), description: `The report of the stage "${inLanguage(stage.title, 'en')}".` }]),
      ),
      ...(template ? { [PULL_REQUEST]: templateSchema(template, titleRule, branchRule) } : {}),
      ...flow,
    },
    additionalProperties: false,
  }
}

/** The form with what Claude Code put in it. The schema was checked by Claude Code; this only keeps a stray value from breaking the page. */
export function fill(sections: Section[], output: Record<string, unknown>): Filled[] {
  return sections.map(({ key, title, type, attention }) => {
    const value = output[key]
    const head = { title, ...(attention ? { attention } : {}) }
    // A text that came as parts is read as them; a number or a yes where a text belongs says nothing.
    if (type === 'text') return { ...head, type, value: typeof value === 'string' ? value : typeof value === 'object' && value !== null ? said(value) : '' }
    const entries = Array.isArray(value) ? value : []
    if (type === 'list') return { ...head, type, value: entries.map(said).filter(entry => entry !== '') }
    // An agent that is not held to the form (pi, Codex) may leave a part of an entry out, or write an entry as a word.
    const parts = entries.filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
    if (type === 'files') return { ...head, type, value: parts.map(entry => ({ path: plain(entry.path), change: words(entry.change) })) }
    if (type === 'images') return { ...head, type, value: parts.map(entry => ({ path: plain(entry.path), caption: words(entry.caption) })) }
    return {
      ...head,
      type,
      value: parts.map(entry => ({
        command: plain(entry.command),
        result: resultOf(entry.result),
        detail: words(entry.detail),
      })),
    }
  })
}

/**
 * A check's result as it was written. An agent that is not held to the form may write another word for one of the
 * three ("pass", "FAILED", "n/a"): what plainly says one of them is read as that. Anything else is read as failed:
 * a check that passed or could not be made counts as settled by whoever reads the report, and a word nobody can
 * read must not settle anything.
 */
function resultOf(value: unknown): 'passed' | 'failed' | 'skipped' {
  const word = typeof value === 'string' ? value.trim().toLowerCase() : value === true ? 'passed' : ''
  if (/^(pass|ok(ay)?\b|success|succeed|green\b|fine\b)/.test(word)) return 'passed'
  if (/^(skip|n\/?a\b|not (run|checked|applicable)\b|could not be checked)/.test(word)) return 'skipped'
  return 'failed'
}

/** One part of something an agent wrote where a text belongs, as text: a number as it reads, what has parts of its own as JSON. */
const plain = (value: unknown): string =>
  typeof value === 'string' ? value : value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value)

/**
 * What an agent wrote where a text belongs, as that text. An agent that is not held to the form may write an
 * entry of a list as an object of parts of its own naming (`{ choice, reading }`): it then reads as its parts in
 * the order they were written, the first as what the others are about, and not as `[object Object]`.
 */
function said(value: unknown): Localized {
  if (typeof value !== 'object' || value === null) return plain(value)
  const both = words(value)
  if (both !== '') return both
  const parts = Object.values(value)
    .map(part => plain(part).trim())
    .filter(Boolean)
  // Lines, where it came as a list of them.
  if (Array.isArray(value)) return parts.join('\n')
  const [first = '', ...rest] = parts
  return rest.length ? `${first}: ${rest.join(' — ')}` : first
}

/** A text of an entry as it was given, in one language or in both; nothing where it is something else. */
const words = (value: unknown): Localized =>
  typeof value === 'string'
    ? value
    : typeof value === 'object' && value !== null && typeof (value as { ja?: unknown }).ja === 'string' && typeof (value as { en?: unknown }).en === 'string'
      ? (value as Localized)
      : ''

const RESULT = { passed: '✅ passed', failed: '❌ failed', known: '➖ failed before the change', skipped: '⏭ skipped' }

const cell = (text: string) => text.replaceAll('|', '\\|').replaceAll('\n', ' ')

const english = (text: Localized) => inLanguage(text, 'en')

/** A filled form as Markdown, in English: the body of the pull request, and the summary kept with the task. */
export function markdownOf(report: Filled[]): string {
  return report
    .map(section => {
      const body =
        section.type === 'text'
          ? english(section.value).trim() || '—'
          : section.value.length === 0
            ? '—'
            : section.type === 'list'
              ? section.value.map(entry => `- ${english(entry)}`).join('\n')
              : section.type === 'files'
                ? section.value.map(entry => `- \`${entry.path}\`: ${english(entry.change)}`).join('\n')
                : section.type === 'images'
                  ? // The pictures themselves are on the task's page in actor; a pull request gets what each one showed.
                    section.value.map(entry => `- ${english(entry.caption)}`).join('\n')
                  : section.type === 'table'
                    ? [
                        `| ${section.columns.map(english).join(' | ')} |`,
                        `|${section.columns.map(() => ' --- ').join('|')}|`,
                        ...section.value.map(row => `| ${row.map(cell).join(' | ')} |`),
                      ].join('\n')
                    : [
                        '| Check | Result | Detail |',
                        '| --- | --- | --- |',
                        ...section.value.map(
                          entry => `| \`${cell(entry.command)}\` | ${RESULT[entry.result] ?? entry.result} | ${cell(english(entry.detail))} |`,
                        ),
                      ].join('\n')
      return `## ${english(section.title)}\n\n${body}`
    })
    .join('\n\n')
}
