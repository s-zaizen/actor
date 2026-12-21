// Starts a factory of stand-ins with the film's story in it, and takes the page's own markup and styles at each
// moment the film shows:  node shoot.ts <out-dir>
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch, sleep } from './cdp.mjs'

const ACTOR = process.env.ACTOR_REPO ?? resolve(import.meta.dirname, '../../..')
const { Factory, WHOLE, shippedFor, MODEL } = await import(join(ACTOR, 'server/test/support/factory.ts'))
const out = resolve(process.argv[2] ?? 'snaps')
mkdirSync(out, { recursive: true })

const GIB = 1024 ** 3
const both = (ja: string, en: string) => ({ ja, en })
const greet = (text: string) => `export const greet = name => \`${text}\`\n`
const worked = (file: string) => ({
  say: [`[step] Read ${file}`, '[found] It is a module of one function.'],
  tools: [
    { name: 'Read', input: { file_path: `/workspaces/app/${file}` }, result: '     1\texport const greet = name => `Hello, ${name}`' },
    { name: 'Bash', input: { command: 'npm test', description: 'Run the tests' }, result: '# tests 41\n# pass 41\n# fail 0' },
  ],
})

const PAGE_BEFORE = `import { Section } from "../ui/section"

export function SettingsPage() {
  return (
    <Section title="Appearance">
      <p>Light only.</p>
    </Section>
  )
}
`
const PAGE_AFTER = `import { Section } from "../ui/section"
import { Toggle } from "../ui/toggle"
import { setTheme, useTheme } from "../theme/store"

export function SettingsPage() {
  const theme = useTheme()
  return (
    <Section title="Appearance">
      <Toggle
        label="Dark mode"
        checked={theme === "dark"}
        onChange={on => setTheme(on ? "dark" : "light")}
      />
    </Section>
  )
}
`
const STORE = `import { persisted } from "../lib/persisted"

export type Theme = "light" | "dark"

const theme = persisted<Theme>("theme", "light")

export const useTheme = () => theme.use()
export const setTheme = (next: Theme) => theme.set(next)
`
const STORE_TEST = `import { expect, test } from "vitest"
import { setTheme, useTheme } from "./store"

test("keeps the choice", () => {
  setTheme("dark")
  expect(localStorage.getItem("theme")).toBe("dark")
})
`

const definition = shippedFor({ app: 'acme/app' }, WHOLE).replace(`model: ${MODEL}`, 'model: opus') + 'improve:\n  effect: { after: 2 }\n'
if (!definition.includes('model: opus')) throw new Error('the definition has no model to rename')

const factory = await Factory.start({
  repositories: {
    'acme/app': {
      'README.md': '# app\n\nA small web app.\n',
      'greet.js': greet('Hello, ${name}'),
      'package.json': '{ "name": "app", "type": "module" }\n',
      'src/settings/page.tsx': PAGE_BEFORE,
    },
  },
  definition,
  machine: { cpus: 16, memory: 64 * GIB, available: 52 * GIB },
})
const base = `http://127.0.0.1:${factory.port}`
const post = (path: string, body: unknown = {}) => factory.api(path, { method: 'POST', body })
const reviewed = async (request: string) => {
  const task = await factory.request('app', request)
  return factory.until(task.id, (found: { status: string }) => found.status === 'review' || found.status === 'failed')
}
console.log(`factory at ${base}`)

try {
  await post('/api/recipes/app', { checks: ['npm test', 'npm run lint'], notes: 'A small web app: React, Vitest.' })

  // The factory's past: one task merged, one waiting after being sent back, one held at its plan, one failed, one discarded.
  factory.claude([
    { stage: 'plan', cost: 0.31, ...worked('greet.js') },
    { stage: 'implement', cost: 0.42, ...worked('greet.js'), write: { 'greet.js': greet('Hello, ${name}!') } },
    { stage: 'verify', cost: 0.18, ...worked('greet.js') },
  ])
  const published = await reviewed('Add an exclamation mark to the greeting.')
  await factory.act(published, 'approve')
  await factory.until(published.id, 'done')

  factory.claude([
    { stage: 'plan', cost: 0.33, ...worked('greet.js') },
    { stage: 'implement', cost: 0.37, ...worked('greet.js'), write: { 'greet.js': greet('こんにちは、${name}') } },
    { stage: 'verify', cost: 0.12, answer: { verify: { summary: 'The greeting is in Japanese.', checks: [{ command: 'npm test', result: 'failed', detail: '1 of 41 tests fails: it expects the English greeting.' }] } } },
  ])
  const waiting = await reviewed('Greet in Japanese.')
  await factory.act(waiting, 'message', { text: 'Keep the English greeting as well.' })
  await factory.until(waiting.id, 'review')

  factory.claude([{ stage: 'plan', cost: 0.29, ...worked('greet.js'), answer: { gate: { open: true, reason: 'Renaming greet changes what other packages import.' } } }])
  await reviewed('Rename greet to hello.')

  const change = (title: [string, string], problem: [string, string], said: [string, string], expected: [string, string], edit: [string, string], measure: object) => ({
    title: both(...title),
    problem: both(...problem),
    change: both(...said),
    expected: both(...expected),
    tasks: [published.id],
    edits: [{ old: edit[0], new: edit[1] }],
    measure,
  })
  for (const text of ['or what they may access.\n', 'with nothing to choose: the triage', 'the code settles which.\n'])
    if (!definition.includes(text)) throw new Error(`the definition has no: ${text}`)
  const proposes = {
    prompt: 'to propose changes to its definition',
    answer: {
      proposals: [
        change(
          ['依存を足す計画はレビューで止める', 'Hold a plan that adds a dependency'],
          ['頼んでいない依存を足したタスクが 2 件、差し戻されました。', 'Two tasks were sent back for adding a dependency nobody asked for.'],
          ['計画のレビュー条件に、依存の追加を足します。', "Adds new dependencies to the plan's review condition."],
          ['実装の前に気づけるので、差し戻しが減ります。', 'It is caught before the implementation, so fewer tasks are sent back.'],
          ['or what they may access.\n', 'or what they may access, or it adds a dependency.\n'],
          { metric: 'sent_back', stage: '' },
        ),
        change(
          ['1 ファイルの変更は計画を飛ばす', 'Skip the plan for one-file changes'],
          ['1 ファイルだけの変更でも計画が走り、1 回 $0.31 かかりました。', 'The plan ran for changes of a single file: $0.31 a run.'],
          ['計画を飛ばす条件に、1 ファイルだけの変更を足します。', "Adds one-file changes to what the plan's skip covers."],
          ['計画 1 回の費用が下がります。', 'One run of the plan costs less.'],
          ['with nothing to choose: the triage', 'with nothing to choose, or it touches a single file: the triage'],
          { metric: 'stage_cost', stage: 'plan' },
        ),
        change(
          ['検証は変えたファイルのテストから回す', 'Verify the changed files first'],
          ['検証が毎回すべてのテストを回しています。', 'Verify runs every test each time.'],
          ['調査のレビュー条件を短くし、検証へ渡す範囲を絞ります。', 'Narrows what the triage hands on, so verify starts from the changed files.'],
          ['検証 1 回の費用が下がります。', 'One run of verify costs less.'],
          ['the code settles which.\n', 'the code settles which one.\n'],
          { metric: 'stage_cost', stage: 'verify' },
        ),
      ],
      note: both('5 件のタスクを読みました。', 'Read five tasks.'),
    },
  }
  const judges = {
    prompt: 'You are judging whether a change',
    answer: { verdict: 'effective', finding: both('承認後の 2 件では、計画が読むファイルを絞り、費用が下がりました。', 'In both tasks after the approval the plan read fewer files, and cost less.') },
  }

  factory.claude([{ stage: 'plan', cost: 0.3, ...worked('greet.js') }, { stage: 'implement', error: 'API Error: 529 Overloaded', times: 1 }])
  await reviewed('Remove the greeting.')
  factory.claude([proposes, { stage: 'plan', cost: 0.32, ...worked('greet.js') }, { stage: 'verify', cost: 0.16 }])
  const discarded = await reviewed('Add a farewell.')
  await factory.act(discarded, 'discard')
  const proposed = await factory.eventually(async () => {
    const { look, proposals } = (await factory.api('/api/improvements')).body
    return look && !look.running && proposals.length === 3 ? (proposals as { id: string; title: { en: string } }[]) : undefined
  }, 'the look to end')
  for (const title of ['Skip the plan for one-file changes', 'Verify the changed files first']) {
    const answer = await post(`/api/improvements/${proposed.find(entry => entry.title.en === title)!.id}/approve`)
    if (answer.status !== 200) throw new Error(`approving "${title}": ${JSON.stringify(answer.body)}`)
  }
  factory.claude([
    judges,
    { stage: 'plan', cost: 0.19, ...worked('greet.js') },
    { stage: 'implement', cost: 0.2, ...worked('greet.js'), write: { 'greet.js': greet('Hello, ${name}.') } },
    { stage: 'verify', cost: 0.08 },
  ])
  await reviewed('End the greeting with a full stop.')
  factory.claude([judges, { stage: 'plan', cost: 0.17, ...worked('greet.js') }, { stage: 'implement', hold: 'never', ...worked('greet.js') }])
  const working = await factory.request('app', 'Add a test for the greeting.')
  await factory.eventually(() => factory.stages(working.id).some((call: { kind: string }) => call.kind === 'implement'), 'the task in the background to be at work')
  await factory.eventually(
    async () => (await factory.api('/api/improvements')).body.proposals.some((entry: { effect?: unknown }) => entry.effect),
    'the change to the plan to be judged',
  )

  // OpenRouter beside Claude, with two of its models offered.
  factory.openrouter({
    key: 'sk-or-v1-standin',
    models: {
      'acme/coder-1': { name: 'Acme: Coder 1', providers: { swift: { name: 'Swift' } } },
      'acme/reader-2': { name: 'Acme: Reader 2', providers: { steady: { name: 'Steady' } } },
    },
  })
  console.log('openrouter key', (await post('/api/connections/openrouter', { key: 'sk-or-v1-standin' })).status)
  console.log('openrouter models', JSON.stringify((await post('/api/connections/openrouter', { models: 'acme/coder-1\nacme/reader-2' })).body).slice(0, 300))

  // The page, as the film shows it.
  const chrome = await launch({ width: 1600, height: 900 })
  try {
    const page = (expression: string) => chrome.evaluate(expression)
    // Anthropic is not reached from here, so the list of models the page asks for is answered in its place:
    // Claude's models, and the ones OpenRouter offers.
    const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
    const MODELS = {
      models: [
        { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', place: 'claude', efforts: EFFORTS },
        { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5', place: 'claude', efforts: EFFORTS },
        { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', place: 'claude', efforts: null },
        { id: 'openrouter/acme/coder-1', name: 'Acme: Coder 1', place: 'openrouter', efforts: ['high', 'medium', 'low'] },
        { id: 'openrouter/acme/reader-2', name: 'Acme: Reader 2', place: 'openrouter', efforts: null },
      ],
    }
    chrome.on('Fetch.requestPaused', ({ requestId }: { requestId: string }) =>
      chrome.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 200,
        responseHeaders: [{ name: 'content-type', value: 'application/json' }],
        body: Buffer.from(JSON.stringify(MODELS)).toString('base64'),
      }),
    )
    await chrome.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/models' }] })
    const settle = (ms = 900) => sleep(ms)
    const SNAP = `(async () => {
      for (const el of document.querySelectorAll('input, textarea, select')) {
        if (el.tagName === 'TEXTAREA') el.textContent = el.value
        else if (el.type === 'checkbox' || el.type === 'radio') el.toggleAttribute('checked', el.checked)
        else if (el.tagName === 'SELECT') for (const option of el.options) option.toggleAttribute('selected', option.selected)
        else el.setAttribute('value', el.value)
      }
      for (const el of document.querySelectorAll('*')) if (el.scrollLeft || el.scrollTop) el.setAttribute('data-film-scroll', el.scrollLeft + ',' + el.scrollTop)
      const html = document.body.cloneNode(true)
      for (const el of html.querySelectorAll('script')) el.remove()
      for (const img of html.querySelectorAll('img[src^="/"]')) {
        const blob = await (await fetch(img.getAttribute('src'))).blob()
        img.setAttribute('src', await new Promise(done => { const reader = new FileReader(); reader.onload = () => done(reader.result); reader.readAsDataURL(blob) }))
      }
      for (const el of document.querySelectorAll('[data-film-scroll]')) el.removeAttribute('data-film-scroll')
      return html.innerHTML
    })()`
    const snap = async (name: string) => {
      await settle()
      writeFileSync(join(out, `${name}.html`), await page(SNAP))
      await chrome.shot(join(out, `${name}.png`))
      console.log(`took ${name}`)
    }
    const click = (text: string, within = 'document') =>
      page(`(() => {
        const found = [...${within}.querySelectorAll('button, a, [role=tab]')].find(el => el.textContent.trim() === ${JSON.stringify(text)} || el.getAttribute('aria-label') === ${JSON.stringify(text)})
        if (!found) throw new Error('nothing to click named ' + ${JSON.stringify(text)})
        found.click()
      })()`)
    const clickLike = (pattern: string) =>
      page(`(() => {
        const found = [...document.querySelectorAll('main button, main a, main [role=tab]')].find(el => new RegExp(${JSON.stringify(pattern)}).test(el.textContent.replace(/\\s+/g, ' ').trim()))
        if (!found) throw new Error('nothing to click like ' + ${JSON.stringify(pattern)})
        found.click()
      })()`)
    const visit = async (hash: string) => {
      await chrome.go(`${base}/${hash}`)
      await page('location.reload()')
      await settle(1500)
    }

    // The request, written into the page's own field and started with its own button.
    const REQUEST = 'Add a dark mode toggle to the settings page.\n\nKeep the choice across reloads.'
    await visit('#/')
    await snap('home')
    await page(`document.querySelector('textarea').focus()`)
    await chrome.send('Input.insertText', { text: REQUEST })
    await snap('home-typed')

    factory.claude([
      judges,
      {
        stage: 'triage',
        hold: 'triage',
        cost: 0.06,
        say: ['[step] Find where the settings page draws its sections', '[found] src/settings/page.tsx has one section, Appearance, with no control in it.'],
        tools: [
          { name: 'Grep', input: { pattern: 'Appearance', path: 'src' }, result: 'src/settings/page.tsx:5:    <Section title="Appearance">' },
          { name: 'Read', input: { file_path: '/workspaces/app/src/settings/page.tsx' }, result: PAGE_BEFORE },
        ],
        answer: {
          triage: {
            existing: [],
            reproduction: [],
            places: [{ path: 'src/settings/page.tsx', change: 'The Appearance section, which has no control yet.' }],
            scope: 'Small: one page, and a store for the choice.',
            decisions: [],
          },
        },
      },
      {
        stage: 'plan',
        hold: 'plan',
        cost: 0.24,
        say: ['[step] Read how the app keeps other choices', '[found] lib/persisted.ts keeps a value in localStorage: the theme can use it.'],
        tools: [
          { name: 'Glob', input: { pattern: 'src/lib/*.ts' }, result: 'src/lib/persisted.ts' },
          { name: 'Read', input: { file_path: '/workspaces/app/src/lib/persisted.ts' }, result: 'export function persisted<T>(key: string, initial: T) { … }' },
        ],
        answer: {
          plan: {
            approach: 'Keep the choice in a small theme store that writes it to localStorage, and draw a toggle in the Appearance section that sets it.',
            changes: [
              { path: 'src/theme/store.ts', change: 'A new store: the theme, and a way to set it.' },
              { path: 'src/settings/page.tsx', change: 'A toggle in the Appearance section.' },
              { path: 'src/theme/store.test.ts', change: 'A test that the choice is kept.' },
            ],
            checks: ['npm test', 'npm run lint'],
            assumptions: ['Light stays the default.'],
            out_of_scope: [],
          },
        },
      },
      {
        stage: 'implement',
        hold: 'implement',
        cost: 0.42,
        say: ['[step] Write the theme store', '[found] src/theme/store.ts keeps the choice in localStorage.', '[step] Draw the toggle in the settings page', '[found] The Appearance section has a Dark mode toggle.'],
        tools: [
          { name: 'Write', input: { file_path: '/workspaces/app/src/theme/store.ts', content: STORE }, result: 'File created.' },
          { name: 'Edit', input: { file_path: '/workspaces/app/src/settings/page.tsx', old_string: '<p>Light only.</p>', new_string: '<Toggle label="Dark mode" … />' }, result: 'The file has been updated.' },
          { name: 'Write', input: { file_path: '/workspaces/app/src/theme/store.test.ts', content: STORE_TEST }, result: 'File created.' },
          { name: 'Bash', input: { command: 'npm test', description: 'Run the tests' }, result: '# tests 42\n# pass 42\n# fail 0' },
        ],
        write: { 'src/settings/page.tsx': PAGE_AFTER, 'src/theme/store.ts': STORE, 'src/theme/store.test.ts': STORE_TEST },
        answer: {
          implement: {
            summary: 'Settings has a dark mode toggle. The choice is kept in a theme store and applied at start.',
            changes: [
              { path: 'src/theme/store.ts', change: 'The theme store.' },
              { path: 'src/settings/page.tsx', change: 'The toggle.' },
            ],
            tests: ['src/theme/store.test.ts: the choice is kept.'],
            deviations: [],
          },
        },
      },
      {
        stage: 'verify',
        hold: 'verify',
        cost: 0.18,
        say: ['[step] Run the tests', '[found] 42 tests pass.', '[step] Run the lint and the type check', '[found] Both are clean.'],
        tools: [
          { name: 'Bash', input: { command: 'npm test', description: 'Run the tests' }, result: '# tests 42\n# pass 42\n# fail 0' },
          { name: 'Bash', input: { command: 'npm run lint', description: 'Run the lint' }, result: 'No findings.' },
          { name: 'Bash', input: { command: 'npx tsc --noEmit', description: 'Check the types' }, result: '' },
        ],
        answer: {
          verify: {
            summary: 'Settings has a dark mode toggle. The choice is kept in a theme store and applied at start.',
            changes: ['src/theme/store.ts: a store for the theme, kept in localStorage.', 'src/settings/page.tsx: a toggle in the Appearance section.'],
            checks: [
              { command: 'npm test', result: 'passed', detail: '42 tests' },
              { command: 'npm run lint', result: 'passed', detail: 'No findings' },
              { command: 'npx tsc --noEmit', result: 'passed', detail: 'No errors' },
            ],
            screens: [],
            not_verified: ['How the toggle looks in Safari 15.'],
          },
        },
      },
      {
        stage: 'ready',
        hold: 'ready',
        cost: 0.09,
        say: ['[step] Run what the CI runs', '[found] Test, lint and build pass here.'],
        tools: [{ name: 'Bash', input: { command: 'npm run build', description: 'Build as the CI does' }, result: 'built in 2.1 s' }],
        answer: {
          ready: {
            summary: 'Settings has a dark mode toggle, kept across reloads. Everything the CI runs passes here.',
            ci: [
              { command: 'npm test', result: 'passed', detail: '42 tests' },
              { command: 'npm run lint', result: 'passed', detail: 'No findings' },
              { command: 'npm run build', result: 'passed', detail: 'Built in 2.1 s' },
            ],
            fixed: [],
            not_verified: ['How the toggle looks in Safari 15.'],
            remaining: [],
          },
          pull_request: {
            title: 'Add a dark mode toggle to the settings page',
            blank_1: 'Settings has a dark mode toggle. The choice is kept in a theme store and applied at start.',
            blank_2: '- `src/theme/store.ts`\n- `src/settings/page.tsx`',
            blank_3: '`npm test`: 42 tests pass.',
            blank_4: 'None.',
          },
        },
      },
    ])
    const before = new Set(((await factory.api('/api/tasks')).body as { id: string }[]).map(task => task.id))
    await click('Start')
    const hero: string = await factory.eventually(async () => ((await factory.api('/api/tasks')).body as { id: string }[]).find(task => !before.has(task.id))?.id, 'the film\'s task to be made')
    console.log(`the task is ${hero}`)
    await settle(600)
    await snap('started')
    const at = (kind: string) => factory.eventually(() => factory.stages(hero).some((call: { kind: string }) => call.kind === kind), `${kind} to begin`)
    await visit(`#/tasks/${hero}`)
    for (const [n, kind] of ['triage', 'plan', 'implement', 'verify', 'ready'].entries()) {
      await at(kind)
      await settle(1200)
      await snap(`run-${n + 1}-${kind}`)
      factory.release(kind)
    }
    await factory.until(hero, 'review')
    await settle(1500)
    await snap('review')
    await click('Approve and create a draft PR')
    await snap('approve-dialog')
    await click('Approve and create')
    await factory.until(hero, 'done')
    await settle(1500)
    await snap('pr')

    await visit('#/board')
    await snap('board')
    await visit('#/improve')
    await snap('improve')
    await page(`document.querySelector('#root').dataset.film = '1'`)
    await click('Approve')
    await settle(1500)
    await snap('improve-approved')

    await factory.node('node-2', { cpus: 16, memory: 64 * GIB, available: 60 * GIB })
    await visit('#/factory')
    await snap('settings-connections')
    await clickLike('^Models')
    await snap('settings-models')
    await clickLike('^Harness')
    await snap('settings-harness')
    await click('Where tasks run')
    await snap('settings-nodes')
    await click('Model and workflows')
    await snap('settings-line')
    await clickLike('^02 ?Plan')
    await snap('settings-plan')
    await clickLike('^04 ?Verify')
    await snap('settings-verify')
    await click('Self Improvement')
    await snap('settings-improve')

    // The page's own styles: its stylesheet, and what its parts add while it runs.
    const css = await page(`(async () => {
      const sheets = await Promise.all([...document.querySelectorAll('link[rel=stylesheet]')].map(async link => (await fetch(link.href)).text()))
      return [...sheets, ...[...document.querySelectorAll('style')].map(style => style.textContent)].join('\\n')
    })()`)
    writeFileSync(join(out, 'app.css'), css)
    console.log(`styles: ${css.length} characters`)
  } finally {
    await chrome.close()
  }
} finally {
  await factory.stop()
}
