import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { END, GATE, SKIP, flowForms, flowProblem, following, gateInstructions, mayEnd, nextOf, skipInstructions } from '../../src/core/flow.ts'
import { inLanguage } from '../../src/core/i18n.ts'

const line = [
  { id: 'plan', title: { ja: '計画', en: 'Plan' } },
  { id: 'implement', title: { ja: '実装', en: 'Implement' } },
  { id: 'ready', title: { ja: '準備', en: 'Ready' }, skip: 'Only documents changed.' },
  { id: 'verify', title: { ja: '検証', en: 'Verify' }, gate: 'A schema changed.' },
]

describe('nextOf', () => {
  it('follows the line, and ends after the last stage', () => {
    assert.equal(nextOf(line, line[0], false), 'implement')
    assert.equal(nextOf(line, line[3], false), END)
  })

  it('goes past the next stage when it can be skipped and the stage before said so', () => {
    assert.equal(nextOf(line, line[1], true), 'verify')
    assert.equal(nextOf(line, line[1], false), 'ready')
  })

  it('does not skip a stage that has no condition, whatever was said', () => {
    assert.equal(nextOf(line, line[0], true), 'implement')
  })

  it('runs the stage after a skipped one, whatever its own condition says: nobody judged it', () => {
    const twice = [line[0], { id: 'a', title: 'A', skip: 'x' }, { id: 'b', title: 'B', skip: 'y' }]
    assert.equal(nextOf(twice, twice[0], true), 'b')
  })
})

describe('mayEnd', () => {
  it('is true for the last stage, and for the one before a stage that can be skipped at the end', () => {
    assert.equal(mayEnd(line, line[3]), true)
    assert.equal(mayEnd(line, line[2]), false)
    const tail = [line[0], { id: 'polish', title: 'Polish', skip: 'Nothing to polish.' }]
    assert.equal(mayEnd(tail, tail[0]), true)
  })

  it('is true for the last stage an agent runs: a check after it writes no pull request', () => {
    const checked = [line[0], line[1], { id: 'check', title: 'Check', check: {} }]
    assert.equal(mayEnd(checked, checked[1]), true)
    assert.equal(mayEnd(checked, checked[0]), false)
    const between = [line[1], { id: 'check', title: 'Check', check: {} }, line[3]]
    assert.equal(mayEnd(between, between[0]), false)
  })
})

describe('flowForms', () => {
  it('adds no part to the report form of a line without conditions', () => {
    assert.deepEqual(flowForms([line[0], line[1]]), {})
  })

  it('adds the part for skipping and the part for a gate where the line has them', () => {
    const forms = flowForms(line) as Record<string, { required: string[] }>
    assert.deepEqual(Object.keys(forms), [SKIP, GATE])
    assert.deepEqual(forms[SKIP].required, ['skip', 'reason'])
    assert.deepEqual(forms[GATE].required, ['open', 'reason'])
  })
})

describe('the instructions a stage gets', () => {
  it('tells the stage before a skippable one what the condition is', () => {
    assert.match(skipInstructions(line, line[1]) ?? '', /"Ready", is skipped when this holds:\n\nOnly documents changed\./)
    assert.equal(skipInstructions(line, line[0]), undefined)
  })

  it('tells a stage with a gate when the operator has to look', () => {
    assert.match(gateInstructions(line[3]) ?? '', /A schema changed\./)
    assert.equal(gateInstructions(line[0]), undefined)
  })
})

describe('flowProblem', () => {
  it('accepts a line whose conditions can be judged', () => {
    assert.equal(flowProblem(line), undefined)
  })

  it('refuses a skip on the first stage: no stage before it can judge it', () => {
    const problem = flowProblem([{ id: 'a', title: { ja: 'あ', en: 'A' }, skip: 'x' }])
    assert.match(inLanguage(problem!, 'en'), /The first workflow, "A", cannot have `skip`/)
  })

  it('refuses a condition a check would have to judge: its own gate, and the skip of the stage after it', () => {
    const check = { id: 'check', title: { ja: '検査', en: 'Check' }, check: {} }
    assert.equal(flowProblem([line[0], check, line[1]]), undefined)
    assert.match(inLanguage(flowProblem([line[0], { ...check, gate: 'Always.' }])!, 'en'), /"Check" is a check actor runs itself and cannot have `gate`/)
    assert.match(inLanguage(flowProblem([line[0], check, line[2]])!, 'en'), /Nobody judges the `skip` of "Ready"/)
    // A check may be passed over itself: the agent before it judges that.
    assert.equal(flowProblem([line[0], { ...check, skip: 'Only documents changed.' }, line[1]]), undefined)
  })

  it('refuses a condition longer than 500 characters', () => {
    const problem = flowProblem([line[0], { id: 'b', title: 'B', gate: 'x'.repeat(501) }])
    assert.match(inLanguage(problem!, 'en'), /The gate of "B" is too long/)
  })

  it('takes either condition at 500 characters, and a skip no longer than that', () => {
    assert.equal(flowProblem([line[0], { id: 'b', title: 'B', skip: 'x'.repeat(500), gate: 'y'.repeat(500) }]), undefined)
    const problem = flowProblem([line[0], { id: 'b', title: 'B', skip: 'x'.repeat(501) }])
    assert.match(inLanguage(problem!, 'en'), /The skip of "B" is too long/)
  })
})

describe('following', () => {
  it('is the stage after this one in the line, and none after the last', () => {
    assert.equal(following(line, line[0]), line[1])
    assert.equal(following(line, line[3]), undefined)
  })
})
