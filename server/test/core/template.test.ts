import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { DEFAULT_BRANCH_RULE, DEFAULT_TEMPLATE, branchName, fillTemplate, templateProblem, templateSchema } from '../../src/core/template.ts'

/** The keys of the template's blanks, in the order the report form lists them. */
const keysOf = (template: string) =>
  Object.keys((templateSchema(template, 'rule') as { properties: Record<string, unknown> }).properties).filter(key => key !== 'title' && key !== 'branch')

describe('templateProblem', () => {
  it("takes actor's own template", () => {
    assert.equal(templateProblem(DEFAULT_TEMPLATE), undefined)
  })

  it('refuses a template with no place to write in', () => {
    assert.ok(templateProblem('## Summary\n\nWrite a summary.\n'))
  })

  it('refuses a template longer than 20,000 characters', () => {
    assert.ok(templateProblem(`<!-- x -->${'a'.repeat(20_000)}`))
  })
})

describe('templateSchema', () => {
  it('asks for the title, the branch and one field per blank', () => {
    const schema = templateSchema(DEFAULT_TEMPLATE, 'Short.') as { required: string[]; properties: Record<string, { type: string; description: string }> }
    assert.deepEqual(schema.required, ['title', 'branch', 'blank_1', 'blank_2', 'blank_3', 'blank_4'])
    assert.match(schema.properties.title.description, /Short\./)
    assert.match(schema.properties.blank_1.description, /under the heading "Summary"/)
  })

  it('makes a checkbox a boolean and an inline comment a one-line text', () => {
    const schema = templateSchema('Fixes #<!-- issue number -->\n\n- [ ] Tests pass\n', 'rule') as {
      properties: Record<string, { type: string; description: string }>
    }
    assert.equal(schema.properties.blank_1.type, 'string')
    assert.match(schema.properties.blank_1.description, /in the line "Fixes #___"/)
    assert.equal(schema.properties.check_2.type, 'boolean')
    assert.match(schema.properties.check_2.description, /"Tests pass"/)
  })

  it('gives a heading with nothing under it a blank of its own', () => {
    assert.deepEqual(keysOf('## Why\n\n## How\n\n<!-- how -->\n'), ['blank_1', 'blank_2'])
    // A heading followed by a deeper one is not empty: the deeper one is part of it.
    assert.deepEqual(keysOf('## Parts\n\n### One\n\n<!-- one -->\n'), ['blank_1'])
  })

  it("asks for a branch named to the repository's rule, else to what the repository's own guides say", () => {
    const branch = (rule?: string) =>
      (templateSchema(DEFAULT_TEMPLATE, 'Short.', rule) as { properties: Record<string, { description: string }> }).properties.branch.description
    assert.ok(branch('Name it feat/<ticket>.').endsWith('The rule for it:\nName it feat/<ticket>.'))
    assert.ok(branch().endsWith(`The rule for it:\n${DEFAULT_BRANCH_RULE}`))
  })
})

describe('fillTemplate', () => {
  it('puts the answers in place of the comments and keeps every line of the template', () => {
    const filled = fillTemplate(DEFAULT_TEMPLATE, {
      title: '  Fix the total  ',
      branch: 'fix/total',
      blank_1: 'It was wrong.',
      blank_2: '- `src/total.ts`',
      blank_3: 'Unit tests pass.',
      blank_4: 'None.',
    })
    assert.equal(filled.title, 'Fix the total')
    assert.equal(filled.branch, 'fix/total')
    assert.equal(
      filled.body,
      '## Summary\n\nIt was wrong.\n\n## Changes\n\n- `src/total.ts`\n\n## Verification\n\nUnit tests pass.\n\n## Notes for the reviewer\n\nNone.',
    )
  })

  it('drops the line of an inline blank left empty, and ticks only what is true', () => {
    const template = 'Fixes #<!-- issue -->\nCloses #<!-- other -->\n\n- [ ] Tests pass\n- [ ] Docs updated\n'
    const filled = fillTemplate(template, { title: 't', branch: '', blank_1: '12', blank_2: '', check_3: true, check_4: 'yes' })
    assert.equal(filled.body, 'Fixes #12\n\n- [x] Tests pass\n- [ ] Docs updated')
    assert.equal(filled.branch, undefined)
  })

  it('keeps an answer from adding headings or comments to the outline', () => {
    const filled = fillTemplate('## Summary\n\n<!-- summary -->\n', { title: 't', branch: '', blank_1: '# Big\nText <!-- hidden -->' })
    assert.equal(filled.body, '## Summary\n\n**Big**\nText')
  })

  it('closes up the space an empty block leaves', () => {
    const filled = fillTemplate('## A\n\n<!-- a -->\n\n## B\n\n<!-- b -->\n', { title: 't', branch: '', blank_1: '', blank_2: 'b' })
    assert.equal(filled.body, '## A\n\n## B\n\nb')
  })

  it('reads a template with Windows line ends', () => {
    const filled = fillTemplate('## A\r\n\r\n<!-- a -->\r\n', { title: 't', branch: '', blank_1: 'x' })
    assert.equal(filled.body, '## A\n\nx')
  })

  it('writes the title on one line, which is also the first line of the commit', () => {
    assert.equal(
      fillTemplate('## A\n\n<!-- a -->\n', { title: 'Fix the total\non  the invoice\n', branch: '', blank_1: 'x' }).title,
      'Fix the total on the invoice',
    )
  })
})

describe('branchName', () => {
  it('takes a name git and GitHub accept', () => {
    for (const name of ['fix/wrong-total', 'feat/a.b_c', 'x']) assert.equal(branchName(name), name)
    assert.equal(branchName('  fix/a  '), 'fix/a')
  })

  it('refuses what is not one, rather than repair it', () => {
    for (const name of ['', 'Fix/Upper', '-lead', 'a..b', 'a//b', 'a/', 'a.', 'a.lock', 'a/.b', `a${'b'.repeat(60)}`, 'with space', 42]) {
      assert.equal(branchName(name), undefined, String(name))
    }
  })
})
