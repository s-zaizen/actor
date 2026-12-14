import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { complete, each, fromColumn, inLanguage, mapped, Problem, readLocalized, said, stacked, toColumn } from '../../src/core/i18n.ts'
import { logInstructions, logProblem } from '../../src/core/log.ts'

describe('a localized text', () => {
  it('is one text for every language, or a text per language', () => {
    assert.equal(inLanguage('npm test', 'ja'), 'npm test')
    assert.equal(inLanguage({ ja: '止めました。', en: 'Stopped.' }, 'en'), 'Stopped.')
    assert.deepEqual(
      each(language => `${language}!`),
      { ja: 'ja!', en: 'en!' },
    )
  })

  it('goes into a text column and comes back the same', () => {
    const text = { ja: '失敗', en: 'Failed' }
    assert.equal(toColumn('plain'), 'plain')
    assert.deepEqual(fromColumn(toColumn(text)), text)
    // A message that merely looks like JSON stays what it is.
    assert.equal(fromColumn('{"ja": broken'), '{"ja": broken')
    assert.equal(fromColumn('{"other":1}'), '{"other":1}')
  })

  it('is changed and stacked the same way in every language', () => {
    assert.deepEqual(
      mapped({ ja: ' あ\nい', en: ' a\nb' }, text => text.trim().split('\n')[0]),
      { ja: 'あ', en: 'a' },
    )
    assert.equal(stacked('a', 'b'), 'a\nb')
    assert.deepEqual(stacked({ ja: 'あ', en: 'a' }, 'b'), { ja: 'あ\nb', en: 'a\nb' })
  })

  it('is read from what a definition writes, and is complete only when it says something in each language', () => {
    assert.equal(readLocalized('Plan'), 'Plan')
    assert.equal(readLocalized(undefined), '')
    assert.deepEqual(readLocalized({ ja: ' 計画 ', en: 7 }), { ja: '計画', en: '7' })
    assert.equal(complete('Plan'), true)
    assert.equal(complete({ ja: '計画', en: ' ' }), false)
  })

  it('reads a language a map leaves out as an empty text, so the text is not complete', () => {
    const text = readLocalized({ en: 'Plan' })
    assert.deepEqual(text, { ja: '', en: 'Plan' })
    assert.equal(complete(text), false)
  })
})

describe('an error the operator reads', () => {
  it('keeps its translations and has the English as its message', () => {
    const problem = new Problem({ ja: '止めました。', en: 'Stopped.' })
    assert.equal(problem.message, 'Stopped.')
    assert.deepEqual(said(problem), { ja: '止めました。', en: 'Stopped.' })
    assert.equal(said(new Error('plain')), 'plain')
    assert.equal(said('thrown text'), 'thrown text')
  })
})

describe("a stage's running record", () => {
  const lines = [
    { key: 'step', title: { ja: '手順', en: 'Step' }, description: 'What you do next.' },
    { key: 'found', title: { ja: '分かったこと', en: 'Found' } },
  ]

  it('is described to Claude Code as tagged lines, the first of which opens a step', () => {
    const told = logInstructions(lines)
    assert.match(told, /- `\[step\] …` Step: What you do next\./)
    assert.match(told, /A `\[step\]` line opens a step.*`\[found\]` belongs to the step it follows/s)
  })

  it('refuses kinds of lines that cannot be told apart', () => {
    assert.equal(logProblem('Plan', lines), undefined)
    assert.match(inLanguage(logProblem('Plan', [lines[0], lines[0]])!, 'en'), /The log of "Plan": the key "step" is used twice/)
    assert.match(inLanguage(logProblem('Plan', [{ key: 'Step', title: 'x' }])!, 'en'), /cannot be used/)
  })

  it('says nothing of other kinds where there is only the one that opens a step, and speaks of several in the plural', () => {
    const one = logInstructions([lines[0]])
    assert.match(one, /A `\[step\]` line opens a step, and the page shows everything you do until the next one under it\. Write these lines/)
    assert.doesNotMatch(one, /Close every step/)
    const three = logInstructions([...lines, { key: 'risk', title: { ja: '懸念', en: 'Risk' } }])
    assert.match(three, /`\[found\]` and `\[risk\]` belong to the step they follow\. Close every step that way/)
  })
})
