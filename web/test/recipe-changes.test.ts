import assert from "node:assert/strict"
import { describe, it } from "node:test"

import { changeHeading, partLabel, recipeChanges, untouchedParts } from "../src/features/improve/recipe-changes.ts"
import { setLanguage } from "../src/i18n.ts"
import type { Recipe } from "../src/lib/types.ts"

const RECIPE: Recipe = {
  services: [
    { name: "db", image: "postgres:17", port: 5432, env: { POSTGRES_DB: "app" }, timeout: 60 },
    { name: "api", repository: "octocat/api", command: "npm start", caches: ["node_modules"] },
  ],
  env: { NODE_ENV: "test" },
  install: ["sudo apt-get install -y fonts-noto"],
  setup: ["npm ci", "npm run migrate"],
  checks: ["npm test"],
  secrets: [{ name: "OPENAI_API_KEY", description: "for the summaries", required: true }],
  caches: [".npm"],
  resources: { cpus: 4, memory: 16 },
  missing: [],
  known: [],
  notes: "Run the migration first.",
  source: "agent",
  updatedAt: "2026-01-01T00:00:00.000Z",
}

/** The parts a correction changes, each with what goes and what comes. */
const changes = (before: Recipe | null, after: Recipe) =>
  Object.fromEntries(recipeChanges(before, after).map(({ part, removed, added }) => [part, { removed, added }]))

describe("recipeChanges", () => {
  it("finds nothing between a recipe and itself, whoever wrote it and whenever", () => {
    setLanguage("en")
    assert.deepEqual(
      recipeChanges(RECIPE, { ...RECIPE, source: "operator", updatedAt: "2026-02-02T00:00:00.000Z", measured: { memory: 3, at: "2026-02-02T00:00:00.000Z" } }),
      [],
    )
  })

  it("tells a part's change as the entries that go and the entries that come, and leaves the entries that stay", () => {
    setLanguage("en")
    assert.deepEqual(
      changes(RECIPE, {
        ...RECIPE,
        setup: ["npm ci", "npm run build"],
        checks: ["npm test", "npm run lint"],
        env: { NODE_ENV: "test", TZ: "UTC" },
        notes: "Build first.",
      }),
      {
        env: { removed: [], added: ["TZ=UTC"] },
        setup: { removed: ["npm run migrate"], added: ["npm run build"] },
        checks: { removed: [], added: ["npm run lint"] },
        notes: { removed: ["Run the migration first."], added: ["Build first."] },
      },
    )
  })

  it("names the parts in the order of the recipe's form, under the names the form gives them", () => {
    setLanguage("en")
    const found = recipeChanges(RECIPE, { ...RECIPE, notes: "", install: [], services: [] })
    assert.deepEqual(
      found.map(change => [change.part, partLabel(change.part)]),
      [
        ["services", "Started alongside"],
        ["install", "Installed once"],
        ["notes", "Notes"],
      ],
    )
    setLanguage("ja")
    assert.equal(partLabel("install"), "1 回だけのインストール")
  })

  it("tells a service, a value to be entered and a known failure each as one entry, with all that is said of it", () => {
    setLanguage("en")
    const found = changes(RECIPE, {
      ...RECIPE,
      services: [RECIPE.services[0], { ...RECIPE.services[1], command: "npm run serve" }],
      secrets: [],
      known: [{ command: "npm run e2e", failure: "times out", cause: "no browser", commit: "abc1234def5678" }],
    })
    assert.deepEqual(found.services, {
      removed: ["api: octocat/api\n  npm start\n  node_modules"],
      added: ["api: octocat/api\n  npm run serve\n  node_modules"],
    })
    assert.deepEqual(found.secrets, { removed: ["OPENAI_API_KEY · Needed to run · for the summaries"], added: [] })
    assert.deepEqual(found.known, { removed: [], added: ["npm run e2e\n  times out\n  no browser (abc1234de)"] })
  })

  it("tells what a task may use and the folders it keeps as one part", () => {
    setLanguage("en")
    assert.deepEqual(changes(RECIPE, { ...RECIPE, resources: { cpus: 4, memory: 32 }, caches: [".npm", ".cache"] }), {
      resources: { removed: ["Memory (GiB): 16"], added: ["Memory (GiB): 32", ".cache"] },
    })
  })

  it("gives each changed part as it is and as it would be, whole, beside what goes and what comes", () => {
    setLanguage("en")
    const [setup] = recipeChanges(RECIPE, { ...RECIPE, setup: ["npm ci", "npm run build"] })
    assert.deepEqual(setup, {
      part: "setup",
      before: ["npm ci", "npm run migrate"],
      after: ["npm ci", "npm run build"],
      removed: ["npm run migrate"],
      added: ["npm run build"],
    })
  })

  it("names the parts that hold something and stay as they are", () => {
    setLanguage("en")
    assert.deepEqual(untouchedParts(RECIPE, { ...RECIPE, setup: ["npm ci"], notes: "" }), ["services", "env", "install", "checks", "secrets", "resources"])
    assert.deepEqual(untouchedParts(null, RECIPE), [])
  })

  it("shows a part whole when only the order of its entries differs", () => {
    setLanguage("en")
    assert.deepEqual(changes(RECIPE, { ...RECIPE, setup: ["npm run migrate", "npm ci"] }), {
      setup: { removed: ["npm ci", "npm run migrate"], added: ["npm run migrate", "npm ci"] },
    })
  })

  it("says in a sentence what a correction does: the entries it takes out or adds, else the parts it corrects", () => {
    setLanguage("ja")
    const known = { command: "npm audit", failure: "exits with 1", cause: "an old unzipper", commit: "abc1234def5678" }
    const failing = { ...RECIPE, known: [known, { ...known, command: "npm run e2e" }] }
    assert.equal(changeHeading("acme/app", failing, { ...failing, known: [failing.known[1]] }), "「変更していなくても失敗する検査」から 1 件を外す")
    setLanguage("en")
    assert.equal(changeHeading("acme/app", RECIPE, { ...RECIPE, checks: ["npm test", "npm run lint", "npm run e2e"] }), "Add 2 to “Tests and checks”")
    assert.equal(changeHeading("acme/app", RECIPE, { ...RECIPE, setup: ["npm ci", "npm run build"] }), "Correct “Setup”")
    assert.equal(changeHeading("acme/app", RECIPE, { ...RECIPE, setup: [], notes: "" }), "Correct “Setup”, “Notes”")
    assert.equal(changeHeading("acme/app", RECIPE, RECIPE), "Correct the recipe of acme/app")
    assert.equal(changeHeading("acme/app", undefined, RECIPE), "Correct the recipe of acme/app")
    assert.equal(changeHeading("acme/app", null, RECIPE), "Write a recipe for acme/app")
  })

  it("has everything come when there was no recipe before, and takes a recipe written before a part existed", () => {
    setLanguage("en")
    const old = { ...RECIPE, install: undefined }
    assert.deepEqual(changes(old, RECIPE), { install: { removed: [], added: ["sudo apt-get install -y fonts-noto"] } })
    assert.deepEqual(
      recipeChanges(null, { ...RECIPE, services: [], secrets: [], resources: undefined, caches: [], notes: "" }).map(change => [change.part, change.added]),
      [
        ["env", ["NODE_ENV=test"]],
        ["install", ["sudo apt-get install -y fonts-noto"]],
        ["setup", ["npm ci", "npm run migrate"]],
        ["checks", ["npm test"]],
      ],
    )
  })
})
