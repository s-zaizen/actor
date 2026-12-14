import type { Localized } from './i18n.ts'

/**
 * A repository's pull request template, kept to the letter. actor reads the
 * template into fixed text and blanks; Claude Code fills the blanks through
 * the report form and writes nothing else; actor puts the values back. The
 * headings, the checklist and every other line stay as the template has them,
 * whatever Claude Code answers.
 *
 * A blank is one of: a comment (`<!-- … -->`), which templates use to say what
 * belongs in its place; a heading with nothing under it; a checkbox.
 */
export type Blank =
  /** A comment on lines of its own, or an empty heading: Markdown goes in its place. */
  | { key: string; kind: 'block'; heading: string; note: string }
  /** A comment inside a line: a few words go in its place, and none removes the line. */
  | { key: string; kind: 'inline'; line: string; note: string }
  /** A checkbox, ticked or not; `item` is its text. */
  | { key: string; kind: 'check'; item: string }

type Part = string | Blank

/** The rule for the title of a repository that states none of its own. */
export const DEFAULT_TITLE_RULE = 'At most 72 characters. Say what the change does, starting with a verb in the imperative; no period at the end.'

/**
 * The rule for the branch of a repository whose definition states none: the repository's own guides decide,
 * as they do for everything else, and where they say nothing the branch keeps the name actor gave it.
 */
export const DEFAULT_BRANCH_RULE =
  "Follow the convention the repository's own guides state for branch names (CONTRIBUTING, AGENTS.md / CLAUDE.md, README, the docs folder), the way you follow them for everything else: for example `fix/wrong-total-in-invoice` where they ask for `<type>/<short-description>`. When they state none, answer with an empty string, and the branch keeps the name actor gave it (`actor/<task>`)."

/** The template of a repository that has none of its own: what a reviewer asks of any pull request. */
export const DEFAULT_TEMPLATE = `## Summary

<!-- What this pull request changes and why, in a few sentences. Written for a reviewer who has not seen the request. -->

## Changes

<!-- The changes as a list: what was changed, and where. -->

## Verification

<!-- The checks that were run with their results, and what was tried by hand. -->

## Notes for the reviewer

<!-- What could not be verified, what is left to do, and where to look first. "None." when there is nothing. -->
`

/** The name of the template's part in the report form. No stage can have it: a stage's ID has no `_`. */
export const PULL_REQUEST = 'pull_request'

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t]*$/

const COMMENT = /<!--([\s\S]*?)-->/g

const CHECKBOX = /^([ \t]*[-*+][ \t]+\[) \]([ \t]+.*)$/gm

/** Stands for the place of a blank inside its line, where a blank is described to Claude Code. */
const GAP = '___'

/** Marks a line whose inline blank was left empty, until the line is dropped. */
const DROPPED = '\u0000'

/** A heading with nothing under it, up to the next heading that is not below it, gets a comment to stand for what belongs there. */
function withEmptySections(template: string): string {
  const lines = template.split('\n')
  const out: string[] = []
  for (let index = 0; index < lines.length; index++) {
    out.push(lines[index])
    const depth = lines[index].match(HEADING)?.[1].length
    if (!depth) continue
    let next = index + 1
    while (next < lines.length && !lines[next].trim()) next++
    const following = lines[next]?.match(HEADING)?.[1].length
    if (next === lines.length || (following && following <= depth)) out.push('', '<!-- -->')
  }
  return out.join('\n')
}

/** The template as fixed text and blanks, in the order they stand. */
function parts(template: string): Part[] {
  const text = withEmptySections(template.replaceAll('\r\n', '\n'))
  const found: Part[] = []
  let count = 0
  let heading = ''
  /** Fixed text, with its checkboxes taken out as blanks. */
  const fixed = (passage: string) => {
    let from = 0
    for (const match of passage.matchAll(CHECKBOX)) {
      found.push(passage.slice(from, match.index) + match[1])
      found.push({ key: `check_${++count}`, kind: 'check', item: match[2].trim() })
      from = match.index + match[1].length + ' ]'.length
    }
    found.push(passage.slice(from))
    for (const line of passage.split('\n')) heading = line.match(HEADING)?.[2] ?? heading
  }
  let from = 0
  for (const match of text.matchAll(COMMENT)) {
    const before = text.slice(from, match.index)
    fixed(before)
    const end = match.index + match[0].length
    const lineStart = text.lastIndexOf('\n', match.index - 1) + 1
    const lineEnd = text.indexOf('\n', end) === -1 ? text.length : text.indexOf('\n', end)
    const note = match[1].replace(/\s+/g, ' ').trim()
    const alone = !text.slice(lineStart, match.index).trim() && !text.slice(end, lineEnd).trim()
    found.push(
      alone
        ? { key: `blank_${++count}`, kind: 'block', heading, note }
        : {
            key: `blank_${++count}`,
            kind: 'inline',
            line: `${text.slice(lineStart, match.index)}${GAP}${text.slice(end, lineEnd)}`.replace(COMMENT, GAP).trim(),
            note,
          },
    )
    from = end
  }
  fixed(text.slice(from))
  return found
}

const blanks = (template: string) => parts(template).filter((part): part is Blank => typeof part !== 'string')

/** What keeps a template from being used, if anything, in the operator's language. */
export function templateProblem(template: string): Localized | undefined {
  if (template.length > 20_000)
    return { ja: 'PR のテンプレートが長すぎます（20,000 字まで）。', en: 'The pull request template is too long (20,000 characters at most).' }
  if (blanks(template).length === 0) {
    return {
      ja: 'PR のテンプレートに書き込む場所がありません。コメント（<!-- -->）、チェックボックス、中身のない見出しのどれかが要ります。',
      en: 'The pull request template has no place to write in. It needs a comment (<!-- -->), a checkbox or a heading with nothing under it.',
    }
  }
  return undefined
}

function describe(blank: Blank): string {
  if (blank.kind === 'check') {
    return `The checklist item "${blank.item}". True only when it holds for this change and you have seen that it does; false when it does not hold, does not apply, or cannot be known yet.`
  }
  const note = blank.note ? ` The template's note for it: "${blank.note}".` : ''
  return blank.kind === 'block'
    ? `Markdown that goes ${blank.heading ? `under the heading "${blank.heading}"` : 'at this place of the template'}.${note} No headings. Empty when nothing belongs there.`
    : `What stands at ${GAP} in the line "${blank.line}", in one line.${note} Empty removes the line.`
}

/** The template's part of the report form: the pull request's title, written to the repository's rule for it, and one field per blank. */
export function templateSchema(template: string, titleRule: string, branchRule = DEFAULT_BRANCH_RULE): object {
  const fields = blanks(template)
  return {
    type: 'object',
    description:
      "The repository's pull request: its title, and the blanks of its template. Each value is put into the template as it is; the template's own lines are not yours to write or to repeat.",
    properties: {
      title: {
        type: 'string',
        description: `The pull request's title, in one line. It is also the commit's first line. The repository's rule for it, which a check may enforce:\n${titleRule}`,
      },
      // An empty answer, or one that is no branch name, leaves the branch as actor named it.
      branch: {
        type: 'string',
        description: `The name of the pull request's branch: lowercase letters, digits, \`-\`, \`.\`, \`_\` and \`/\`, at most 60 characters. The rule for it:\n${branchRule}`,
      },
      ...Object.fromEntries(fields.map(blank => [blank.key, { type: blank.kind === 'check' ? 'boolean' : 'string', description: describe(blank) }])),
    },
    required: ['title', 'branch', ...fields.map(blank => blank.key)],
    additionalProperties: false,
  }
}

/** A branch name git and GitHub take, or nothing: a name that is not one is not repaired into one. */
export const branchName = (value: unknown): string | undefined => {
  const name = typeof value === 'string' ? value.trim() : ''
  return /^[a-z0-9][a-z0-9._/-]{0,59}$/.test(name) && !/\.\.|\/\/|[/.]$|\.lock$|\/\./.test(name) ? name : undefined
}

const oneLine = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '')

/** A passage that cannot add to the template's outline: a line written as a heading becomes a bold one. */
const passage = (value: unknown) =>
  (typeof value === 'string' ? value : '')
    .replaceAll(COMMENT, '')
    .trim()
    .split('\n')
    .map(line => line.replace(HEADING, (_, _marks, text) => `**${text}**`))
    .join('\n')

/** The pull request as the template has it, with what Claude Code put into the blanks. */
export function fillTemplate(template: string, answer: Record<string, unknown>): { title: string; branch: string | undefined; body: string } {
  const body = parts(template)
    .map(part => {
      if (typeof part === 'string') return part
      // The text before a checkbox ends with its `[`.
      if (part.kind === 'check') return answer[part.key] === true ? 'x]' : ' ]'
      if (part.kind === 'block') return passage(answer[part.key])
      return oneLine(answer[part.key]) || DROPPED
    })
    .join('')
    .split('\n')
    .filter(line => !line.includes(DROPPED))
    .join('\n')
    // An empty blank leaves the lines around it; they close up.
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { title: oneLine(answer.title), branch: branchName(answer.branch), body }
}
