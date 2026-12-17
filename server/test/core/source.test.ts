import '../support/data.ts'
import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import { saveSecrets } from '../../src/core/credentials.ts'
import { sourceOf } from '../../src/core/source.ts'

describe('sourceOf', () => {
  beforeEach(() => saveSecrets({ localUrl: '', localModel: '', openrouterKey: '' }))

  it("takes a model for one of Claude's when nothing says otherwise, and none named for Claude Code's own choice", () => {
    assert.deepEqual(sourceOf('claude-opus'), { kind: 'claude', model: 'claude-opus' })
    assert.deepEqual(sourceOf(undefined), { kind: 'claude' })
    assert.deepEqual(sourceOf(''), { kind: 'claude' })
  })

  it("knows the operator's own model by the name saved for it, with where its API is", () => {
    saveSecrets({ localUrl: 'http://127.0.0.1:9', localModel: 'own-35b' })
    assert.deepEqual(sourceOf('own-35b'), { kind: 'own', url: 'http://127.0.0.1:9', model: 'own-35b' })
    assert.deepEqual(sourceOf('own-70b'), { kind: 'claude', model: 'own-70b' })
  })

  it("knows one of OpenRouter's by the start of its name, key or no key, and takes the provider chosen for it apart", () => {
    assert.deepEqual(sourceOf('openrouter/acme/coder-1'), { kind: 'openrouter', name: 'acme/coder-1', id: 'acme/coder-1' })
    assert.deepEqual(sourceOf('openrouter/acme/coder-1@swift/fast'), {
      kind: 'openrouter',
      name: 'acme/coder-1@swift/fast',
      id: 'acme/coder-1',
      provider: 'swift/fast',
    })
  })

  it("takes the operator's own model for theirs whatever its name looks like", () => {
    saveSecrets({ localUrl: 'http://127.0.0.1:9', localModel: 'openrouter/acme/coder-1' })
    assert.equal(sourceOf('openrouter/acme/coder-1').kind, 'own')
  })
})
