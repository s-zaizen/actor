import { knownLine } from '../core/recipe.ts'
import type { Recipe } from '../core/recipe.ts'
import type { Task } from '../core/task.ts'
import { toolsNow } from './equip.ts'
import { limits, operatorEnv, pool } from './job.ts'

/**
 * What a call is told about the task's environment, beside the agent's own instructions: what runs there, what
 * was set up, how the project is checked, what the task may use of its node, and how to work with all that.
 * The same words for every stage of a task and for every agent, so that each stage starts from what the one
 * before left in the model's cache.
 */

/** What the environment holds and how the project is checked, told to the agent in every stage. */
export function briefing(task: Task, recipe: Recipe): string {
  const lines: string[] = []
  if (recipe.services.length) {
    lines.push('These run on the same network. Connect to each with its name as the host name, not with localhost.')
    for (const service of recipe.services) {
      lines.push(`- ${service.name}${service.port ? `:${service.port}` : ''} (${service.repository ?? service.image})`)
    }
  }
  if (limits) {
    const memory = pool ? `at most ${pool.ceiling} GiB per container (estimated at ${limits.memory} GiB)` : `${limits.memory} GiB per container`
    // The CPUs are a weight (`containers.ts`). Told as a limit, a stage alone on its node holds itself to a part of it.
    lines.push(
      `This environment has ${memory} of memory, and a process that goes past it is ended. Its CPU is a share and no limit: about ${limits.cpus} cores while other tasks keep the node busy, and every core of the node while they do not. \`nproc\` and \`free\` show the whole node, so set yourself how many jobs builds and tests run at once, by the memory. Commands that do not depend on each other may run at the same time.`,
    )
  }
  // The agent waits for a command as long as the command's limit lets it, and the model is the one who sets that.
  lines.push(
    'Give a command a time limit that fits it, a few times what it should take: one that waits for something that never comes holds the stage until its limit. When a command is ended at its limit, find out what it waited for before you run it again.',
  )
  const env = Object.keys(recipe.env)
  if (env.length) lines.push(`The environment variables that say where things are, and the like, are set: ${env.join(' ')}`)
  if (recipe.install.length)
    lines.push('These were installed in the environment, and are there from its start:', ...recipe.install.map(command => `- ${command}`))
  if (recipe.setup.length) lines.push("The project's setup has been run:", ...recipe.setup.map(command => `- ${command}`))
  if (recipe.caches.length)
    lines.push(`These folders are caches shared with the other tasks of this repository. Do not delete them: ${recipe.caches.join(' ')}`)
  if (recipe.checks.length) {
    lines.push(
      'These are the tests and checks the project defines. When verifying, run the ones the change touches and report how they went:',
      ...recipe.checks.map(command => `- ${command}`),
    )
  }
  const given = operatorEnv.get(task.id) ?? {}
  const unset = recipe.secrets.filter(secret => !(secret.name in given))
  if (unset.length)
    lines.push('These values are not set, so what depends on them cannot be checked:', ...unset.map(secret => `- ${secret.name}: ${secret.description}`))
  if (recipe.missing.length) lines.push('These could not be set up:', ...recipe.missing.map(entry => `- ${entry}`))
  if (recipe.known.length) {
    lines.push(
      "Earlier tasks saw these checks fail on the unchanged code. The same failure is not the change's doing: do not chase its cause, and report it as a failure from before.",
      ...recipe.known.map(entry => `- ${knownLine(entry)}`),
    )
  }
  // A failure taken for an old one on a guess is found late: by a later stage, which runs the checks again, or by the operator.
  lines.push(
    `${recipe.known.length ? 'Any other failure' : 'No check is known to fail on the unchanged code. A failure'} counts as the change's doing until you have seen the same check fail the same way without the change: set the change aside (a stash will do), run the check, and bring the change back. A second checkout lacks what the setup installed, so a run there shows nothing. That the failing file is one the change did not touch shows nothing either: it may need what the change took away.`,
  )
  if (recipe.notes) lines.push(recipe.notes)
  for (const tool of toolsNow) lines.push(tool.briefing)
  lines.push(
    `What is said above comes from the recipe in \`${RECIPE_FILE}\` (git ignores it). When you find in your work that the recipe differs from what is there, correct that file: for example, when something listed as not set up works, a check does not run as written, or a setting is lacking. Add each check you found to fail on the unchanged code (the base commit) to \`known\`, one entry at a time, as \`{ "command": the command you ran, "failure": what fails and how many, "cause": the cause as far as it is known, else empty, "commit": the commit you checked }\` (each field a sentence at most; an older entry of one line may stay as it is). Write what you corrected and why, a line each, under \`changes\` at the top. Correct only what you have seen, never on a guess. A corrected recipe is used by later tasks once the operator has looked at it; the environment of this task does not change.`,
  )
  return ['About this environment (from actor)', ...lines].join('\n')
}

/** Where the recipe lies in the clone, for the stages to read and to correct. */
export const RECIPE_FILE = '.actor/environment.json'
