import { t } from "@/i18n"
import type { Recipe, Service } from "@/lib/types"

export type Known = Recipe["known"][number]

/**
 * What a correction changes in a recipe, part by part: the part as it is beside the part as it would be, with the
 * entries that go and the entries that come. A recipe is lists of entries (commands, variables, services), so the
 * change is told entry by entry, under the names the recipe's form gives its parts.
 */

/** The parts of a recipe an operator edits, in the order its form shows them. */
const PARTS = {
  services: "definition.editor.services.title",
  env: "definition.editor.values.env",
  install: "definition.editor.commands.install",
  setup: "definition.editor.commands.setup",
  checks: "definition.editor.commands.checks",
  secrets: "definition.editor.values.secrets",
  resources: "definition.editor.resources.title",
  missing: "definition.editor.findings.missing",
  known: "definition.editor.findings.known",
  notes: "definition.editor.findings.notes",
} as const

export type Part = keyof typeof PARTS

export const partLabel = (part: Part) => t(PARTS[part])

export interface PartChange {
  part: Part
  /** The part as it is and as it would be, entry by entry. */
  before: string[]
  after: string[]
  /** The entries of `before` that go, and the entries of `after` that come. */
  removed: string[]
  added: string[]
}

/** A service as one entry: its name and what it is started from, then what else is said of it, a line each. */
const service = (entry: Service) =>
  [
    `${entry.name}: ${entry.repository ?? entry.image ?? ""}`,
    ...(entry.command ? [entry.command] : []),
    ...(entry.port ? [`${t("definition.editor.service.port")}: ${entry.port}`] : []),
    ...(entry.timeout ? [`${t("definition.editor.service.timeout")}: ${entry.timeout}`] : []),
    ...Object.entries(entry.env ?? {}).map(([name, value]) => `${name}=${value}`),
    ...(entry.caches ?? []),
  ].join("\n  ")

/** A known failure as one entry: its command, how it fails, then why and the commit it was seen on. */
export const knownText = (known: Known) =>
  [known.command, known.failure, [known.cause, known.commit && `(${known.commit.slice(0, 9)})`].filter(Boolean).join(" ")].filter(Boolean).join("\n  ")

/** A part of a recipe as its entries, each a text. */
function entries(recipe: Recipe, part: Part): string[] {
  switch (part) {
    case "services":
      return (recipe.services ?? []).map(service)
    case "env":
      return Object.entries(recipe.env ?? {}).map(([name, value]) => `${name}=${value}`)
    case "install":
    case "setup":
    case "checks":
    case "missing":
      return recipe[part] ?? []
    case "secrets":
      return (recipe.secrets ?? []).map(secret =>
        [secret.name, secret.required && t("definition.editor.values.required"), secret.description].filter(Boolean).join(" · "),
      )
    case "resources":
      return [
        ...(recipe.resources?.cpus ? [`${t("definition.editor.resources.cpus")}: ${recipe.resources.cpus}`] : []),
        ...(recipe.resources?.memory ? [`${t("definition.editor.resources.memory")}: ${recipe.resources.memory}`] : []),
        ...(recipe.caches ?? []),
      ]
    case "known":
      return (recipe.known ?? []).map(knownText)
    case "notes":
      return recipe.notes?.trim() ? [recipe.notes.trim()] : []
  }
}

const same = (was: string[], is: string[]) => was.length === is.length && was.every((entry, at) => entry === is[at])

/**
 * The parts in which `after` differs from `before`, with what goes and what comes in each. A part whose entries
 * are the same in another order goes and comes whole. Without a recipe before, everything in `after` comes.
 */
export function recipeChanges(before: Recipe | null, after: Recipe): PartChange[] {
  return (Object.keys(PARTS) as Part[]).flatMap(part => {
    const was = before ? entries(before, part) : []
    const is = entries(after, part)
    if (same(was, is)) return []
    const removed = was.filter(entry => !is.includes(entry))
    const added = is.filter(entry => !was.includes(entry))
    const moved = removed.length + added.length === 0
    return [{ part, before: was, after: is, removed: moved ? was : removed, added: moved ? is : added }]
  })
}

/**
 * What a correction does to the recipe of `name`, in a sentence: the entries it takes out of a part or adds to
 * it, or the parts it corrects. Without a recipe before, it writes one; where the recipe it was read against is
 * not known, it corrects the recipe.
 */
export function changeHeading(name: string, before: Recipe | null | undefined, after: Recipe): string {
  if (before === null) return t("improve.recipe.create", { name })
  const changes = before ? recipeChanges(before, after) : []
  const quoted = ({ part }: PartChange) => t("improve.quoted", { text: partLabel(part) })
  if (changes.length === 0) return t("improve.recipe.fix", { name })
  const [change] = changes
  if (changes.length === 1 && change.added.length === 0) return t("improve.recipe.drops", { part: quoted(change), count: change.removed.length })
  if (changes.length === 1 && change.removed.length === 0) return t("improve.recipe.adds", { part: quoted(change), count: change.added.length })
  return t("improve.recipe.fixParts", { parts: changes.map(quoted).join(t("improve.comma")) })
}

/** The parts that hold something and stay as they are: what a correction leaves alone. */
export function untouchedParts(before: Recipe | null, after: Recipe): Part[] {
  return (Object.keys(PARTS) as Part[]).filter(part => {
    const is = entries(after, part)
    return is.length > 0 && same(before ? entries(before, part) : [], is)
  })
}
