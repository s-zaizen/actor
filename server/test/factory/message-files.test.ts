import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import { Factory } from '../support/factory.ts'
import { attachmentsOf } from '../../src/core/attachments.ts'
import type { Task } from '../../src/core/task.ts'

/**
 * Files the operator sends a task after its request, with words that send it back or that are said while a stage
 * runs: kept with the task's other attachments, in its clone before the stage that hears the words, and named to it.
 */
describe('files sent with a message', () => {
  let factory: Factory

  /** A message as the page sends one with files: the words, the files, and where each goes. */
  const send = (task: Task, text: string, files: [string, string][]) => {
    const form = new FormData()
    form.set('text', text)
    for (const [name, content] of files) form.append('files', new File([content], name))
    form.set('paths', JSON.stringify(files.map(([name]) => name)))
    return factory.api(`/api/tasks/${task.id}/message`, { body: form })
  }
  const clone = (task: Task) => join(factory.data, 'work', task.id, 'app')
  /** The prompts of the task's stages that name a file. */
  const naming = (task: Task, path: string) => factory.stages(task.id).filter(call => String(call.prompt).includes(`- .actor/attachments/${path} (`))

  before(async () => {
    factory = await Factory.start({ repositories: { 'acme/app': { 'greet.js': 'export const greet = name => `Hello, ${name}`\n' } } })
  })

  after(() => factory.stop())

  it('make no task when they come with a request and cannot be kept', async () => {
    const before = (await factory.api('/api/tasks')).body.length
    const form = new FormData()
    form.set('repo', 'app')
    form.set('prompt', 'Make the greeting quieter.')
    form.append('files', new File(['PNG'], 'shot.png'))
    form.set('paths', 'not a list')
    const refused = await factory.api('/api/tasks', { body: form })
    assert.equal(refused.status, 400)
    assert.match(refused.body.error.en, /^The attached files could not be kept: /)
    assert.equal((await factory.api('/api/tasks')).body.length, before)
  })

  describe('that send a task back', () => {
    let task: Task

    before(async () => {
      task = await factory.until((await factory.request('app', 'Make the greeting louder.')).id, 'review')
      assert.equal((await send(task, 'Like in this screenshot.', [['shot.png', 'PNG']])).status, 200)
      task = await factory.until(task.id, running => running.status === 'review' && naming(running, 'shot.png').length > 0)
    })

    it('are in the clone of the stage that does the work again, which is told where they are', () => {
      assert.equal(readFileSync(join(clone(task), '.actor/attachments/shot.png'), 'utf8'), 'PNG')
      const [again] = naming(task, 'shot.png')
      assert.match(
        again.prompt as string,
        /Like in this screenshot\.\n\nThe operator attached these files to this message\.[^\n]+\n- \.actor\/attachments\/shot\.png \(3 bytes\)/,
      )
    })

    it("are kept with the task's attachments, and shown with the words that brought them", () => {
      assert.deepEqual(attachmentsOf(task), [{ path: 'shot.png', size: 3 }])
      const feedback = factory.record(task.id).find(event => (event.data as { level?: string }).level === 'feedback')!
      assert.deepEqual(feedback.data, { type: 'actor', level: 'feedback', text: 'Like in this screenshot.', attachments: [{ path: 'shot.png', size: 3 }] })
    })

    it('keep a file sent before under its name, and come alone without words', async () => {
      assert.equal((await send(task, '', [['shot.png', 'PNG2']])).status, 200)
      task = await factory.until(task.id, running => running.status === 'review' && naming(running, 'shot-2.png').length > 0)
      assert.equal(readFileSync(join(clone(task), '.actor/attachments/shot.png'), 'utf8'), 'PNG')
      assert.equal(readFileSync(join(clone(task), '.actor/attachments/shot-2.png'), 'utf8'), 'PNG2')
    })
  })

  describe('said while a stage runs', () => {
    it('are fetched before the next stage, which hears the words with them', async () => {
      factory.claude([{ stage: 'implement', hold: 'implement' }])
      let task = await factory.request('app', 'Add a farewell.')
      await factory.eventually(() => factory.stages(task.id).some(call => call.kind === 'implement'), 'the implement stage to start')
      assert.equal((await send(task, 'The wording is in here.', [['words.txt', 'Goodbye, friend.']])).status, 200)
      factory.release('implement')
      task = await factory.until(task.id, 'review')
      const [next] = naming(task, 'words.txt')
      assert.equal(next.kind, 'verify')
      assert.match(next.prompt as string, /## Message from the operator during the run\n\nThe wording is in here\.\n\nThe operator attached these files/)
      assert.equal(readFileSync(join(clone(task), '.actor/attachments/words.txt'), 'utf8'), 'Goodbye, friend.')
    })
  })
})
