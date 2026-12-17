import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DATA, save } from '../core/paths.ts'
import { knownList } from '../core/recipe.ts'
import type { Recipe } from '../core/recipe.ts'

/**
 * The recipes and the proposals for them, kept by the server as files, one
 * per repository.
 */

export const path = (github: string) => join(DATA, 'recipes', `${github}.json`)

export function readRecipe(github: string): Recipe | undefined {
  try {
    const recipe = JSON.parse(readFileSync(path(github), 'utf8')) as Recipe
    // Written before these parts existed.
    return {
      ...recipe,
      install: recipe.install ?? [],
      setup: recipe.setup ?? [],
      checks: recipe.checks ?? [],
      secrets: recipe.secrets ?? [],
      caches: recipe.caches ?? [],
      known: knownList(recipe.known),
    }
  } catch {
    return undefined
  }
}

export function saveRecipe(github: string, recipe: Recipe): void {
  save(path(github), JSON.stringify(recipe, null, 2))
}

/** Forget a recipe: the repository's next task works it out again. A correction proposed to it goes with it. */
export function removeRecipe(github: string): void {
  if (existsSync(path(github))) rmSync(path(github))
  removeProposal(github)
}

/**
 * A correction to a repository's recipe that a task proposed: what its stages
 * found to differ from the recipe they were given. It replaces the recipe
 * only when the operator accepts it.
 */
export interface Proposal {
  /** The task that found it. */
  task: string
  title: string
  at: string
  /** What was corrected and why, a line each, in the task's words. */
  reasons: string[]
  recipe: Recipe
}

const proposalPath = (github: string) => join(DATA, 'proposals', `${github}.json`)

export function readProposal(github: string): Proposal | undefined {
  try {
    const proposal = JSON.parse(readFileSync(proposalPath(github), 'utf8')) as Proposal
    return { ...proposal, recipe: { ...proposal.recipe, install: proposal.recipe.install ?? [], known: knownList(proposal.recipe.known) } }
  } catch {
    return undefined
  }
}

/** Keep a task's proposal. A newer one replaces the one before: it was written from the same recipe with more known. */
export function saveProposal(github: string, proposal: Proposal): void {
  save(proposalPath(github), JSON.stringify(proposal, null, 2))
}

export function removeProposal(github: string): void {
  rmSync(proposalPath(github), { force: true })
}

/** A proposal the operator has answered, kept so that the answer can be read again; the recipe itself is where the answer took effect. */
export interface Answered extends Proposal {
  github: string
  answer: 'approved' | 'rejected'
  decided_at: string
  /** The recipe as it stood when the answer was given, so that what was decided on can still be shown; null when there was none. */
  current?: Recipe | null
}

const ANSWERED = join(DATA, 'proposals-answered')

/** How many answered proposals are kept; the oldest go first. */
const KEPT = 100

export function keepAnswer(github: string, proposal: Proposal, answer: Answered['answer'], current: Recipe | undefined): void {
  const kept: Answered = { ...proposal, github, answer, decided_at: new Date().toISOString(), current: current ?? null }
  save(join(ANSWERED, `${Date.now().toString(36).padStart(9, '0')}.json`), JSON.stringify(kept, null, 2))
  for (const old of answeredFiles().slice(KEPT)) rmSync(join(ANSWERED, old), { force: true })
}

/** The files of the answered proposals, the newest first. */
function answeredFiles(): string[] {
  try {
    return readdirSync(ANSWERED)
      .filter(file => file.endsWith('.json'))
      .sort()
      .reverse()
  } catch {
    return []
  }
}

/** The proposals the operator has answered, the newest first. */
export function answered(): Answered[] {
  return answeredFiles().flatMap(file => {
    try {
      return [JSON.parse(readFileSync(join(ANSWERED, file), 'utf8')) as Answered]
    } catch {
      return []
    }
  })
}
