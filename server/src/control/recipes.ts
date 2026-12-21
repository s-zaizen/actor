import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { DATA, save } from '../core/paths.ts'
import { knownList } from '../core/recipe.ts'
import type { Recipe } from '../core/recipe.ts'

/** The recipes, kept by the server as files, one per repository. */

export function path(github: string): string {
  // `owner/repo` and nothing that leads out of the recipes' folder, whatever the definition was made to hold.
  if (!/^[\w.-]+\/[\w.-]+$/.test(github) || github.split('/').some(part => /^\.+$/.test(part))) throw new Error(`not a repository: ${github}`)
  return join(DATA, 'recipes', `${github}.json`)
}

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

/** Forget a recipe: the repository's next task works it out again. */
export function removeRecipe(github: string): void {
  if (existsSync(path(github))) rmSync(path(github))
}
