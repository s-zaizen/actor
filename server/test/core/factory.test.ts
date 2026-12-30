import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import {
  branchRuleOf,
  factoryProblem,
  forRepository,
  labelOf,
  parseFactory,
  parseGithub,
  PR_LABEL,
  repositoryOf,
  stagesOf,
  templateOf,
  titleRuleOf,
} from '../../src/core/factory.ts'
import { GATE, SKIP } from '../../src/core/flow.ts'
import { inLanguage } from '../../src/core/i18n.ts'
import { ROOT } from '../../src/core/paths.ts'
import { DEFAULT_BRANCH_RULE, DEFAULT_TEMPLATE, DEFAULT_TITLE_RULE, PULL_REQUEST } from '../../src/core/template.ts'

/** The definition a new installation starts from. */
const shipped = () => readFileSync(join(ROOT, 'factory.yaml'), 'utf8')

/** A definition with one repository and the given stages written inline. */
const define = (stages: string, repositories = 'app:\n    github: owner/app') => `repositories:\n  ${repositories}\nstages:\n${stages}`

const stage = (id: string, extra = '') => `  - id: ${id}\n    title: { ja: ${id}, en: ${id} }\n    instructions: Do ${id}.\n${extra}`

const problemOf = (text: string) => {
  const problem = factoryProblem(parseFactory(text))
  return problem && inLanguage(problem, 'en')
}

describe('the shipped definition', () => {
  it("reads, with each stage's instructions taken from its file", () => {
    const factory = parseFactory(shipped())
    // From the request to the pull request: the triage before the work, and the preparation of the pull request after it.
    assert.deepEqual(
      factory.stages.map(entry => entry.id),
      ['triage', 'plan', 'implement', 'verify', 'ready'],
    )
    assert.equal(factory.stages[0].prompt, readFileSync(join(ROOT, 'stages/triage.md'), 'utf8'))
    // The first stage starts the conversation: it holds what every stage is told, and the request.
    assert.match(factory.stages[0].prompt, /# How to work in every stage/)
    assert.match(factory.stages[0].prompt, /\{\{task\}\}/)
    assert.ok(factory.stages.slice(1).every(entry => !entry.prompt.includes('{{task}}')))
    assert.ok(factory.stages.every(entry => entry.report?.length && entry.log?.length))
    assert.equal(factory.repositories.app.github, 'owner/app')
  })

  it('has nothing wrong with it', () => {
    assert.equal(problemOf(shipped()), undefined)
  })
})

describe('parseFactory', () => {
  it('needs repositories and at least one stage', () => {
    assert.throws(() => parseFactory('repositories: {}\nstages: []\n'), /needs `repositories`/)
    assert.throws(() => parseFactory('stages:\n  - id: a\n'), /needs `repositories`/)
  })

  it("reads a stage's instructions only from a file of this installation", () => {
    assert.throws(() => parseFactory(define('  - id: a\n    title: A\n    prompt: ../../etc/passwd\n')), /must name a file under/)
    assert.throws(() => parseFactory(define('  - id: a\n    title: A\n')), /needs `instructions`/)
    // `instructions:` with nothing after it is none, and not the word "null".
    assert.throws(() => parseFactory(define('  - id: a\n    title: A\n    instructions:\n')), /needs `instructions`/)
    // Nor from what the installation keeps to itself.
    for (const kept of ['data/secrets.json', 'data/join-token', '.env', '.git/config'])
      assert.throws(() => parseFactory(define(`  - id: a\n    title: A\n    prompt: ${kept}\n`)), /cannot name a file of actor's data, or a hidden one/, kept)
  })

  it('refuses a word where on or off is meant, which YAML does not read as true or false', () => {
    assert.throws(() => parseFactory(`${define(stage('a'))}gates: off\n`), /`gates` is true or false/)
    assert.throws(() => parseFactory(`${define(stage('a'))}improve:\n  auto: off\n`), /`improve.auto` is true or false/)
    // A definition from before a goal was always carried through by the factory said whether, how far, and what was left to a person: that is passed over.
    assert.deepEqual(
      parseFactory(
        `${define(stage('a'))}automatic:\n  on: true\n  reach: pr\n  measure: confirm\n  hand_over: { migrations: true, diff_lines: 800 }\n  limits: { parallel: 5 }\n`,
      ).automatic,
      {
        limits: { parallel: 5 },
      },
    )
    assert.equal(parseFactory(`${define(stage('a'))}gates: false\nimprove:\n  auto: false\n`).gates, false)
  })

  it("keeps a stage's model, effort and conditions, trimmed, and drops empty ones", () => {
    const factory = parseFactory(define(stage('a') + stage('b', '    model: " sonnet "\n    effort: high\n    skip: "  "\n    gate: " Schema changed. "\n')))
    assert.deepEqual(
      { model: factory.stages[1].model, effort: factory.stages[1].effort, skip: factory.stages[1].skip, gate: factory.stages[1].gate },
      { model: 'sonnet', effort: 'high', skip: undefined, gate: 'Schema changed.' },
    )
  })

  it('reads a stage actor runs itself without instructions, with its settings, and drops what only an agent has', () => {
    const check = (written: string) => parseFactory(define(stage('a') + `  - id: check\n    title: { ja: 検査, en: Check }\n${written}`)).stages[1]
    assert.deepEqual(check('    check: true\n'), { id: 'check', title: { ja: '検査', en: 'Check' }, prompt: '', check: {} })
    assert.deepEqual(check('    check: { retries: 1, minutes: 20 }\n    model: sonnet\n    skip: Only documents changed.\n'), {
      id: 'check',
      title: { ja: '検査', en: 'Check' },
      prompt: '',
      check: { retries: 1, minutes: 20 },
      skip: 'Only documents changed.',
    })
    // `check: false` is a stage like any other, which needs its instructions.
    assert.throws(() => check('    check: false\n'), /stage check needs `instructions`/)
  })

  it('reads a report section as written, attention only when it is true', () => {
    const factory = parseFactory(define(stage('a', '    report:\n      - { key: summary, title: { ja: 概要, en: Summary }, type: text, attention: yes }\n')))
    assert.deepEqual(factory.stages[0].report, [{ key: 'summary', title: { ja: '概要', en: 'Summary' }, type: 'text' }])
  })

  it('reads pr_label false as no label, and the badge by default', () => {
    const factory = parseFactory(define(stage('a'), 'app:\n    github: owner/app\n    pr_label: false\n  docs:\n    github: owner/docs'))
    assert.equal(labelOf(factory.repositories.app), undefined)
    assert.equal(labelOf(factory.repositories.docs), PR_LABEL)
  })

  it("reads the agent, and a repository's base and rules for its pull requests, trimmed", () => {
    const factory = parseFactory(
      [
        'repositories:',
        '  app:',
        '    github: owner/app',
        '    base: develop',
        '    pr_title: "  Start with the ticket.  "',
        '    pr_branch: " Name it feat/<ticket>. "',
        '    pr_label: " Made by actor "',
        'agent:',
        '  model: opus',
        '  effort: high',
        '  subagents: haiku',
        'stages:',
        stage('a'),
      ].join('\n'),
    )
    assert.deepEqual(factory.agent, { model: 'opus', effort: 'high', subagents: 'haiku' })
    assert.deepEqual(factory.repositories.app, {
      github: 'owner/app',
      base: 'develop',
      pr_title: 'Start with the ticket.',
      pr_branch: 'Name it feat/<ticket>.',
      pr_label: 'Made by actor',
    })
    assert.equal(labelOf(factory.repositories.app), 'Made by actor')
  })
})

describe('factoryProblem', () => {
  it('holds a check to an agent before it and to numbers it can use', () => {
    const check = (settings = 'true') => `  - id: check\n    title: { ja: 検査, en: Check }\n    check: ${settings}\n`
    assert.equal(problemOf(define(stage('a') + check())), undefined)
    assert.match(problemOf(define(check() + stage('a'))) ?? '', /cannot come first/)
    assert.match(problemOf(define(stage('a') + check('{ retries: 1.5 }'))) ?? '', /sends a task back a whole number of times, from 0 to 20/)
    assert.match(problemOf(define(stage('a') + check('{ minutes: 0 }'))) ?? '', /may take a whole number of minutes, from 1 to 720/)
    assert.equal(problemOf(define(stage('a') + check('{ retries: 0, minutes: 720 }'))), undefined)
  })

  it('names what is wrong with a definition', () => {
    const cases: [string, RegExp][] = [
      [define(stage('a'), 'my app:\n    github: owner/app'), /characters that cannot be used/],
      [define(stage('a'), 'app:\n    github: not-a-repo'), /enter GitHub as owner\/repo/],
      // A name of dots alone would be a folder above where the repository's files are kept.
      [define(stage('a'), 'app:\n    github: ../secrets'), /enter GitHub as owner\/repo/],
      [define(stage('a'), 'app:\n    github: owner/..'), /enter GitHub as owner\/repo/],
      [define(stage('a'), '"..":\n    github: owner/app'), /characters that cannot be used/],
      [define(stage('a') + stage('a')), /"a" is used twice/],
      [define(stage('review')), /"review" cannot be used/],
      [define(stage('Plan')), /"Plan" cannot be used/],
      // A plain string is the same name in every language; a map has to name both.
      [define('  - id: a\n    title: { en: A }\n    instructions: x\n'), /needs both ja and en/],
      [define(stage('a', '    model: "two words"\n')), /cannot have spaces/],
      [define(stage('a', '    effort: extreme\n')), /effort of "a" is one of/],
      [define(stage('a', '    skip: Never.\n')), /cannot have `skip`/],
      [define(stage('a'), 'app:\n    github: owner/app\n    stages: [missing]'), /the factory has no workflow "missing"/],
      [define(stage('a', '    report:\n      - { key: Bad, title: { ja: x, en: x }, type: text }\n')), /the key "Bad" cannot be used/],
      [define(stage('a', '    log:\n      - { key: step, title: { ja: 手順 } }\n')), /needs both ja and en/],
    ]
    for (const [text, expected] of cases) assert.match(problemOf(text) ?? 'nothing wrong', expected, text)
  })

  it("names what is wrong with the agent, a repository's settings, or a repository's own line of stages", () => {
    const withAgent = (agent: string) => `repositories:\n  app:\n    github: owner/app\nagent:\n  ${agent}\nstages:\n${stage('a')}`
    const withRepository = (settings: string) => define(stage('a'), `app:\n    github: owner/app\n    ${settings}`)
    const cases: [string, RegExp][] = [
      [`repositories: {}\nstages:\n${stage('a')}`, /At least one repository is needed/],
      [withAgent('model: "claude opus"'), /A model name cannot have spaces/],
      [withAgent('subagents: "claude haiku"'), /The subagents' model name cannot have spaces/],
      [withAgent('effort: extreme'), /effort is one of low, medium, high, xhigh, max/],
      [withRepository('base: "main branch"'), /app: the base branch's name has characters that cannot be used/],
      [withRepository('pr_label: "Made\\nby actor"'), /app: a pull request's label is one line of at most 200 characters/],
      [withRepository(`pr_title: ${'x'.repeat(4001)}`), /app: the rule for pull request titles is too long/],
      [withRepository(`pr_branch: ${'x'.repeat(4001)}`), /app: the rule for branch names is too long/],
      [withRepository('pr_template: "## Summary\\n\\nWrite a summary."'), /app: The pull request template has no place to write in/],
      [
        withRepository('stages:\n      - id: Ready\n        title: Ready\n        instructions: Run the checks.'),
        /app: The workflow ID "Ready" cannot be used/,
      ],
    ]
    for (const [text, expected] of cases) assert.match(problemOf(text) ?? 'nothing wrong', expected, text)
  })

  it('refuses a stage named like a part actor adds to the report form', () => {
    // Each stage's form is a part of the report form named by the stage's ID, beside these.
    for (const id of [PULL_REQUEST, SKIP, GATE]) assert.match(problemOf(define(stage(id))) ?? 'nothing wrong', new RegExp(`"${id}" cannot be used`), id)
  })
})

describe("a repository's own line of stages", () => {
  const text = define(
    stage('plan') + stage('implement'),
    'app:\n    github: owner/app\n    stages:\n      - plan\n      - id: ready\n        title: { ja: 準備, en: Ready }\n        instructions: Run the checks.\n  docs:\n    github: owner/docs',
  )

  it("mixes the factory's stages, by ID, with stages written out in full", () => {
    const factory = parseFactory(text)
    assert.deepEqual(
      stagesOf(factory, 'app').map(entry => entry.id),
      ['plan', 'ready'],
    )
    assert.deepEqual(
      stagesOf(factory, 'docs').map(entry => entry.id),
      ['plan', 'implement'],
    )
    assert.deepEqual(
      forRepository(factory, 'app').stages.map(entry => entry.id),
      ['plan', 'ready'],
    )
    assert.equal(problemOf(text), undefined)
  })
})

describe('repositoryOf', () => {
  const factory = parseFactory(define(stage('plan'), 'app:\n    github: owner/app'))

  it('finds a repository by the name the definition gives it', () => {
    assert.equal(repositoryOf(factory, 'app')?.github, 'owner/app')
    assert.equal(repositoryOf(factory, 'docs'), undefined)
  })

  it('finds none under a name the definition does not have, though every object has something under it', () => {
    for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.equal(repositoryOf(factory, name), undefined, name)
  })
})

describe('parseGithub', () => {
  it('reads owner/repo out of what an operator pastes', () => {
    for (const input of [
      'owner/repo',
      'https://github.com/owner/repo',
      'https://www.github.com/owner/repo.git',
      'git@github.com:owner/repo.git',
      'ssh://git@github.com/owner/repo',
      'https://github.com/owner/repo/tree/main/src',
      // As people write it, without the https://.
      'github.com/owner/repo',
      'www.github.com/owner/repo.git',
    ]) {
      assert.equal(parseGithub(input), 'owner/repo', input)
    }
    assert.equal(parseGithub('not a repository'), undefined)
    for (const dots of ['https://github.com/../secrets', 'owner/..', './repo']) assert.equal(parseGithub(dots), undefined, dots)
  })
})

describe("a repository's template and rules for its pull requests", () => {
  it("are its own where it has them, else actor's", () => {
    const own = { github: 'owner/app', pr_template: '## Why\n\n<!-- why -->\n', pr_title: 'Start with the ticket.', pr_branch: 'Name it feat/<ticket>.' }
    assert.deepEqual([templateOf(own), titleRuleOf(own), branchRuleOf(own)], [own.pr_template, own.pr_title, own.pr_branch])
    assert.deepEqual(
      [templateOf({ github: 'owner/app' }), titleRuleOf(undefined), branchRuleOf(undefined)],
      [DEFAULT_TEMPLATE, DEFAULT_TITLE_RULE, DEFAULT_BRANCH_RULE],
    )
  })
})
