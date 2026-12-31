import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { draftRecipe, parseEnv, recipeDraft } from "../src/lib/recipe.ts"

const RECIPE = {
  services: [
    { name: "db", image: "postgres:17", port: 5432, env: { POSTGRES_DB: "app" }, timeout: 60 },
    { name: "api", repository: "octocat/api", command: "npm start", caches: ["node_modules"] },
  ],
  env: { NODE_ENV: "test", DATABASE_URL: "postgres://db:5432/app?sslmode=disable" },
  install: ["sudo apt-get install -y fonts-noto"],
  setup: ["npm ci", "npm run migrate"],
  checks: ["npm test"],
  secrets: [{ name: "OPENAI_API_KEY", description: "for the summaries", required: true }],
  caches: [".npm"],
  resources: { cpus: 4, memory: 16 },
  preview: { command: "npm run dev -- --port 3000", port: 3000, path: "/dashboard", env: { BROWSER: "none" }, timeout: 120 },
  missing: ["octocat/billing"],
  known: [{ command: "npm run e2e", failure: "times out", cause: "no browser", commit: "abc1234" }],
  notes: "Run the migration first.",
}

describe("a recipe in the form", () => {
  it("comes back as it went in", () => {
    const draft = recipeDraft(RECIPE)
    assert.ok(draft)
    assert.deepEqual(draftRecipe(draft), { recipe: RECIPE })
  })

  it("leaves out what was left empty", () => {
    const draft = recipeDraft(null)
    assert.ok(draft)
    assert.deepEqual(draftRecipe(draft), {
      recipe: { services: [], env: {}, install: [], setup: [], checks: [], secrets: [], caches: [], missing: [], known: [], notes: "" },
    })
    const made = draftRecipe({ ...draft, setup: "npm ci\n\n  npm run build  \n", secrets: [{ name: " ", description: "", required: true }] })
    assert.deepEqual("recipe" in made && [made.recipe.setup, made.recipe.secrets], [["npm ci", "npm run build"], []])
  })

  it("keeps apart a preview that is not written, one that is, and a repository with nothing to show", () => {
    const draft = recipeDraft({ ...RECIPE, preview: undefined })
    assert.ok(draft)
    const made = (preview: Partial<typeof draft.preview>) => {
      const result = draftRecipe({ ...draft, preview: { ...draft.preview, ...preview } })
      return "recipe" in result ? result.recipe.preview : result
    }
    assert.equal(made({}), undefined)
    assert.equal(made({ port: "3000" }), undefined)
    assert.deepEqual(made({ command: " npm run dev ", port: "5173" }), { command: "npm run dev", port: 5173 })
    assert.equal(made({ none: true, command: "npm run dev", port: "5173" }), null)
    assert.equal(recipeDraft({ ...RECIPE, preview: null })?.preview.none, true)
    assert.deepEqual(made({ command: "npm run dev", port: "5173", env: "no name here" }), { unreadable: "no name here" })
  })

  it("keeps apart a CI that is run, one that is not, and a recipe that says nothing of it", () => {
    const ci = { workflows: [".github/workflows/ci.yml"], runners: { "big-runner-8": "ghcr.io/acme/runner:22.04" }, vars: { NODE_ENV: "test" } }
    const written = recipeDraft({ ...RECIPE, ci })
    assert.ok(written)
    assert.deepEqual(draftRecipe(written), { recipe: { ...RECIPE, ci } })
    const made = (draft: NonNullable<ReturnType<typeof recipeDraft>>, change: Partial<typeof draft.ci>) => {
      const result = draftRecipe({ ...draft, ci: { ...draft.ci, ...change } })
      return "recipe" in result ? result.recipe.ci : result
    }
    // Turned off where the recipe said how it is run: it now says that it is not.
    assert.equal(made(written, { on: false }), null)
    const silent = recipeDraft(RECIPE)
    assert.ok(silent)
    assert.deepEqual([silent.ci.on, made(silent, {})], [false, undefined])
    // Turned on with nothing written: every workflow a pull request starts, in the usual image.
    assert.deepEqual(made(silent, { on: true }), { workflows: [], runners: {}, vars: {} })
    assert.equal(recipeDraft({ ...RECIPE, ci: null })?.ci.looked, true)
    assert.deepEqual(made(silent, { on: true, runners: "no image here" }), { unreadable: "no image here" })
    assert.deepEqual(made(silent, { on: true, vars: "NODE-ENV=test" }), { unreadable: "NODE-ENV=test" })
  })

  it("is not opened for a recipe with a line break in an entry", () => {
    assert.equal(recipeDraft({ ...RECIPE, setup: ["cat <<EOF\nhello\nEOF"] }), undefined)
  })

  it("names the line of variables it cannot read", () => {
    const draft = recipeDraft(RECIPE)
    assert.ok(draft)
    assert.deepEqual(draftRecipe({ ...draft, env: "NODE_ENV=test\nnot a variable" }), { unreadable: "not a variable" })
  })
})

describe("the lines of a .env file", () => {
  it("are read as names and values", () => {
    assert.deepEqual(parseEnv('# keys\nA=1\nexport B="two words"\n\nC=x=y\nD=\n'), { env: { A: "1", B: "two words", C: "x=y", D: "" } })
  })

  it("are refused where a line has no name", () => {
    assert.deepEqual(parseEnv("=1"), { unreadable: "=1" })
    assert.deepEqual(parseEnv("1A=1"), { unreadable: "1A=1" })
  })
})
