import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'

/**
 * A job goes to its node, and the node's messages come back, as lines of JSON. U+2028 and U+2029 end a line for
 * some readers and are written by JSON as they are; text pasted from a web page or a PDF has them. A request, a
 * message and a recipe that hold one have to arrive whole.
 */
const LS = String.fromCharCode(0x2028)
const PS = String.fromCharCode(0x2029)

describe('a text with a line separator in it', () => {
  let factory: Factory

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } } })
  })

  after(() => factory.stop())

  it('reaches the stages as the request, comes back as the recipe, and is heard as what the operator sent back', async () => {
    factory.claude([
      { stage: 'recipe', recipe: { notes: `A plain module.${LS}Nothing to start.` } },
      { stage: 'implement', result: `Done,${PS}as asked.` },
    ])
    let task = await factory.until((await factory.request('app', `Greet more${LS}warmly.`)).id, 'review')
    assert.ok(String(factory.stages(task.id)[0].prompt).includes(`Greet more${LS}warmly.`))
    assert.equal((await factory.api('/api/config')).body.repositories[0].recipe.notes, `A plain module.${LS}Nothing to start.`)
    await factory.act(task, 'message', { text: `Warmer${LS}still.` })
    task = await factory.until(
      task.id,
      again => again.status === 'review' && factory.stages(again.id).some(call => String(call.prompt).includes(`Warmer${LS}still.`)),
    )
    assert.equal(task.error, null)
  })
})
