import { ownModel } from './credentials.ts'
import type { Harness } from './credentials.ts'
import { parts, routed } from './openrouter.ts'

/**
 * Where a model is asked. actor names a model by one string, in the definition, on a stage and on a task. Most
 * are Claude's, asked with the Claude account; the operator's own is asked at its address, and one whose name
 * begins with `openrouter/` at OpenRouter. This is the one place that tells them apart. What differs between
 * them follows from `kind`: on the server, how a model is listed, checked and asked a question
 * (`control/models.ts`); on a node, which agent runs a stage on it (`node/call.ts`).
 */
export type ModelSource =
  /** One of Claude's, or none named, which leaves the choice to Claude Code. */
  | { kind: 'claude'; model?: string }
  /** The operator's own: where its API is, and the name it has there. */
  | { kind: 'own'; url: string; model: string }
  /** One of OpenRouter's: its name there with the provider chosen for it, and the two apart. */
  | { kind: 'openrouter'; name: string; id: string; provider?: string }

/** Where the model of this name is asked. The operator's own goes by whatever name they gave it, so it is looked for first. */
export function sourceOf(model: string | undefined): ModelSource {
  const local = ownModel(model)
  if (local) return { kind: 'own', ...local }
  const name = routed(model)
  if (name) return { kind: 'openrouter', name, ...parts(name) }
  return { kind: 'claude', ...(model ? { model } : {}) }
}

/**
 * Whether an agent can run a model where it is asked: Claude's only Claude Code; the operator's own any but Codex,
 * which speaks only the Responses API; one of OpenRouter's any, but only pi where a provider is chosen for it.
 */
export function harnessFits(source: ModelSource, harness: Harness): boolean {
  if (source.kind === 'claude') return harness === 'claude-code'
  if (source.kind === 'own') return harness !== 'codex'
  return !source.provider || harness === 'pi'
}
