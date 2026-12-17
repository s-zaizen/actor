import '../support/data.ts'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { describe, it } from 'node:test'
import { path, readRecipe, removeRecipe, saveRecipe } from '../../src/control/recipes.ts'
import type { Recipe } from '../../src/core/recipe.ts'

/** A recipe as Claude Code works one out: a database beside the repository, and how to set up and check the project. */
const recipe = (more: Partial<Recipe> = {}): Recipe => ({
  services: [{ name: 'db', image: 'postgres:16', port: 5432, env: { POSTGRES_PASSWORD: 'postgres' } }],
  env: { DATABASE_URL: 'postgres://postgres:postgres@db:5432/app' },
  install: [],
  setup: ['npm ci', 'npm run migrate'],
  checks: ['npm test'],
  caches: ['node_modules'],
  secrets: [{ name: 'STRIPE_KEY', description: 'A test key.', required: false }],
  missing: [],
  known: [{ command: 'npm run lint', failure: '3 errors', cause: '', commit: 'abc123' }],
  notes: 'Migrate before the tests.',
  source: 'agent',
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...more,
})

/** A correction a task proposed to a repository's recipe. */
/** Leave a recipe in the data folder the way an earlier version of actor wrote it. */
function writeOld(github: string, written: unknown): void {
  mkdirSync(dirname(path(github)), { recursive: true })
  writeFileSync(path(github), JSON.stringify(written, null, 2))
}

describe('readRecipe and saveRecipe', () => {
  it('keep a recipe for each repository, and none for a repository that has not had one', () => {
    assert.equal(readRecipe('owner/none'), undefined)
    saveRecipe('owner/app', recipe())
    saveRecipe('other/app', recipe({ checks: ['cargo test'] }))
    assert.deepEqual(readRecipe('owner/app'), recipe())
    assert.deepEqual(readRecipe('other/app')?.checks, ['cargo test'])
  })

  it('replace the recipe that was there', () => {
    saveRecipe('owner/replaced', recipe())
    saveRecipe('owner/replaced', recipe({ source: 'operator', setup: ['pnpm install'] }))
    assert.deepEqual(readRecipe('owner/replaced'), recipe({ source: 'operator', setup: ['pnpm install'] }))
  })

  it('read a recipe written before some of its parts existed', () => {
    writeOld('owner/old', {
      services: [],
      env: { PORT: '3000' },
      missing: ['A paid API'],
      known: ['npm run e2e: needs a browser', 'just check'],
      notes: 'From the first version.',
      source: 'agent',
      updatedAt: '2025-01-01T00:00:00.000Z',
    })
    assert.deepEqual(readRecipe('owner/old'), {
      services: [],
      env: { PORT: '3000' },
      install: [],
      setup: [],
      checks: [],
      secrets: [],
      caches: [],
      missing: ['A paid API'],
      known: [
        { command: 'npm run e2e', failure: 'needs a browser', cause: '', commit: '' },
        { command: 'just check', failure: '', cause: '', commit: '' },
      ],
      notes: 'From the first version.',
      source: 'agent',
      updatedAt: '2025-01-01T00:00:00.000Z',
    })
  })

  it('take a file that cannot be read for no recipe: the next task works one out again', () => {
    mkdirSync(dirname(path('owner/broken')), { recursive: true })
    writeFileSync(path('owner/broken'), '{ "services": [')
    assert.equal(readRecipe('owner/broken'), undefined)
  })
})

describe('removeRecipe', () => {
  it("forgets a repository's recipe, and nothing else", () => {
    saveRecipe('owner/forget', recipe())
    saveRecipe('owner/keep', recipe())
    removeRecipe('owner/forget')
    assert.equal(readRecipe('owner/forget'), undefined)
    assert.deepEqual(readRecipe('owner/keep'), recipe())
  })

  it('does nothing where there is no recipe', () => {
    assert.doesNotThrow(() => removeRecipe('owner/nothing'))
  })
})
