/**
 * What actor says to the operator is written in every language the pages have, at the place where it
 * is said: a note in a task's record, an error, a report's heading. The page shows the one in use.
 * What actor says to Claude Code and to GitHub stays English.
 */
export const LANGUAGES = ['ja', 'en'] as const

export type Language = (typeof LANGUAGES)[number]

/** A text with its translations. A plain string is the same in every language: a name, a command, another program's message. */
export type Localized = string | Record<Language, string>

/** The text in one language. */
export const inLanguage = (text: Localized, language: Language): string => (typeof text === 'string' ? text : text[language])

/** A localized text from a part that may be localized itself, e.g. an error's message inside a note. */
export const each = (write: (language: Language) => string): Record<Language, string> => ({ ja: write('ja'), en: write('en') })

/** For a text column: the text itself, or the JSON of its translations. `fromColumn` reads it back. */
export const toColumn = (text: Localized): string => (typeof text === 'string' ? text : JSON.stringify(text))

export function fromColumn(text: string): Localized {
  if (!/^\{"(ja|en)":/.test(text)) return text
  try {
    return JSON.parse(text) as Localized
  } catch {
    return text
  }
}

/** An error whose message the operator reads. `message` is the English, for logs. */
export class Problem extends Error {
  text: Localized
  constructor(text: Localized) {
    super(inLanguage(text, 'en'))
    this.text = text
  }
}

/** What an error says to the operator: its translations when it has them, else its message as it is. */
export const said = (error: unknown): Localized => (error instanceof Problem ? error.text : error instanceof Error ? error.message : String(error))

/** A text changed the same way in every language: cut to its first line, trimmed. */
export const mapped = (text: Localized, change: (text: string) => string): Localized =>
  typeof text === 'string' ? change(text) : each(language => change(text[language]))

/** Texts one under the other, each in the language of the whole. */
export const stacked = (...parts: Localized[]): Localized =>
  parts.every(part => typeof part === 'string') ? parts.join('\n') : each(language => parts.map(part => inLanguage(part, language)).join('\n'))

/** A text as a definition or a request writes it: a string, or a map of the languages. Anything else in a map's place is an empty text. */
export function readLocalized(value: unknown): Localized {
  if (typeof value !== 'object' || value === null) return String(value ?? '')
  const map = value as Partial<Record<Language, unknown>>
  return each(language => String(map[language] ?? '').trim())
}

/** Whether a text says something in every language. */
export const complete = (text: Localized): boolean => LANGUAGES.every(language => inLanguage(text, language).trim() !== '')
