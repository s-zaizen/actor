import { DATA, SANDBOX } from '../support/data.ts'
import assert from 'node:assert/strict'
import { mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, it } from 'node:test'
import type { TestContext } from 'node:test'
import {
  claudeSource,
  claudeToken,
  containerEnv,
  credentials,
  ghEnv,
  gitIdentity,
  githubSource,
  githubToken,
  masked,
  openrouterModels,
  readSecrets,
  repositoryEnv,
  saveRepositoryEnv,
  saveSecrets,
} from '../../src/core/credentials.ts'

/** Where what the settings page saves is kept, readable by the operator only. */
const SECRETS = join(DATA, 'secrets.json')

// containerEnv() asks the docker command for its context unless DOCKER_HOST is set; these tests ask no Docker.
process.env.DOCKER_HOST = 'unix:///run/actor-test/docker.sock'

/** Sets environment variables for one test (undefined unsets one), and puts them back as they were when it ends. */
function withEnv(t: TestContext, values: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(values)) {
    const before = process.env[name]
    t.after(() => {
      if (before === undefined) delete process.env[name]
      else process.env[name] = before
    })
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}

// Each test starts with nothing saved.
beforeEach(() => rmSync(SECRETS, { force: true }))

describe('saveSecrets', () => {
  it('keeps what it is given, trimmed, beside what was saved before', () => {
    saveSecrets({ claudeToken: ' sk-ant-1 ' })
    saveSecrets({ githubToken: 'ghp_1', gitName: 'Actor Bot' })
    assert.deepEqual(readSecrets(), { claudeToken: 'sk-ant-1', githubToken: 'ghp_1', gitName: 'Actor Bot' })
  })

  it('removes what it is given empty', () => {
    saveSecrets({ claudeToken: 'sk-ant-1', githubToken: 'ghp_1' })
    saveSecrets({ githubToken: '  ' })
    assert.deepEqual(readSecrets(), { claudeToken: 'sk-ant-1' })
  })

  it('writes a file only its owner can read', () => {
    saveSecrets({ claudeToken: 'sk-ant-1' })
    assert.equal(statSync(SECRETS).mode & 0o777, 0o600)
  })

  it("keeps the repositories' variables when a credential changes", () => {
    saveRepositoryEnv('owner/app', 'API_KEY', 'k1')
    saveSecrets({ claudeToken: 'sk-ant-1' })
    assert.deepEqual(repositoryEnv('owner/app'), { API_KEY: 'k1' })
  })
})

describe('masked', () => {
  it("shows the prefix of a token's kind and its last four characters, and hides the rest", () => {
    assert.equal(masked('sk-ant-oat01-0123456789abcdefWXYZ'), 'sk-ant-oat01-••••WXYZ')
    assert.equal(masked('github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuvwxyz1234'), 'github_pat_••••1234')
    assert.equal(masked('sk-or-v1-0123456789abcdef0123456789abcdef'), 'sk-or-v1-••••cdef')
  })

  it('hides all but the prefix of a short one, and shows nothing of what is not set', () => {
    assert.equal(masked('ghs_standin'), 'ghs_••••')
    assert.equal(masked('secret'), '••••')
    assert.equal(masked(undefined), null)
  })
})

describe('readSecrets', () => {
  it('reads nothing saved where there is no file, or one it cannot read', () => {
    assert.deepEqual(readSecrets(), {})
    mkdirSync(DATA, { recursive: true })
    writeFileSync(SECRETS, '{ "claudeToken": ')
    assert.deepEqual(readSecrets(), {})
  })
})

describe('repositoryEnv', () => {
  it("sets a repository's variables one at a time, and removes one given an empty value", () => {
    saveRepositoryEnv('owner/app', 'API_KEY', 'k1')
    saveRepositoryEnv('owner/app', 'DATABASE_URL', 'postgres://db/app')
    saveRepositoryEnv('owner/api', 'API_KEY', 'k2')
    saveRepositoryEnv('owner/app', 'API_KEY', '')
    assert.deepEqual(repositoryEnv('owner/app'), { DATABASE_URL: 'postgres://db/app' })
    assert.deepEqual(repositoryEnv('owner/api'), { API_KEY: 'k2' })
    assert.deepEqual(repositoryEnv('owner/other'), {})
  })

  it('keeps the credentials beside them, in the same file only its owner can read', () => {
    saveSecrets({ claudeToken: 'sk-ant-1' })
    saveRepositoryEnv('owner/app', 'API_KEY', 'k1')
    assert.equal(claudeToken(), 'sk-ant-1')
    assert.equal(statSync(SECRETS).mode & 0o777, 0o600)
  })
})

describe('the Claude and GitHub tokens', () => {
  /** Each token in use, and where it comes from. */
  const tokens = () => ({ claude: [claudeToken(), claudeSource()], github: [githubToken(), githubSource()] })

  it('are the saved ones, over those of the environment', t => {
    withEnv(t, { CLAUDE_CODE_OAUTH_TOKEN: 'env-claude', GH_TOKEN: 'env-gh' })
    saveSecrets({ claudeToken: 'saved-claude', githubToken: 'saved-gh' })
    assert.deepEqual(tokens(), { claude: ['saved-claude', 'saved'], github: ['saved-gh', 'saved'] })
  })

  it('come from the environment, trimmed, when none is saved', t => {
    withEnv(t, { CLAUDE_CODE_OAUTH_TOKEN: ' env-claude ', GH_TOKEN: 'env-gh' })
    assert.deepEqual(tokens(), { claude: ['env-claude', 'env'], github: ['env-gh', 'env'] })
  })

  it('are none when nothing says one, and a blank variable says none', t => {
    withEnv(t, { CLAUDE_CODE_OAUTH_TOKEN: '  ', GH_TOKEN: '' })
    assert.deepEqual(tokens(), { claude: [undefined, undefined], github: [undefined, undefined] })
  })
})

describe('gitIdentity', () => {
  it('is the saved name and email, which only go together', t => {
    withEnv(t, { ACTOR_GIT_NAME: 'Env Bot', ACTOR_GIT_EMAIL: 'env@example.com' })
    saveSecrets({ gitName: 'Saved Bot' })
    // A name without an email is no identity: both come from the environment.
    assert.deepEqual(gitIdentity(), { name: 'Env Bot', email: 'env@example.com', source: 'env' })
    saveSecrets({ gitEmail: 'saved@example.com' })
    assert.deepEqual(gitIdentity(), { name: 'Saved Bot', email: 'saved@example.com', source: 'saved' })
  })

  it("is none, for git's own configuration to decide, when the environment has only half of it", t => {
    withEnv(t, { ACTOR_GIT_NAME: 'Env Bot', ACTOR_GIT_EMAIL: undefined })
    assert.equal(gitIdentity(), undefined)
  })
})

describe('credentials', () => {
  it('hands a node the credentials in use, wherever each comes from', t => {
    withEnv(t, { CLAUDE_CODE_OAUTH_TOKEN: 'env-claude', ACTOR_GIT_NAME: 'Env Bot', ACTOR_GIT_EMAIL: 'env@example.com' })
    saveSecrets({ githubToken: 'saved-gh' })
    assert.deepEqual(credentials(), { claudeToken: 'env-claude', githubToken: 'saved-gh', gitName: 'Env Bot', gitEmail: 'env@example.com' })
  })

  it('hands it the key for OpenRouter when one is saved, and not the models the pages offer', () => {
    saveSecrets({ openrouterKey: 'sk-or-v1-saved', openrouterModels: 'acme/coder-1 acme/plain-1' })
    assert.deepEqual(openrouterModels(), ['acme/coder-1', 'acme/plain-1'])
    assert.deepEqual(credentials(), {
      claudeToken: undefined,
      githubToken: undefined,
      gitName: undefined,
      gitEmail: undefined,
      openrouterKey: 'sk-or-v1-saved',
    })
  })
})

describe('ghEnv', () => {
  it("gives gh the token in use, over the one in the server's own environment, and the rest of that environment", t => {
    withEnv(t, { GH_TOKEN: 'env-gh' })
    saveSecrets({ githubToken: 'saved-gh' })
    assert.equal(ghEnv().GH_TOKEN, 'saved-gh')
    assert.equal(ghEnv().PATH, process.env.PATH)
  })

  it("leaves gh to the host's own login when there is no token", () => {
    assert.equal('GH_TOKEN' in ghEnv(), false)
  })
})

describe('containerEnv', () => {
  it("moves HOME into the data folder, away from the operator's own Claude settings", () => {
    assert.equal(containerEnv().HOME, join(DATA, 'home'))
    assert.equal(containerEnv().PATH, process.env.PATH)
  })

  it('keeps the Docker the commands are to use', () => {
    assert.equal(containerEnv().DOCKER_HOST, 'unix:///run/actor-test/docker.sock')
  })

  it('names no Docker host when there is no docker command to ask for one', t => {
    // Without DOCKER_HOST it asks the docker command for its context; here no docker command can be found.
    withEnv(t, { DOCKER_HOST: undefined, PATH: '/nonexistent' })
    assert.equal('DOCKER_HOST' in containerEnv(), false)
  })

  it('gives the devcontainer CLI the Claude token in use, also one that is saved and not in the environment', t => {
    withEnv(t, { CLAUDE_CODE_OAUTH_TOKEN: undefined })
    assert.equal('CLAUDE_CODE_OAUTH_TOKEN' in containerEnv(), false)
    saveSecrets({ claudeToken: 'saved-claude' })
    assert.equal(containerEnv().CLAUDE_CODE_OAUTH_TOKEN, 'saved-claude')
  })

  it("gives it the key for OpenRouter under actor's own name for it, when one is saved", () => {
    assert.equal('ACTOR_OPENROUTER_KEY' in containerEnv(), false)
    saveSecrets({ openrouterKey: 'sk-or-v1-saved' })
    assert.deepEqual([containerEnv().ACTOR_OPENROUTER_KEY, containerEnv().OPENROUTER_API_KEY], ['sk-or-v1-saved', process.env.OPENROUTER_API_KEY])
  })

  it('passes on the git configuration of the home it moves away from', t => {
    withEnv(t, { GIT_CONFIG_GLOBAL: undefined })
    // The test's own home, never the developer's.
    assert.ok(homedir().startsWith(SANDBOX), homedir())
    const gitconfig = join(homedir(), '.gitconfig')
    assert.equal('GIT_CONFIG_GLOBAL' in containerEnv(), false)
    mkdirSync(homedir(), { recursive: true })
    writeFileSync(gitconfig, '[user]\n\tname = Operator\n', { flag: 'wx' })
    t.after(() => rmSync(gitconfig))
    assert.equal(containerEnv().GIT_CONFIG_GLOBAL, gitconfig)
  })
})
