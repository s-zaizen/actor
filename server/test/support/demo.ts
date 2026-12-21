import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { Factory, WHOLE, shippedFor } from './factory.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * A factory to look at. `npm run demo` starts one with the stand-ins of the tests (`factory.ts`), gives it tasks in
 * the states a real one has, and prints its address: for work on the page without Docker or a Claude token.
 * Everything it keeps is in the system's temporary folder, and goes when it is stopped.
 */

/** The port the page's development server looks for the API on; another one when a real actor has it. */
const taken = (port: number) =>
  new Promise<boolean>(resolve => {
    const probe = createServer()
    probe.once('error', () => resolve(true))
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(false)))
  })

const both = (ja: string, en: string) => ({ ja, en })

/** A picture of one pixel, for a stage that shows a screen. */
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const greet = (text: string) => `export const greet = name => \`${text}\`\n`

/** A stage as Claude Code would go through it: a few steps said, a few tools called. */
const worked = (file: string) => ({
  say: [`[step] Read ${file}`, '[found] It is a module of one function.'],
  tools: [
    { name: 'Read', input: { file_path: `/workspaces/app/${file}` }, result: '     1\texport const greet = name => `Hello, ${name}`' },
    { name: 'Bash', input: { command: 'node --test', description: 'Run the tests' }, result: '# tests 3\n# pass 3\n# fail 0' },
  ],
})

const factory = await Factory.start({
  repositories: {
    'acme/app': { 'README.md': '# app\n\nA greeting.\n', 'greet.js': greet('Hello, ${name}'), 'package.json': '{ "name": "app", "type": "module" }\n' },
    'acme/skills': { 'writing/SKILL.md': '---\nname: writing\ndescription: Write plainly.\n---\n\nSay it in plain words.\n' },
  },
  // The line as it is shipped, from the triage to the code review.
  // An approved change is judged after two tasks, so that one judged and one still measured show.
  definition: `${shippedFor({ app: 'acme/app', skills: 'acme/skills' }, WHOLE)}improve:\n  effect: { after: 2 }\n`,
  port: (await taken(12000)) || (await taken(12001)) ? undefined : 12000,
})
const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
const reviewed = async (request: string, more: { hold?: string } = {}) => {
  const task = await factory.request('app', request, more)
  return factory.until(task.id, found => found.status === 'review' || found.status === 'failed')
}

console.log('Starting a factory to look at…')

// What the settings page has to show: a recipe with a value that is not set, a variable, a skill.
await post('/api/recipes/app', {
  checks: ['node --test'],
  secrets: [{ name: 'GREETING_API_KEY', description: 'Greets through the greeting service', required: false }],
  known: [{ command: 'node --test', failure: '1 of 3 tests fails.', cause: 'Node.js 20 has no test.mock.timers.', commit: '0f3c2a9e1b7d' }],
  notes: 'A plain Node.js module.',
})
await post('/api/repositories/app/env', { name: 'REGION', value: 'tokyo' })
await post('/api/skills', { github: 'acme/skills', sha: factory.remote('acme/skills').head(), path: 'writing' })

// A task that went all the way: its pull request is open.
factory.claude([
  {
    stage: 'plan',
    cost: 0.31,
    ...worked('greet.js'),
    answer: {
      plan: {
        approach: 'Add the mark in greet.js, where the greeting is made.',
        changes: [{ path: 'greet.js', change: 'The greeting ends with an exclamation mark.' }],
        checks: ['node --test'],
      },
    },
  },
  { stage: 'implement', cost: 0.42, ...worked('greet.js'), write: { 'greet.js': greet('Hello, ${name}!') } },
  {
    stage: 'verify',
    cost: 0.18,
    ...worked('greet.js'),
    write: { '.actor/shots/greeting.png': `base64:${PNG}` },
    answer: {
      verify: {
        summary: 'The greeting ends with an exclamation mark.',
        // A list long enough for the page to hold some of it back.
        changes: [
          'greet.js: the greeting ends with an exclamation mark.',
          ...Array.from({ length: 9 }, (_, index) => `docs/page-${index + 1}.md: the example greets with the mark, as \`greet\` now does.`),
        ],
        checks: [
          { command: 'node --test', result: 'passed', detail: '3 tests' },
          { command: 'npm run lint', result: 'skipped', detail: 'The project has no lint script.' },
        ],
        screens: [{ path: '.actor/shots/greeting.png', caption: 'The greeting as the page shows it.' }],
        not_verified: ['How the greeting looks in a browser older than two years.'],
      },
      pull_request: {
        title: 'Add an exclamation mark to the greeting',
        blank_1: 'The greeting ends with an exclamation mark.',
        blank_2: '- `greet.js`',
        blank_3: '`node --test`: 3 tests pass.',
        blank_4: 'None.',
      },
    },
  },
])
const published = await reviewed('Add an exclamation mark to the greeting.\n\nOnly in greet.js.')
await factory.act(published, 'approve')
await factory.until(published.id, 'done')

// One that waits for review after being sent back once.
factory.claude([
  { stage: 'plan', cost: 0.28, ...worked('greet.js') },
  {
    stage: 'implement',
    cost: 0.37,
    ...worked('greet.js'),
    write: { 'greet.js': greet('こんにちは、${name}') },
  },
  {
    stage: 'verify',
    cost: 0.12,
    answer: {
      verify: {
        summary: 'The greeting is in Japanese.',
        checks: [{ command: 'node --test', result: 'failed', detail: '1 of 3 tests fails: it expects the English greeting.' }],
      },
    },
  },
])
const waiting = await reviewed('Greet in Japanese.')
await factory.act(waiting, 'message', { text: 'Keep the English greeting as well.' })
await factory.until(waiting.id, 'review')

// One held after its plan: the stage found its gate open.
factory.claude([
  { stage: 'plan', cost: 0.22, ...worked('greet.js'), answer: { gate: { open: true, reason: 'Renaming greet changes what other packages import.' } } },
])
await reviewed('Rename greet to hello.')

// What Self Improvement proposes. The factory asks by itself once three tasks were sent back, failed or discarded,
// which the discarded one below makes: from there on the stand-in has this answer. Each proposal names the figure
// it should lower.
const change = (
  title: [string, string],
  problem: [string, string],
  said: [string, string],
  expected: [string, string],
  stage: [string, string, string],
  measure: object,
) => ({
  title: both(...title),
  problem: both(...problem),
  change: both(...said),
  expected: both(...expected),
  tasks: [published.id],
  edits: [{ old: `title:\n      ja: ${stage[0]}\n      en: ${stage[1]}\n`, new: `title:\n      ja: ${stage[0]}\n      en: ${stage[2]}\n` }],
  measure,
})
const proposes = {
  prompt: 'to propose changes to its definition',
  answer: {
    proposals: [
      change(
        ['検証で lint も走らせる', 'Run the lint in verify too'],
        ['lint が 1 件のタスクで飛ばされました。', 'The lint was skipped in one task.'],
        ['検証の指示に lint を足します。', 'Adds the lint to the instructions of verify.'],
        ['飛ばされる検査が減り、差し戻しが減ります。', 'Fewer checks are skipped, and fewer tasks sent back.'],
        ['検証', 'Verify', 'Verify and lint'],
        { metric: 'sent_back', stage: '' },
      ),
      change(
        ['計画は触るファイルを先に挙げる', 'Name the files in the plan first'],
        ['計画が広く読みすぎて、1 回 $0.31 かかりました。', 'The plan read too widely: $0.31 a run.'],
        ['計画の指示に、触るファイルを先に挙げる一文を足します。', 'Adds a sentence to the plan: name the files it will touch first.'],
        ['計画 1 回の費用が下がります。', 'One run of the plan costs less.'],
        ['計画', 'Plan', 'Plan the files'],
        { metric: 'stage_cost', stage: 'plan' },
      ),
      change(
        ['検証は変えたファイルのテストから回す', 'Verify the changed files first'],
        ['検証が毎回すべてのテストを回しています。', 'Verify runs every test each time.'],
        ['実装の終わりに、変えたファイルを検証へ渡す一文を足します。', 'Adds a sentence to implement: hand the changed files to verify.'],
        ['検証 1 回の費用が下がります。', 'One run of verify costs less.'],
        ['実装', 'Implement', 'Implement and hand over'],
        { metric: 'stage_cost', stage: 'verify' },
      ),
    ],
    note: both('5 件のタスクを読みました。', 'Read five tasks.'),
  },
}
// How the factory judges an approved change once two tasks have come after it.
const judges = {
  prompt: 'You are judging whether a change',
  answer: {
    verdict: 'unchanged',
    finding: both('承認後の 2 件でも、計画は読むファイルを絞っていませんでした。', 'In both tasks after the approval the plan read as widely as before.'),
  },
}

// One that failed, one that was discarded.
factory.claude([
  { stage: 'plan', cost: 0.3, ...worked('greet.js') },
  { stage: 'implement', error: 'API Error: 529 Overloaded', times: 1 },
])
await reviewed('Remove the greeting.')
factory.claude([proposes, { stage: 'plan', cost: 0.27, ...worked('greet.js') }, { stage: 'verify', cost: 0.16 }])
const discarded = await reviewed('Add a farewell.')
await factory.act(discarded, 'discard')

// The factory's own look has made its proposals. Two are approved: their effect is watched from here on.
const proposed = await factory.eventually(async () => {
  const { look, proposals } = (await factory.api('/api/improvements')).body
  return look && !look.running && proposals.length === 3 ? (proposals as { id: string; title: { en: string } }[]) : undefined
}, 'the look to end')
for (const title of ['Name the files in the plan first', 'Verify the changed files first'])
  await post(`/api/improvements/${proposed.find(entry => entry.title.en === title)!.id}/approve`)

// Two tasks after the approval: one that runs through, and one that is at work for as long as this runs. With
// them the change to the plan has its two tasks and is judged; the change to verify has one, and is still measured.
factory.claude([
  judges,
  { stage: 'plan', cost: 0.27, ...worked('greet.js') },
  { stage: 'implement', cost: 0.2, ...worked('greet.js'), write: { 'greet.js': greet('Hello, ${name}.') } },
  { stage: 'verify', cost: 0.08 },
])
await reviewed('End the greeting with a full stop.')
factory.claude([judges, { stage: 'plan', cost: 0.3, ...worked('greet.js') }, { stage: 'implement', hold: 'never', ...worked('greet.js') }])
const working: Task = await factory.request('app', 'Add a test for the greeting.')
await factory.eventually(() => factory.stages(working.id).some(call => call.kind === 'implement'), 'the last task to be at work')

// The scorers' labels.
factory.claude([
  {
    prompt: 'You are scoring the results',
    answer: {
      scores: [published, waiting].flatMap(task => [
        { task: task.id, scorer: 'evidence', label: 'pass', reason: both('検査の名前と結果があります。', 'Every claim names its check.') },
        {
          task: task.id,
          scorer: 'request',
          label: task === waiting ? 'fail' : 'pass',
          reason: both('英語の挨拶が消えました。', 'The English greeting was lost.'),
        },
      ]),
    },
  },
  judges,
  { stage: 'implement', hold: 'never' },
])
await post('/api/scores/run')
await factory.eventually(async () => (await factory.api('/api/scores')).body.run?.running === false, 'the scoring to end')
await factory.eventually(
  async () => (await factory.api('/api/improvements')).body.proposals.some((entry: { effect?: unknown }) => entry.effect),
  'the change to the plan to be judged',
)

const built = existsSync(join(import.meta.dirname, '../../../web/dist/index.html'))
console.log(`
A factory to look at is running, with seven tasks: ${factory.url}
${built ? '' : "The page is not built: run `npm run build` at the root, or use the page's development server.\n"}${
  factory.port === 12000
    ? "The page's development server (`npm run dev` in web/) finds it as it is."
    : `Port 12000 is taken, so the page's development server does not find it.`
}
Stop it with Ctrl-C; nothing of it stays.`)

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => void factory.stop().then(() => process.exit(0)))
}
// Stays until it is stopped.
setInterval(() => {}, 1 << 30)
