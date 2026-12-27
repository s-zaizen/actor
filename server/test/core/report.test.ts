import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { inLanguage } from '../../src/core/i18n.ts'
import { fill, formsOf, markdownOf, schemaOf, sectionsProblem } from '../../src/core/report.ts'
import type { Filled, Section } from '../../src/core/report.ts'

const sections: Section[] = [
  { key: 'summary', title: { ja: '概要', en: 'Summary' }, type: 'text', description: 'Two sentences.' },
  { key: 'changes', title: { ja: '変更', en: 'Changes' }, type: 'files' },
  { key: 'checks', title: { ja: '検査', en: 'Checks' }, type: 'checks' },
  { key: 'open', title: { ja: '未確認', en: 'Not verified' }, type: 'list', attention: true },
  { key: 'screens', title: { ja: '画面', en: 'Screens' }, type: 'images' },
]

describe('schemaOf', () => {
  it('asks for every section, described by its English title and its description', () => {
    const schema = schemaOf(sections) as {
      required: string[]
      additionalProperties: boolean
      properties: Record<string, { type: string; description: string; maxItems?: number }>
    }
    assert.deepEqual(schema.required, ['summary', 'changes', 'checks', 'open', 'screens'])
    assert.equal(schema.additionalProperties, false)
    assert.equal(schema.properties.summary.description, 'Summary: Two sentences.')
    assert.equal(schema.properties.changes.type, 'array')
    assert.equal(schema.properties.screens.maxItems, 8)
  })
})

describe('formsOf', () => {
  const stage = { id: 'verify', title: { ja: '検証', en: 'Verify' }, report: sections }

  it('is nothing for a line without forms, template or conditions', () => {
    assert.equal(formsOf([{ id: 'a', title: 'A' }]), undefined)
  })

  it('has a part per stage with a form, and one for the pull request when there is a template', () => {
    const forms = formsOf([stage], '## Summary\n\n<!-- x -->\n', 'Short.') as { properties: Record<string, { description: string }> }
    assert.deepEqual(Object.keys(forms.properties), ['verify', 'pull_request'])
    assert.equal(forms.properties.verify.description, 'The report of the stage "Verify".')
  })

  it('has the parts for skipping and for the gate where the line has those conditions, also without forms', () => {
    const forms = formsOf([
      { id: 'a', title: 'A' },
      { id: 'b', title: 'B', skip: 'Only documents changed.', gate: 'A schema changed.' },
    ]) as { properties: Record<string, unknown> }
    assert.deepEqual(Object.keys(forms.properties), ['skip', 'gate'])
  })

  it("tells the pull request's part the repository's rules for its title and its branch", () => {
    const forms = formsOf([stage], '## Summary\n\n<!-- x -->\n', 'Start with the ticket number.', 'Name it feat/<ticket>.') as {
      properties: Record<string, { properties: Record<string, { description: string }> }>
    }
    assert.match(forms.properties.pull_request.properties.title.description, /Start with the ticket number\./)
    assert.match(forms.properties.pull_request.properties.branch.description, /Name it feat\/<ticket>\./)
  })
})

describe('sectionsProblem', () => {
  it('names a section that cannot be used', () => {
    const problem = (section: Partial<Section>) => {
      const found = sectionsProblem({ ja: '検証', en: 'Verify' }, [{ key: 'a', title: 'A', type: 'text', ...section } as Section])
      return found && inLanguage(found, 'en')
    }
    assert.equal(problem({}), undefined)
    assert.match(problem({ key: '1a' }) ?? '', /The report of "Verify": the key "1a" cannot be used/)
    assert.match(problem({ title: '  ' }) ?? '', /a has no title/)
    assert.match(problem({ type: 'table' as Section['type'] }) ?? '', /the type of a is one of text, list, files, checks, images/)
    assert.match(sectionsProblem('V', [sections[0], sections[0]]) ? 'twice' : '', /twice/)
  })

  it('asks for a title written per language in both languages', () => {
    const found = sectionsProblem('Verify', [{ key: 'summary', title: { ja: '', en: 'Summary' }, type: 'text' }])
    assert.match(inLanguage(found!, 'en'), /the title of summary needs both ja and en/)
  })
})

describe('fill', () => {
  it('keeps the answer in the form, and makes nothing of a value of the wrong kind', () => {
    const filled = fill(sections, {
      summary: 42,
      changes: 'not a list',
      checks: [{ command: 'npm test', result: 'passed', detail: '12 tests' }],
      open: [1, 'b'],
      screens: [{ path: 'a.png', caption: 'The page' }],
    })
    assert.deepEqual(filled, [
      { title: sections[0].title, type: 'text', value: '' },
      { title: sections[1].title, type: 'files', value: [] },
      { title: sections[2].title, type: 'checks', value: [{ command: 'npm test', result: 'passed', detail: '12 tests' }] },
      { title: sections[3].title, attention: true, type: 'list', value: ['1', 'b'] },
      { title: sections[4].title, type: 'images', value: [{ path: 'a.png', caption: 'The page' }] },
    ])
  })

  it('makes what it can of an entry that lacks a part, and nothing of one that is no entry', () => {
    // As an agent that is not held to the form may answer.
    const filled = fill([sections[1], sections[2]], {
      changes: ['src/a.ts', { path: 'src/b.ts' }],
      checks: [{ command: 'npm test', result: 'passed' }, { result: 'fine', detail: { ja: '詳細', en: 'Detail' } }, null],
    })
    assert.deepEqual(
      filled.map(section => section.value),
      [
        [{ path: 'src/b.ts', change: '' }],
        [
          { command: 'npm test', result: 'passed', detail: '' },
          { command: '', result: 'passed', detail: { ja: '詳細', en: 'Detail' } },
        ],
      ],
    )
    assert.doesNotThrow(() => markdownOf(filled))
  })

  it('reads a result written in another word as what it plainly says, and one nobody can read as failed', () => {
    // A check that passed or could not be made counts as settled: a goal ends on such conditions, and a task is
    // merged on such checks. A word that says neither must not settle anything.
    const written = [
      'passed',
      'PASS',
      'Passed with warnings',
      'ok',
      'success',
      true,
      'failed',
      'FAIL',
      'error',
      'skipped',
      'n/a',
      'not run',
      'pending',
      'unknown',
      '',
      undefined,
      3,
    ]
    const [, , checks] = fill(sections.slice(0, 3), { checks: written.map((result, index) => ({ command: `check ${index}`, result })) })
    assert.deepEqual(
      (checks.value as { result: string }[]).map(entry => entry.result),
      [
        'passed',
        'passed',
        'passed',
        'passed',
        'passed',
        'passed',
        'failed',
        'failed',
        'failed',
        'skipped',
        'skipped',
        'skipped',
        'failed',
        'failed',
        'failed',
        'failed',
        'failed',
      ],
    )
  })

  it('reads what was written as an object of parts as text, the first part as what the others are about', () => {
    // As an agent that is not held to the form answered where a list of texts was asked for.
    const [open] = fill([sections[3]], {
      open: [
        { choice: 'The colour of step 6', reading: 'Teal, whatever the step.' },
        { ja: '色', en: 'Colour' },
        { title: 'Alone' },
        { a: 'One', b: 2, c: ['x'], d: null },
        {},
        null,
      ],
    })
    assert.deepEqual(open.value, ['The colour of step 6: Teal, whatever the step.', { ja: '色', en: 'Colour' }, 'Alone', 'One: 2 — ["x"]'])
    const [summary] = fill([sections[0]], { summary: { what: 'Large', why: 'Eighteen screens.' } })
    const [lines] = fill([sections[0]], { summary: ['One line.', 'Another.'] })
    assert.deepEqual([summary.value, lines.value], ['Large: Eighteen screens.', 'One line.\nAnother.'])
    // A check's command and a file's path are texts too.
    const [checks] = fill([sections[2]], { checks: [{ command: { run: 'npm test' }, result: 'passed' }] })
    assert.deepEqual(checks.value, [{ command: '{"run":"npm test"}', result: 'passed', detail: '' }])
  })

  it('makes what it can of a picture: its path as text, and no caption where none was given', () => {
    const [screens] = fill([sections[4]], { screens: [{ path: 7 }, { caption: 'The list.' }] })
    assert.deepEqual(screens, {
      title: sections[4].title,
      type: 'images',
      value: [
        { path: '7', caption: '' },
        { path: '', caption: 'The list.' },
      ],
    })
  })
})

describe('markdownOf', () => {
  it('writes every kind of section in English, the way a pull request shows it', () => {
    const report: Filled[] = [
      { title: { ja: '概要', en: 'Summary' }, type: 'text', value: { ja: '直した', en: 'Fixed it.' } },
      { title: 'Empty', type: 'list', value: [] },
      { title: 'Changes', type: 'files', value: [{ path: 'src/a.ts', change: 'Adds a check.' }] },
      { title: 'Checks', type: 'checks', value: [{ command: 'grep a|b', result: 'failed', detail: 'one\ntwo' }] },
      { title: 'Screens', type: 'images', value: [{ path: '.actor/shots/a.png', caption: 'The list.' }] },
      { title: 'Table', type: 'table', columns: ['Check', { ja: '原因', en: 'Cause' }], value: [['x|y', 'z']] },
    ]
    assert.equal(
      markdownOf(report),
      [
        '## Summary\n\nFixed it.',
        '## Empty\n\n—',
        '## Changes\n\n- `src/a.ts`: Adds a check.',
        '## Checks\n\n| Check | Result | Detail |\n| --- | --- | --- |\n| `grep a\\|b` | ❌ failed | one two |',
        '## Screens\n\n- The list.',
        '## Table\n\n| Check | Cause |\n| --- | --- |\n| x\\|y | z |',
      ].join('\n\n'),
    )
  })

  it('writes a dash for a text with nothing in it', () => {
    assert.equal(markdownOf([{ title: 'Summary', type: 'text', value: { ja: ' ', en: '  ' } }]), '## Summary\n\n—')
  })
})
