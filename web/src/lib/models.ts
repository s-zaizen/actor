import { EFFORTS } from "@/lib/types"
import type { Harness, ListedModel, Stage } from "@/lib/types"

/** Claude Code's own names for "the newest model of this family". */
export const ALIASES = ["fable", "opus", "sonnet", "haiku"]

/** The entry of a model in the list, by its name or by Claude Code's alias for its family, which is the newest of it. A name with a slash is OpenRouter's, not the account's. */
export function listedAs(model: string | null | undefined, models: ListedModel[] | undefined): ListedModel | undefined {
  if (!model || !models) return undefined
  if (ALIASES.includes(model)) return models.find(entry => !entry.id.includes("/") && entry.id.includes(`-${model}-`))
  return models.find(entry => entry.id === model)
}

/** The efforts a model takes; null where that is not known: the agent's default model, one not in the list, one whose place does not say. */
export const effortsOf = (model: string | null | undefined, models: ListedModel[] | undefined): string[] | null => listedAs(model, models)?.efforts ?? null

/** Whether an effort may be chosen with what a model takes. */
export const takes = (efforts: string[] | null, effort: string) => efforts === null || efforts.includes(effort)

/**
 * The efforts a task may be given for every one of its stages: each stage runs on the task's own model where it
 * has one, else on the stage's, else on the definition's. Null where none of those models says what it takes.
 */
export function effortsOfTask(
  stages: Pick<Stage, "model">[],
  chosen: string | undefined,
  defined: string | null | undefined,
  models: ListedModel[] | undefined,
) {
  const each = (stages.length ? stages : [{}]).map((stage: Pick<Stage, "model">) => effortsOf(chosen ?? stage.model ?? defined, models))
  const known = each.filter(efforts => efforts !== null)
  return known.length ? EFFORTS.filter(effort => known.every(efforts => efforts.includes(effort))) : null
}

/** The agents, in the order the page offers them. */
export const HARNESSES: Harness[] = ["pi", "claude-code", "codex"]

/**
 * Where a model is asked, as the server tells: one of OpenRouter's by its name, the local model by being listed as
 * such, any other Claude's, the agent's default among them. Undefined while the list is not there.
 */
export function placeOf(model: string | null | undefined, models: ListedModel[] | undefined): ListedModel["place"] | undefined {
  if (!models) return undefined
  if (model?.startsWith("openrouter/")) return "openrouter"
  return listedAs(model, models)?.place === "own" ? "own" : "claude"
}

/**
 * Whether an agent can run a model: Claude's only on Claude Code, the local model on anything but Codex, one of
 * OpenRouter's on any, but only on pi with a provider chosen for it. Any while the place is not known.
 */
export function harnessFits(model: string | null | undefined, models: ListedModel[] | undefined, harness: Harness): boolean {
  const place = placeOf(model, models)
  if (place === "claude") return harness === "claude-code"
  if (place === "own") return harness !== "codex"
  return !model?.includes("@") || harness === "pi"
}
