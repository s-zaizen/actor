import { EFFORTS } from "@/lib/types"
import type { ListedModel, Stage } from "@/lib/types"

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
