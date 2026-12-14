import type { Recipe } from "@/lib/types"

/** The part of a recipe an operator edits, as text. */
export const recipeText = (recipe: Recipe | null) =>
  JSON.stringify(
    {
      services: recipe?.services ?? [],
      env: recipe?.env ?? {},
      setup: recipe?.setup ?? [],
      checks: recipe?.checks ?? [],
      secrets: recipe?.secrets ?? [],
      caches: recipe?.caches ?? [],
      ...(recipe?.resources ? { resources: recipe.resources } : {}),
      missing: recipe?.missing ?? [],
      known: recipe?.known ?? [],
      notes: recipe?.notes ?? "",
    },
    null,
    2,
  )
