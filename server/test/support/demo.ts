import { existsSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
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

type Colour = [number, number, number]

/**
 * A picture for a stage that shows a screen: a settings page drawn in plain shapes, as wide and as tall as a
 * screenshot of one would be, so that the page's viewer has something of a real size to show. Narrow, it is a
 * phone's screen without the list at the side. The words are bars: a picture that only has to be looked at.
 */
function screen(width: number, height: number, look: { dark?: boolean; on?: boolean } = {}): string {
  const tone = (light: Colour, dark: Colour) => (look.dark ? dark : light)
  const ground = tone([243, 245, 248], [15, 17, 21])
  const panel = tone([255, 255, 255], [25, 28, 34])
  const line = tone([223, 227, 232], [44, 49, 58])
  const ink = tone([21, 23, 26], [232, 235, 240])
  const faint = tone([150, 158, 168], [110, 118, 130])
  const accent = tone([47, 107, 255], [110, 160, 255])
  const pixels = Buffer.alloc(width * height * 3)
  const fill = (left: number, top: number, wide: number, tall: number, [red, green, blue]: Colour) => {
    for (let y = Math.max(0, Math.round(top)); y < Math.min(height, Math.round(top + tall)); y++)
      for (let x = Math.max(0, Math.round(left)); x < Math.min(width, Math.round(left + wide)); x++) pixels.set([red, green, blue], (y * width + x) * 3)
  }
  const narrow = width < 600
  // Everything is measured in the units of a page 640 wide, or 240 on a phone.
  const u = width / (narrow ? 240 : 640)
  fill(0, 0, width, height, ground)
  fill(0, 0, width, 36 * u, panel)
  fill(0, 36 * u, width, u, line)
  fill(14 * u, 11 * u, 14 * u, 14 * u, accent)
  fill(36 * u, 14 * u, 34 * u, 8 * u, ink)
  const side = narrow ? 0 : 140 * u
  if (side) {
    fill(side, 37 * u, u, height, line)
    for (const [index, wide] of [28, 30, 28, 28].entries()) {
      if (index === 1) fill(10 * u, (47 + index * 28) * u, 120 * u, 24 * u, panel)
      fill(20 * u, (55 + index * 28) * u, wide * u, 8 * u, index === 1 ? ink : faint)
    }
  }
  const left = side + (narrow ? 12 : 22) * u
  const wide = width - left - (narrow ? 12 : 22) * u
  fill(left, 58 * u, 40 * u, 12 * u, ink)
  const rows = 3
  fill(left, 88 * u, wide, rows * 46 * u, line)
  fill(left + u, 89 * u, wide - 2 * u, rows * 46 * u - 2 * u, panel)
  for (let row = 0; row < rows; row++) {
    const top = (88 + row * 46) * u
    if (row) fill(left, top, wide, u, line)
    fill(left + 14 * u, top + 19 * u, [78, 70, 30][row] * u, 8 * u, ink)
    // The first row has the switch the change is about; the others end in a value.
    if (row === 0) {
      fill(left + wide - 48 * u, top + 14 * u, 34 * u, 18 * u, look.on ? accent : faint)
      fill(left + wide - (look.on ? 30 : 46) * u, top + 16 * u, 14 * u, 14 * u, [255, 255, 255])
    } else fill(left + wide - 62 * u, top + 17 * u, 48 * u, 12 * u, line)
  }
  fill(left, (88 + rows * 46 + 14) * u, Math.min(wide, 170 * u), 7 * u, faint)

  const lines = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) pixels.copy(lines, y * (width * 3 + 1) + 1, y * width * 3, (y + 1) * width * 3)
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  // Eight bits a channel, red, green and blue.
  head.set([8, 2], 8)
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', head),
    chunk('IDAT', deflateSync(lines)),
    chunk('IEND', Buffer.alloc(0)),
  ])
  return `base64:${png.toString('base64')}`
}

/** The screens a stage looked at, as it saved and listed them: on a desktop and on a phone, before the switch is used and after. */
const SCREENS = [
  { file: 'settings.png', picture: screen(1440, 900), caption: 'The settings as they open: the new switch is there, and off.' },
  { file: 'settings-dark.png', picture: screen(1440, 900, { dark: true, on: true }), caption: 'Right after the switch is turned on: the whole page is dark.' },
  {
    file: 'phone-dark.png',
    picture: screen(390, 844, { dark: true, on: true }),
    caption: 'On a phone, 390 wide: the rows are in one column and the switch is at the right.',
  },
  { file: 'phone.png', picture: screen(390, 844), caption: 'On a phone with the switch off.' },
  { file: 'reloaded.png', picture: screen(1440, 900, { dark: true, on: true }), caption: 'After a reload: the choice is kept.' },
]
const saved = (screens: typeof SCREENS) => Object.fromEntries(screens.map(shot => [`.actor/shots/${shot.file}`, shot.picture]))
const listed = (screens: typeof SCREENS) => screens.map(shot => ({ path: `.actor/shots/${shot.file}`, caption: shot.caption }))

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
    // The repository the factory carries a goal through: its work is reviewed by the factory itself, and so are its instructions.
    'acme/greetings': {
      'README.md': '# greetings\n\nGreetings in several languages.\n',
      'greet.js': greet('Hello, ${name}'),
      'package.json': '{ "name": "greetings", "type": "module" }\n',
    },
    'acme/skills': { 'writing/SKILL.md': '---\nname: writing\ndescription: Write plainly.\n---\n\nSay it in plain words.\n' },
  },
  // The line as it is shipped, from the triage to the code review.
  // An approved change is judged after two tasks, so that one judged and one still measured show.
  definition: `${shippedFor({ app: 'acme/app', greetings: 'acme/greetings', skills: 'acme/skills' }, WHOLE)}improve:\n  effect: { after: 2 }\n`,
  // A pull request without checks is merged at once here.
  env: { ACTOR_MERGE_SETTLE_SECONDS: '0' },
  port: (await taken(12000)) || (await taken(12001)) ? undefined : 12000,
})
const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
const reviewed = async (request: string, more: { hold?: string; goal?: string } = {}) => {
  const task = await factory.request('app', request, more)
  return factory.until(task.id, found => found.status === 'review' || found.status === 'failed')
}

console.log('Starting a factory to look at…')

// What the settings page has to show: a recipe with a value that is not set, a variable, a skill. Its preview
// starts the stand-in for an application, so the button on a task under review leads somewhere.
await post('/api/recipes/app', {
  checks: ['node --test'],
  preview: { command: 'standin-app --port 3000', port: 3000 },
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
    write: saved(SCREENS),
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
        screens: listed(SCREENS),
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

// A goal the factory carries through by itself. Its own first run settled five conditions and asked for one task,
// which was merged; its second run found two of the five to hold and asked for two more, of which the first is at
// work from here on and the second waits for it.
const LANGUAGES = ['English', 'French', 'Spanish', 'German', 'Japanese']
const looked = (holding: number, tasks: string[]) => ({
  stage: 'factory',
  times: 1,
  cost: 0.4,
  ...worked('greet.js'),
  answer: {
    factory: {
      goal: 'One module that greets in five languages, each language a file of its own with a test.',
      conditions: LANGUAGES.map((language, index) => ({
        command: `C${index + 1}: A greeting in ${language} is exported and tested | check: node --test test/${language.toLowerCase()}.test.js`,
        result: index < holding ? 'passed' : 'failed',
        detail: index < holding ? 'The test passes.' : 'There is no such file yet.',
      })),
      tasks,
      blocked: [],
    },
  },
})
factory.claude([
  looked(1, ['T1 | Greet in French | after: none\nAdd fr.js that exports a greeting in French, with test/french.test.js.']),
  // What the request left open is in the report as what was decided: in a goal's task nobody is asked to confirm it.
  {
    stage: 'triage',
    times: 1,
    cost: 0.1,
    answer: { triage: { decisions: [{ choice: 'Where the file goes', reading: 'Beside greet.js, as fr.js: the goal asks for a file a language.' }] } },
  },
  { stage: 'plan', times: 1, cost: 0.2, ...worked('greet.js') },
  { stage: 'implement', times: 1, cost: 0.3, ...worked('greet.js'), write: { 'fr.js': greet('Bonjour, ${name}') } },
  looked(2, [
    'T1 | Greet in Spanish | after: none\nAdd es.js that exports a greeting in Spanish, with test/spanish.test.js.',
    'T2 | Greet in German | after: T1\nAdd de.js that exports a greeting in German, with test/german.test.js.',
  ]),
  { stage: 'plan', cost: 0.2, ...worked('greet.js') },
  { stage: 'implement', hold: 'never', ...worked('greet.js') },
])
const goal = (await factory.request('greetings', 'Greet in five languages.\n\nOne language to a file, each with a test.', { goal: 'new' })).goal!
await factory.eventually(async () => {
  const parts = (await factory.api<Task[]>('/api/tasks')).body.filter(task => task.goal === goal && !task.role)
  return parts.length === 2 && factory.stages(parts[0].id).some(call => call.kind === 'implement')
}, "the factory's second round to be at work")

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
A factory to look at is running, with eleven tasks, four of them a goal's (two of its own runs, and two it asked for): ${factory.url}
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
