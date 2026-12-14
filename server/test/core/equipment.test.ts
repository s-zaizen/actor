import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { describe, it } from 'node:test'
import { SUGGESTED_SKILLS, TOOLS } from '../../src/core/equipment.ts'
import { complete } from '../../src/core/i18n.ts'

describe('TOOLS', () => {
  it('names each tool once, describes it to the operator in every language of the pages, and briefs Claude Code on it', () => {
    assert.equal(new Set(TOOLS.map(tool => tool.id)).size, TOOLS.length)
    for (const tool of TOOLS) {
      assert.ok(complete(tool.description), tool.id)
      assert.ok(tool.briefing.trim(), tool.id)
    }
  })

  it('downloads only the release its version names, so what runs changes only with this list', () => {
    for (const tool of TOOLS) {
      const addresses = tool.install.match(/https:\/\/[^\s"]+/g) ?? []
      assert.ok(addresses.length > 0, tool.id)
      for (const address of addresses) assert.ok(address.includes(`/v${tool.version}`), `${tool.id}: ${address}`)
      assert.doesNotMatch(tool.install, /latest/, tool.id)
    }
  })

  it('installs with a script bash reads', () => {
    // `-n` reads the script without running any of it.
    for (const tool of TOOLS) {
      const read = spawnSync('bash', ['-n', '-c', tool.install], { encoding: 'utf8' })
      assert.equal(read.status, 0, `${tool.id}: ${read.stderr}`)
    }
  })
})

describe('SUGGESTED_SKILLS', () => {
  it('names a folder in a GitHub repository, and says why in every language of the pages', () => {
    for (const skill of SUGGESTED_SKILLS) {
      assert.match(skill.github, /^[\w.-]+\/[\w.-]+$/)
      assert.ok(skill.path && !skill.path.startsWith('/') && !skill.path.split('/').includes('..'), skill.path)
      assert.ok(complete(skill.why), skill.github)
    }
  })
})
