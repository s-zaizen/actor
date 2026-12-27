import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'

/**
 * A command's arguments have a limit: one may be 128 KiB on Linux, and all of them together 1 MiB on macOS. A
 * command given more is not started at all. A request can be longer than that (a specification pasted whole, a
 * log), so an agent gets its prompt on its input, where there is no such limit. pi and Codex are tried with the
 * same request where they are set up (`openrouter.test.ts`).
 */
describe('a request longer than a command line can hold', () => {
  let factory: Factory

  const LONG = `Greet as all of this says.\n\n${'A line of what is wanted. '.repeat(50_000)}`.trim()

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } } })
  })

  after(() => factory.stop())

  it('reaches Claude Code whole, on its input and not among its arguments', async () => {
    assert.ok(Buffer.byteLength(LONG) > 2 ** 20)
    const task = await factory.until((await factory.request('app', LONG)).id, 'review')
    assert.equal(task.error, null)
    const [first, ...later] = factory.stages(task.id)
    assert.ok(String(first.prompt).includes(LONG))
    for (const call of [first, ...later]) assert.ok(!call.args.includes(String(call.prompt)))
  })

  it('is heard whole too when it comes as what the operator sends back', async () => {
    const [task] = (await factory.api('/api/tasks')).body
    await factory.act(task, 'message', { text: LONG })
    const again = await factory.until(
      task.id,
      now => now.status === 'review' && factory.stages(now.id).some(call => String(call.prompt).includes(`## Comments from the operator's review\n\n${LONG}`)),
    )
    assert.equal(again.error, null)
  })
})
