import type { Recipe } from "@/lib/types"

/** The part of a recipe an operator edits, as text. */
export const recipeText = (recipe: Recipe | null) =>
  JSON.stringify(
    {
      services: recipe?.services ?? [],
      env: recipe?.env ?? {},
      install: recipe?.install ?? [],
      setup: recipe?.setup ?? [],
      checks: recipe?.checks ?? [],
      secrets: recipe?.secrets ?? [],
      caches: recipe?.caches ?? [],
      ...(recipe?.resources ? { resources: recipe.resources } : {}),
      ...(recipe?.preview !== undefined ? { preview: recipe.preview } : {}),
      ...(recipe?.ci !== undefined ? { ci: recipe.ci } : {}),
      missing: recipe?.missing ?? [],
      known: recipe?.known ?? [],
      notes: recipe?.notes ?? "",
    },
    null,
    2,
  )

/** How the application is started for a preview, as the form holds it. `none` says the repository has nothing a browser could open. */
export interface PreviewDraft {
  none: boolean
  command: string
  port: string
  path: string
  timeout: string
  env: string
}

/**
 * How the repository's CI is run by a stage that checks the work, as the form holds it. `on` says it is run;
 * `looked` that the recipe said something of it before, so that turning it off says "not run" and not nothing.
 */
export interface CiDraft {
  on: boolean
  looked: boolean
  workflows: string
  runners: string
  vars: string
}

/** A service as the form holds it: every field a text, so that a half-typed number is not lost. */
export interface ServiceDraft {
  /** Stays with the service while it is renamed or moved, for React. */
  key: string
  name: string
  from: "image" | "repository"
  source: string
  command: string
  port: string
  timeout: string
  env: string
  caches: string
}

/** A recipe as the form holds it. Lists of one-line entries are texts with one entry to a line. */
export interface RecipeDraft {
  services: ServiceDraft[]
  env: string
  install: string
  setup: string
  checks: string
  caches: string
  cpus: string
  memory: string
  preview: PreviewDraft
  ci: CiDraft
  secrets: Recipe["secrets"]
  known: Recipe["known"]
  missing: string
  notes: string
}

const lines = (text: string) =>
  text
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean)

const envText = (env: Record<string, string> = {}) =>
  Object.entries(env)
    .map(([name, value]) => `${name}=${value}`)
    .join("\n")

/** `label=image` lines as a map: a runner's label, which may have a `-` or a `.` in it, and the image its jobs run in. */
function parsePairs(text: string): { pairs: Record<string, string> } | { unreadable: string } {
  const pairs: Record<string, string> = {}
  for (const line of lines(text)) {
    const at = line.indexOf("=")
    if (at < 1 || !line.slice(at + 1).trim()) return { unreadable: line }
    pairs[line.slice(0, at).trim()] = line.slice(at + 1).trim()
  }
  return { pairs }
}

/** `NAME=value` lines as a map; a line without `=` or without a name is handed back as the one that cannot be read. */
export function parseEnv(text: string): { env: Record<string, string> } | { unreadable: string } {
  const env: Record<string, string> = {}
  for (const line of lines(text)) {
    if (line.startsWith("#")) continue
    const at = line.indexOf("=")
    const name = line
      .slice(0, at)
      .replace(/^export\s+/, "")
      .trim()
    if (at < 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return { unreadable: line }
    // Quotes around a whole value are how a .env file writes it, not part of it.
    env[name] = line
      .slice(at + 1)
      .trim()
      .replace(/^(["'])(.*)\1$/, "$2")
  }
  return { env }
}

let keys = 0
export const newService = (): ServiceDraft => ({
  key: `service-${++keys}`,
  name: "",
  from: "image",
  source: "",
  command: "",
  port: "",
  timeout: "",
  env: "",
  caches: "",
})

/**
 * The editable part of a recipe, for the form. Undefined when an entry has a line break in it:
 * the form writes one entry to a line and would split it, so such a recipe is edited as JSON.
 */
export function recipeDraft(
  recipe: Pick<
    Recipe,
    "services" | "env" | "install" | "setup" | "checks" | "caches" | "resources" | "preview" | "ci" | "secrets" | "known" | "missing" | "notes"
  > | null,
): RecipeDraft | undefined {
  const services = recipe?.services ?? []
  const single = [
    ...(recipe?.install ?? []),
    ...(recipe?.setup ?? []),
    ...(recipe?.checks ?? []),
    ...(recipe?.caches ?? []),
    ...(recipe?.missing ?? []),
    ...Object.values(recipe?.env ?? {}),
    ...Object.values(recipe?.preview?.env ?? {}),
    ...(recipe?.ci?.workflows ?? []),
    ...Object.values(recipe?.ci?.runners ?? {}),
    ...Object.values(recipe?.ci?.vars ?? {}),
    ...services.flatMap(service => [...Object.values(service.env ?? {}), ...(service.caches ?? [])]),
  ]
  if (single.some(entry => entry.includes("\n"))) return undefined
  return {
    services: services.map(service => ({
      ...newService(),
      name: service.name,
      from: service.repository ? "repository" : "image",
      source: service.repository ?? service.image ?? "",
      command: service.command ?? "",
      port: service.port === undefined ? "" : String(service.port),
      timeout: service.timeout === undefined ? "" : String(service.timeout),
      env: envText(service.env),
      caches: (service.caches ?? []).join("\n"),
    })),
    env: envText(recipe?.env),
    install: (recipe?.install ?? []).join("\n"),
    setup: (recipe?.setup ?? []).join("\n"),
    checks: (recipe?.checks ?? []).join("\n"),
    caches: (recipe?.caches ?? []).join("\n"),
    cpus: recipe?.resources?.cpus === undefined ? "" : String(recipe.resources.cpus),
    memory: recipe?.resources?.memory === undefined ? "" : String(recipe.resources.memory),
    preview: {
      none: recipe?.preview === null,
      command: recipe?.preview?.command ?? "",
      port: recipe?.preview?.port === undefined ? "" : String(recipe.preview.port),
      path: recipe?.preview?.path ?? "",
      timeout: recipe?.preview?.timeout === undefined ? "" : String(recipe.preview.timeout),
      env: envText(recipe?.preview?.env),
    },
    ci: {
      on: Boolean(recipe?.ci),
      looked: recipe?.ci !== undefined,
      workflows: (recipe?.ci?.workflows ?? []).join("\n"),
      runners: envText(recipe?.ci?.runners),
      vars: envText(recipe?.ci?.vars),
    },
    secrets: (recipe?.secrets ?? []).map(secret => ({ ...secret })),
    known: (recipe?.known ?? []).map(entry => ({ ...entry })),
    missing: (recipe?.missing ?? []).join("\n"),
    notes: recipe?.notes ?? "",
  }
}

/** What the form holds, as the recipe the server takes. `unreadable` names a line of variables that is not `NAME=value`. */
export function draftRecipe(draft: RecipeDraft): { recipe: Record<string, unknown> } | { unreadable: string } {
  const own = parseEnv(draft.env)
  if ("unreadable" in own) return own
  const services: Record<string, unknown>[] = []
  for (const service of draft.services) {
    const env = parseEnv(service.env)
    if ("unreadable" in env) return env
    const caches = lines(service.caches)
    services.push({
      name: service.name.trim(),
      [service.from]: service.source.trim(),
      ...(service.command.trim() ? { command: service.command.trim() } : {}),
      ...(service.port.trim() ? { port: Number(service.port) } : {}),
      ...(Object.keys(env.env).length ? { env: env.env } : {}),
      ...(service.timeout.trim() ? { timeout: Number(service.timeout) } : {}),
      ...(caches.length ? { caches } : {}),
    })
  }
  const resources = {
    ...(draft.cpus.trim() ? { cpus: Number(draft.cpus) } : {}),
    ...(draft.memory.trim() ? { memory: Number(draft.memory) } : {}),
  }
  const shown = parseEnv(draft.preview.env)
  if ("unreadable" in shown) return shown
  // Without a command the recipe says nothing of a preview; a port left empty with one is for the server to refuse.
  const preview = draft.preview.none
    ? null
    : draft.preview.command.trim()
      ? {
          command: draft.preview.command.trim(),
          port: Number(draft.preview.port),
          ...(draft.preview.path.trim() ? { path: draft.preview.path.trim() } : {}),
          ...(Object.keys(shown.env).length ? { env: shown.env } : {}),
          ...(draft.preview.timeout.trim() ? { timeout: Number(draft.preview.timeout) } : {}),
        }
      : undefined
  const runners = parsePairs(draft.ci.runners)
  if ("unreadable" in runners) return runners
  const vars = parseEnv(draft.ci.vars)
  if ("unreadable" in vars) return vars
  // Turned off, the recipe says that the CI is not run; one that never said anything of it still says nothing.
  const ci = draft.ci.on ? { workflows: lines(draft.ci.workflows), runners: runners.pairs, vars: vars.env } : draft.ci.looked ? null : undefined
  return {
    recipe: {
      services,
      env: own.env,
      install: lines(draft.install),
      setup: lines(draft.setup),
      checks: lines(draft.checks),
      secrets: draft.secrets.filter(secret => secret.name.trim()).map(secret => ({ ...secret, name: secret.name.trim() })),
      caches: lines(draft.caches),
      ...(Object.keys(resources).length ? { resources } : {}),
      ...(preview !== undefined ? { preview } : {}),
      ...(ci !== undefined ? { ci } : {}),
      missing: lines(draft.missing),
      known: draft.known.filter(entry => entry.command.trim()),
      notes: draft.notes,
    },
  }
}
