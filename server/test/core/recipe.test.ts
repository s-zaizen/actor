import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { parseFactory } from '../../src/core/factory.ts'
import { inLanguage, Problem } from '../../src/core/i18n.ts'
import { faded, knownLine, knownList, parseRecipe, requested, written } from '../../src/core/recipe.ts'
import type { Recipe } from '../../src/core/recipe.ts'

const factory = parseFactory(
  'repositories:\n  app:\n    github: owner/app\n  api:\n    github: owner/api\nstages:\n  - id: a\n    title: A\n    instructions: Do it.\n',
)

const read = (input: unknown) => parseRecipe(input, 'owner/app', factory, 'agent')

/** What a recipe is refused for, in English. */
const refusal = (input: unknown) => {
  try {
    read(input)
  } catch (error) {
    assert.ok(error instanceof Problem)
    return inLanguage(error.text, 'en')
  }
  return 'accepted'
}

describe('parseRecipe', () => {
  it('fills in what was left out', () => {
    const recipe = read({})
    assert.deepEqual(written(recipe), { services: [], env: {}, install: [], setup: [], checks: [], secrets: [], caches: [], missing: [], known: [], notes: '' })
    assert.equal(recipe.source, 'agent')
  })

  it('reads services from an image and from a repository of the definition', () => {
    const recipe = read({
      services: [
        { name: 'db', image: 'postgres:16', port: 5432, env: { POSTGRES_PASSWORD: 'postgres', PORT: 5432 } },
        { name: 'api', repository: 'owner/api', command: 'npm start', port: '8080', timeout: 99_999, caches: ['node_modules/'] },
      ],
      install: ['sudo apt-get install -y fonts-noto', ''],
      setup: ['npm ci', '  ', 3],
      checks: ['npm test'],
      caches: ['/home/node/.npm', 'target'],
      secrets: ['TOKEN', { name: 'KEY', description: 'The key.', required: true }],
      resources: { cpus: 2, memory: 99_999 },
      missing: ['A paid service', ''],
      notes: 'Start the API first.',
    })
    assert.deepEqual(recipe.services, [
      {
        name: 'db',
        repository: undefined,
        image: 'postgres:16',
        command: undefined,
        port: 5432,
        env: { POSTGRES_PASSWORD: 'postgres', PORT: '5432' },
        timeout: undefined,
      },
      { name: 'api', repository: 'owner/api', image: undefined, command: 'npm start', port: 8080, env: {}, timeout: 3600, caches: ['node_modules'] },
    ])
    assert.deepEqual(recipe.install, ['sudo apt-get install -y fonts-noto'])
    assert.deepEqual(recipe.setup, ['npm ci', '3'])
    assert.deepEqual(recipe.caches, ['/home/node/.npm', 'target'])
    assert.deepEqual(recipe.secrets, [
      { name: 'TOKEN', description: '', required: false },
      { name: 'KEY', description: 'The key.', required: true },
    ])
    assert.deepEqual(recipe.resources, { cpus: 2, memory: 4096 })
    assert.deepEqual(recipe.missing, ['A paid service'])
  })

  it('refuses what it cannot run, saying why', () => {
    const cases: [unknown, RegExp][] = [
      ['a string', /as a JSON object/],
      [{ services: ['db'] }, /each entry of services as an object/],
      [{ services: [{ name: 'Db', image: 'x' }] }, /"Db" cannot be used/],
      [
        {
          services: [
            { name: 'db', image: 'x' },
            { name: 'db', image: 'y' },
          ],
        },
        /"db" is used twice/,
      ],
      [{ services: [{ name: 'db', image: 'x', repository: 'owner/api', command: 'x' }] }, /either repository or image/],
      [{ services: [{ name: 'db' }] }, /either repository or image/],
      [{ services: [{ name: 'other', repository: 'owner/other', command: 'x' }] }, /owner\/other is not in the factory's definition/],
      [{ services: [{ name: 'self', repository: 'owner/app', command: 'x' }] }, /this repository itself cannot be in services/],
      [{ services: [{ name: 'api', repository: 'owner/api' }] }, /a command that starts the repository is needed/],
      [{ services: [{ name: 'db', image: 'x', port: 70_000 }] }, /port is not valid/],
      [{ services: [{ name: 'db', image: 'x', caches: ['data'] }] }, /only be written for a service started from a repository/],
      [{ services: [{ name: 'db', image: 'x', env: ['A=1'] }] }, /env of db as pairs/],
      [{ caches: ['../outside'] }, /"..\/outside" in caches cannot be used/],
      [{ caches: ['.'] }, /"." in caches cannot be used/],
      [{ caches: ['two words'] }, /cannot be used/],
      [{ secrets: ['NOT-A-NAME'] }, /cannot be the name of an environment variable/],
    ]
    for (const [input, expected] of cases) assert.match(refusal(input), expected, JSON.stringify(input))
  })

  it("refuses the recipe's own env when it is not written as pairs", () => {
    assert.match(refusal({ env: ['DATABASE_URL=postgres://db/app'] }), /Write env as pairs of a name and a value/)
  })

  it('keeps only the resources it can use, up to the most it allows', () => {
    assert.equal(read({ resources: { cpus: 0, memory: -2 } }).resources, undefined)
    assert.deepEqual(read({ resources: { cpus: '2' } }).resources, { cpus: 2 })
    assert.deepEqual(read({ resources: { cpus: 5000, memory: 'a lot' } }).resources, { cpus: 1024 })
  })

  it("reads how the repository's CI is run on a node, and keeps apart a recipe that says nothing from one whose CI is not run there", () => {
    assert.equal('ci' in read({}), false)
    assert.equal(read({ ci: null }).ci, null)
    assert.equal(read({ ci: false }).ci, null)
    assert.deepEqual(read({ ci: {} }).ci, { workflows: [], runners: {}, vars: {} })
    assert.deepEqual(
      read({
        ci: { workflows: [' .github/workflows/ci.yml ', ''], runners: { 'big-runner-8': 'ghcr.io/acme/runner:22.04' }, vars: { NODE_ENV: 'test', SHARDS: 2 } },
      }).ci,
      { workflows: ['.github/workflows/ci.yml'], runners: { 'big-runner-8': 'ghcr.io/acme/runner:22.04' }, vars: { NODE_ENV: 'test', SHARDS: '2' } },
    )
    assert.match(refusal({ ci: 'ci.yml' }), /Write ci as an object, or as null/)
    for (const file of ['ci.yml', '.github/workflows/../../etc/passwd.yml', '.github/workflows/ci.sh', '/.github/workflows/ci.yml'])
      assert.match(refusal({ ci: { workflows: [file] } }), /cannot be used \(a \.yml or \.yaml file under \.github\/workflows\/\)/)
    assert.match(refusal({ ci: { runners: { 'a label': 'ubuntu:24.04' } } }), /in runners cannot be used/)
    assert.match(refusal({ ci: { runners: { big: 'ubuntu:24.04 --privileged' } } }), /in runners cannot be used/)
    assert.match(refusal({ ci: { vars: { 'NODE-ENV': 'test' } } }), /the name "NODE-ENV" in vars cannot be used/)
    assert.deepEqual(written(read({ ci: null })).ci, null)
    assert.equal('ci' in written(read({})), false)
  })

  it('reads how the application is started for a preview, and keeps apart a recipe that says nothing from one that says there is nothing', () => {
    assert.equal('preview' in read({}), false)
    assert.equal(read({ preview: null }).preview, null)
    assert.deepEqual(read({ preview: { command: ' pnpm dev ', port: '3000', path: '/', timeout: 1, env: {} } }).preview, {
      command: 'pnpm dev',
      port: 3000,
      timeout: 10,
    })
    assert.deepEqual(read({ preview: { command: 'pnpm dev', port: 5173, path: '/admin?tab=1', env: { BROWSER: 'none' } } }).preview, {
      command: 'pnpm dev',
      port: 5173,
      path: '/admin?tab=1',
      env: { BROWSER: 'none' },
    })
    assert.match(refusal({ preview: 'pnpm dev' }), /Write preview as an object, or as null/)
    assert.match(refusal({ preview: { port: 3000 } }), /preview: a command that starts the application is needed/)
    assert.match(refusal({ preview: { command: 'pnpm dev' } }), /preview: port is not valid/)
    assert.match(refusal({ preview: { command: 'pnpm dev', port: 70000 } }), /preview: port is not valid/)
    // A page of this application, and no address of another.
    for (const path of ['admin', '//elsewhere.example.test/', 'https://elsewhere.example.test/', '/a b'])
      assert.match(refusal({ preview: { command: 'pnpm dev', port: 3000, path } }), /cannot be used \(a path that starts with \/\)/)
    assert.deepEqual(written(read({ preview: null })).preview, null)
    assert.equal('preview' in written(read({})), false)
  })

  it("waits at least 10 seconds for a service's port", () => {
    const timeout = (value: unknown) => read({ services: [{ name: 'db', image: 'postgres:16', port: 5432, timeout: value }] }).services[0].timeout
    assert.equal(timeout(1), 10)
    assert.equal(timeout('soon'), 10)
    assert.equal(timeout(120), 120)
  })
})

describe('knownList', () => {
  it('reads both the fields and the one-line form written before them', () => {
    assert.deepEqual(
      knownList([
        { command: ' npm test ', failure: '2 fail', cause: null, commit: 'abc' },
        'npm run lint: 3 errors',
        'just e2e',
        '',
        { failure: 'no command' },
      ]),
      [
        { command: 'npm test', failure: '2 fail', cause: '', commit: 'abc' },
        { command: 'npm run lint', failure: '3 errors', cause: '', commit: '' },
        { command: 'just e2e', failure: '', cause: '', commit: '' },
      ],
    )
    assert.deepEqual(knownList(undefined), [])
  })
})

describe('requested', () => {
  it('takes what the recipe says, else half again the most seen, else the default', () => {
    assert.deepEqual(requested(undefined), { cpus: 4, memory: 8 })
    const recipe = read({})
    assert.deepEqual(requested({ ...recipe, measured: { memory: 10.2, at: '' } }), { cpus: 4, memory: 16 })
    assert.deepEqual(requested({ ...recipe, measured: { memory: 1, at: '' } }), { cpus: 4, memory: 4 })
    assert.deepEqual(requested({ ...recipe, resources: { memory: 6 }, measured: { memory: 10, at: '' } }), { cpus: 4, memory: 6 })
  })

  it('takes the CPUs the recipe asks for, and the default memory where it says none', () => {
    assert.deepEqual(requested({ ...read({}), resources: { cpus: 8 } }), { cpus: 8, memory: 8 })
  })
})

describe('faded', () => {
  it('comes down to the high of a run that held less, by no more than three in a hundred at a time', () => {
    assert.equal(faded(20, 19.8), 19.8)
    assert.equal(faded(20, 5), 19.4)
  })

  it('still asks for more than a run held thirteen runs later, and forgets a run of twice the others in some twenty', () => {
    const after = (runs: number) => Array.from({ length: runs }).reduce<number>(measured => faded(measured, 10), 20)
    assert.ok(after(13) * 1.5 >= 20)
    assert.ok(after(20) > 10)
    assert.equal(after(25), 10)
  })
})

describe('knownLine', () => {
  it('tells Claude Code of a known failure in one line, with as much as is known of it', () => {
    assert.equal(
      knownLine({ command: 'npm test', failure: '2 tests fail', cause: 'they need the network', commit: 'abc1234' }),
      '`npm test`: 2 tests fail (cause: they need the network) (seen on commit abc1234)',
    )
    assert.equal(knownLine({ command: 'just e2e', failure: '', cause: '', commit: '' }), '`just e2e`')
  })
})

describe('written', () => {
  it('leaves out what was found by running the recipe, and keeps the resources where it asks for some', () => {
    const recipe = { ...read({ resources: { memory: 6 } }), measured: { memory: 3, at: '2026-01-01' }, lastStart: { ok: true, at: '2026-01-01' } }
    assert.deepEqual(Object.keys(written(recipe)), [
      'services',
      'env',
      'install',
      'setup',
      'checks',
      'secrets',
      'caches',
      'resources',
      'missing',
      'known',
      'notes',
    ])
  })

  it('has nothing to install for a recipe that was written before it could say so', () => {
    const { install: _install, ...old } = read({ setup: ['npm ci'] })
    assert.deepEqual(written(old as Recipe).install, [])
  })
})
