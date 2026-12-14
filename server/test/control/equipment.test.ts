import '../support/data.ts'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { beforeEach, describe, it } from 'node:test'
import { equipment, equipmentView, removeSkill, setSkill, setTool } from '../../src/control/equipment.ts'
import { SUGGESTED_SKILLS, TOOLS } from '../../src/core/equipment.ts'
import type { Skill } from '../../src/core/equipment.ts'
import { DATA } from '../../src/core/paths.ts'

/** Which skills there are and which skills and tools are on. */
const KEPT = join(DATA, 'equipment.json')

/** The skills' files, a folder each. */
const SKILLS = join(DATA, 'skills')

/** Keep a skill as `addSkill` does after fetching it: its files in a folder of its name, and its entry in the list. */
function keepSkill(name: string, files: Record<string, string | Uint8Array>, more: Partial<Skill> = {}): Skill {
  for (const [path, data] of Object.entries(files)) {
    mkdirSync(dirname(join(SKILLS, name, path)), { recursive: true })
    writeFileSync(join(SKILLS, name, path), data)
  }
  const skill: Skill = {
    name,
    description: `What ${name} is for.`,
    github: 'owner/skills',
    path: `skills/${name}`,
    sha: '0123456789abcdef0123456789abcdef01234567',
    enabled: true,
    files: Object.keys(files).length,
    scripts: false,
    ...more,
  }
  const kept = existsSync(KEPT) ? (JSON.parse(readFileSync(KEPT, 'utf8')) as { skills: Skill[]; tools: string[] }) : { skills: [], tools: [] }
  mkdirSync(DATA, { recursive: true })
  writeFileSync(KEPT, JSON.stringify({ ...kept, skills: [...kept.skills, skill].sort((a, b) => a.name.localeCompare(b.name)) }, null, 2))
  return skill
}

/** The files a job carries of a skill, as text by path. */
const filesOf = (skill: { files: { path: string; data: string }[] }) =>
  Object.fromEntries(skill.files.map(file => [file.path, Buffer.from(file.data, 'base64').toString('utf8')]))

// Each test starts from an installation that keeps no skill and has no tool on.
beforeEach(() => {
  rmSync(KEPT, { force: true })
  rmSync(SKILLS, { recursive: true, force: true })
})

describe('setTool', () => {
  it('turns a tool on and off for the jobs to come', () => {
    const [tool] = TOOLS
    setTool(tool.id, true)
    assert.deepEqual(equipment().tools, [tool])
    setTool(tool.id, false)
    assert.deepEqual(equipment().tools, [])
  })

  it('keeps each tool that is on once, and no tool it does not know', () => {
    const [tool] = TOOLS
    setTool(tool.id, true)
    setTool(tool.id, true)
    setTool('no-such-tool', true)
    assert.deepEqual((JSON.parse(readFileSync(KEPT, 'utf8')) as { tools: string[] }).tools, [tool.id])
  })
})

describe('equipmentView', () => {
  it('shows every tool there is, whether it is on, and not how it is installed', () => {
    const [first, ...rest] = TOOLS
    setTool(first.id, true)
    const tools = equipmentView().tools
    assert.deepEqual(
      tools.map(tool => [tool.id, tool.enabled]),
      [[first.id, true], ...rest.map(tool => [tool.id, false])],
    )
    assert.ok(tools.every(tool => !('install' in tool) && !('briefing' in tool)))
  })

  it('shows nothing kept and every tool off on an installation that has kept nothing', () => {
    const view = equipmentView()
    assert.deepEqual(view.skills, [])
    assert.ok(view.tools.every(tool => !tool.enabled))
    assert.deepEqual(view.suggested, SUGGESTED_SKILLS)
  })

  it('shows the skills kept, on or off', () => {
    const on = keepSkill('review', { 'SKILL.md': 'Review the diff.' })
    const off = keepSkill('tidy', { 'SKILL.md': 'Tidy up.' }, { enabled: false })
    assert.deepEqual(equipmentView().skills, [on, off])
  })

  it('offers the suggested skills that are not kept already', () => {
    const [suggested] = SUGGESTED_SKILLS
    // Another folder of the same repository is another skill.
    keepSkill('neighbour', { 'SKILL.md': 'Next door.' }, { github: suggested.github, path: `${suggested.path}-neighbour` })
    assert.deepEqual(equipmentView().suggested, SUGGESTED_SKILLS)
    keepSkill('guidance', { 'SKILL.md': 'Look it up.' }, { github: suggested.github, path: suggested.path })
    assert.deepEqual(
      equipmentView().suggested,
      SUGGESTED_SKILLS.filter(other => other !== suggested),
    )
  })

  it('reads a list kept before there were tools', () => {
    mkdirSync(join(SKILLS, 'early'), { recursive: true })
    writeFileSync(join(SKILLS, 'early', 'SKILL.md'), 'From before the tools.')
    const early: Skill = { name: 'early', description: '', github: 'owner/skills', path: 'early', sha: 'f'.repeat(40), enabled: true, files: 1, scripts: false }
    writeFileSync(KEPT, JSON.stringify({ skills: [early] }))
    assert.deepEqual(equipmentView().skills, [early])
    assert.ok(equipmentView().tools.every(tool => !tool.enabled))
    assert.deepEqual(
      equipment().skills.map(skill => skill.name),
      ['early'],
    )
  })
})

describe('equipment', () => {
  it('carries each skill that is on with all its files, whole, and the tools that are on', () => {
    const logo = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
    const skill = keepSkill('review', {
      'SKILL.md': '---\nname: review\n---\nRead the diff first.',
      'references/checklist.md': '- Tests ran.',
      'scripts/lint.sh': '#!/bin/sh\nexit 0\n',
      'assets/logo.png': logo,
    })
    const [tool] = TOOLS
    setTool(tool.id, true)
    const carried = equipment()
    assert.deepEqual(
      carried.skills.map(entry => [entry.name, entry.sha]),
      [[skill.name, skill.sha]],
    )
    const files = filesOf(carried.skills[0])
    assert.deepEqual(Object.keys(files).sort(), ['SKILL.md', 'assets/logo.png', 'references/checklist.md', 'scripts/lint.sh'])
    assert.equal(files['references/checklist.md'], '- Tests ran.')
    assert.deepEqual(new Uint8Array(Buffer.from(carried.skills[0].files.find(file => file.path === 'assets/logo.png')!.data, 'base64')), logo)
    assert.deepEqual(carried.tools, [tool])
  })

  it('leaves out a skill whose files are gone, which the page still lists', () => {
    keepSkill('vanished', { 'SKILL.md': 'Soon gone.' })
    keepSkill('headless', { 'notes.md': 'A folder without its SKILL.md.' })
    rmSync(join(SKILLS, 'vanished'), { recursive: true })
    assert.deepEqual(equipment().skills, [])
    assert.deepEqual(
      equipmentView().skills.map(skill => skill.name),
      ['headless', 'vanished'],
    )
  })
})

describe('setSkill', () => {
  it('turns a skill off and on again: a job carries it only while it is on', () => {
    keepSkill('toggle', { 'SKILL.md': 'On and off.' })
    setSkill('toggle', false)
    assert.deepEqual(equipment().skills, [])
    assert.equal(equipmentView().skills[0].enabled, false)
    setSkill('toggle', true)
    assert.deepEqual(
      equipment().skills.map(skill => skill.name),
      ['toggle'],
    )
  })

  it('changes nothing for a skill it does not keep', () => {
    const kept = keepSkill('steady', { 'SKILL.md': 'Steady.' })
    setSkill('no-such-skill', false)
    assert.deepEqual(equipmentView().skills, [kept])
  })
})

describe('removeSkill', () => {
  it('removes a skill and its files, and keeps the others', () => {
    const stays = keepSkill('stays', { 'SKILL.md': 'Stays.' })
    keepSkill('goes', { 'SKILL.md': 'Goes.', 'more/notes.md': 'And its notes.' })
    removeSkill('goes')
    assert.deepEqual(equipmentView().skills, [stays])
    assert.equal(existsSync(join(SKILLS, 'goes')), false)
    assert.deepEqual(
      equipment().skills.map(skill => skill.name),
      ['stays'],
    )
  })

  it('touches nothing for a name it does not keep, such as one that leads out of the skills folder', () => {
    const kept = keepSkill('safe', { 'SKILL.md': 'Safe.' })
    removeSkill('..')
    removeSkill('no-such-skill')
    assert.ok(existsSync(join(SKILLS, 'safe', 'SKILL.md')))
    assert.deepEqual(equipmentView().skills, [kept])
  })
})
