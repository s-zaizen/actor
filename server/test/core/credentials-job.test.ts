import { DATA } from '../support/data.ts'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import type { TestContext } from 'node:test'
import { claudeToken, containerEnv, credentials, readSecrets, useCredentials } from '../../src/core/credentials.ts'

/*
 * What a node's worker signs in with. useCredentials() holds for the rest of the process, as it does in a worker,
 * which does one job; so these tests have a file of their own, apart from those of the saved credentials.
 */

// containerEnv() asks the docker command for its context unless DOCKER_HOST is set; these tests ask no Docker.
process.env.DOCKER_HOST = 'unix:///run/actor-test/docker.sock'

/** Credentials the node has saved of its own, where a server on it would have saved them. */
function savedOnNode(secrets: Record<string, string>): void {
  mkdirSync(DATA, { recursive: true })
  writeFileSync(join(DATA, 'secrets.json'), JSON.stringify(secrets))
}

/** Sets environment variables for one test, and puts them back as they were when it ends. */
function withEnv(t: TestContext, values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values)) {
    const before = process.env[name]
    t.after(() => {
      if (before === undefined) delete process.env[name]
      else process.env[name] = before
    })
    process.env[name] = value
  }
}

describe('useCredentials', () => {
  it('makes a worker sign in with what its job brought, not with what is saved on its node', () => {
    savedOnNode({ claudeToken: 'node-claude', githubToken: 'node-gh', gitName: 'Node Bot', gitEmail: 'node@example.com' })
    const brought = { claudeToken: 'job-claude', githubToken: 'job-gh', gitName: 'Server Bot', gitEmail: 'server@example.com' }
    useCredentials(brought)
    assert.deepEqual(readSecrets(), brought)
    assert.deepEqual(credentials(), brought)
  })

  it("takes what the job brought over the node's own environment", t => {
    withEnv(t, { CLAUDE_CODE_OAUTH_TOKEN: 'node-env-claude', GH_TOKEN: 'node-env-gh', ACTOR_GIT_NAME: 'Node Bot', ACTOR_GIT_EMAIL: 'node@example.com' })
    const brought = { claudeToken: 'job-claude', githubToken: 'job-gh', gitName: 'Server Bot', gitEmail: 'server@example.com' }
    useCredentials(brought)
    assert.deepEqual(credentials(), brought)
  })

  it("gives the devcontainer CLI the job's Claude token", t => {
    withEnv(t, { CLAUDE_CODE_OAUTH_TOKEN: 'node-env-claude' })
    useCredentials({ claudeToken: 'job-claude' })
    assert.equal(claudeToken(), 'job-claude')
    assert.equal(containerEnv().CLAUDE_CODE_OAUTH_TOKEN, 'job-claude')
  })
})
