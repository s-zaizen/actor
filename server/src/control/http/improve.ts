import { Hono } from 'hono'
import { loadFactory } from '../definition.ts'
import { apply, improvements, lastLook, reject, startLook, stopLook } from '../improve.ts'
import { answered, readProposal, readRecipe } from '../recipes.ts'
import { claudeToken } from '../../core/credentials.ts'

/** Self improvement: the changes Claude Code proposed, to the definition and to the repositories' recipes, and the operator's answer to each. */
export const routes = new Hono()

/**
 * The corrections to a repository's recipe that a task proposed and the operator has not answered
 * (`/api/recipes/:name/proposal` answers one), each with the recipe as it stands (`current`), so that the page can
 * show what the correction changes.
 */
const recipeProposals = () =>
  Object.entries(loadFactory().repositories).flatMap(([name, repo]) => {
    const proposal = readProposal(repo.github)
    return proposal ? [{ name, ...proposal, current: readRecipe(repo.github) ?? null }] : []
  })

/** The ones the operator has answered, under the name each repository has now, or its GitHub name when it is no longer in the definition. */
const answeredRecipes = () => {
  const names = new Map(Object.entries(loadFactory().repositories).map(([name, repo]) => [repo.github, name]))
  return answered().map(({ github, ...proposal }) => ({ name: names.get(github) ?? github, ...proposal }))
}

routes.get('/api/improvements', c =>
  c.json({
    proposals: improvements(),
    recipes: recipeProposals(),
    answered: answeredRecipes(),
    look: lastLook() ?? null,
    signedIn: Boolean(claudeToken()),
  }),
)

/** Have Claude Code read the records and propose. Answers at once; the proposals appear when it is done. */
routes.post('/api/improvements/look', c => {
  const problem = startLook()
  return problem ? c.json({ error: problem }, 409) : c.json({ ok: true })
})

routes.post('/api/improvements/look/stop', c => {
  stopLook()
  return c.json({ ok: true })
})

routes.post('/api/improvements/:id/approve', c => {
  const problem = apply(c.req.param('id'))
  return problem ? c.json({ error: problem }, 409) : c.json({ ok: true })
})

/** Take an approved proposal out of the definition again. */
routes.post('/api/improvements/:id/revert', c => {
  const problem = apply(c.req.param('id'), true)
  return problem ? c.json({ error: problem }, 409) : c.json({ ok: true })
})

routes.post('/api/improvements/:id/reject', async c => {
  const { note = '' } = (await c.req.json().catch(() => ({}))) as { note?: string }
  const problem = reject(c.req.param('id'), String(note))
  return problem ? c.json({ error: problem }, 409) : c.json({ ok: true })
})
