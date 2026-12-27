import '../support/data.ts'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { beforeEach, describe, it } from 'node:test'
import { designPart, forTask, loadFactory, resetFactory, saveFactory } from '../../src/control/definition.ts'
import { equipment, equipmentView, removeSkill, setSkill, setTool, toolEnv, toolOn } from '../../src/control/equipment.ts'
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

describe('a tool that needs a key', () => {
  const tool = TOOLS.find(candidate => candidate.key)!
  const shown = () => equipmentView().tools.find(candidate => candidate.id === tool.id)!

  it('is given to no task until the server has the key, and then brings the key to the task under its own name', () => {
    setTool(tool.id, true)
    try {
      delete process.env.ACTOR_HIGGSFIELD_KEY
      assert.deepEqual(equipment().tools, [])
      assert.equal(shown().enabled, true)
      assert.equal(shown().missing, 'ACTOR_HIGGSFIELD_KEY')
      assert.equal(toolOn(tool.id), false)
      // What `.env.example` has in the key's place is no key.
      process.env.ACTOR_HIGGSFIELD_KEY = 'dummy-key-id:dummy-key-secret'
      assert.deepEqual(equipment().tools, [])
      process.env.ACTOR_HIGGSFIELD_KEY = 'an-id:a-secret'
      assert.deepEqual(equipment().tools, [tool])
      assert.deepEqual(toolEnv(equipment().tools), { HF_CREDENTIALS: 'an-id:a-secret' })
      assert.equal('missing' in shown(), false)
      assert.equal(toolOn(tool.id), true)
      // A key saved from a prompt with a key of the keyboard's beside it (Home, here) is the key without that.
      process.env.ACTOR_HIGGSFIELD_KEY = 'an-id:a-secret\u001b[H'
      assert.deepEqual(toolEnv(equipment().tools), { HF_CREDENTIALS: 'an-id:a-secret' })
      process.env.ACTOR_HIGGSFIELD_KEY = '\u001b[200~an-id:a-secret\u001b[201~\r'
      assert.deepEqual(toolEnv(equipment().tools), { HF_CREDENTIALS: 'an-id:a-secret' })
      process.env.ACTOR_HIGGSFIELD_KEY = 'an-id:a-secret'
      // The page is told that there is a key, never the key.
      assert.doesNotMatch(JSON.stringify(equipmentView()), /a-secret/)
      // Turned off, the task gets neither the tool nor the key.
      setTool(tool.id, false)
      assert.deepEqual(toolEnv(equipment().tools), {})
      assert.equal(toolOn(tool.id), false)
    } finally {
      delete process.env.ACTOR_HIGGSFIELD_KEY
    }
  })

  it("has a goal's run and its tasks told how the pictures are used, only while it can work and the design is on", () => {
    const factory = loadFactory()
    saveFactory({ ...factory, automatic: { ...factory.automatic, design: true } })
    try {
      const own = () => forTask(loadFactory(), { repo: Object.keys(loadFactory().repositories)[0], role: 'factory' }).stages[0].prompt
      assert.doesNotMatch(own(), /The tool `picture` is on/)
      assert.doesNotMatch(designPart(loadFactory()), /`picture` is installed/)
      // With the tool off no word of it is left, neither its command nor where its pictures go: the shipped template
      // names neither. (Examples a goal gives to look like, pictures among them, are another matter.)
      assert.doesNotMatch(own() + designPart(loadFactory()), /`picture`|docs\/design/)
      setTool(tool.id, true)
      process.env.ACTOR_HIGGSFIELD_KEY = 'an-id:a-secret'
      // The pictures are what is built: every page is drawn, its look left to the image model, and a page that does
      // not show what its picture shows fails one of the goal's conditions.
      assert.match(own(), /The tool `picture` is on: an image model draws each page whole, and the pictures are the design the pages are built after\./)
      assert.match(own(), /name every page the goal has/)
      assert.match(own(), /nothing of how it is to look: that is the image model's to decide/)
      assert.match(own(), /name that page's picture by its file and say that the page is built after it/)
      assert.match(own(), /one of the goal's conditions is that the page, opened 1440 wide, shows what its picture shows/)
      // A page's task is told the same, and which of the two stands where they differ.
      const told = designPart(loadFactory())
      assert.match(told, /Where this task lays the ground and `picture` is installed/)
      assert.match(told, /builds the page after it: what stands where, which parts and how each looks/)
      assert.match(told, /Where the picture and DESIGN\.md say different things of how something looks, the picture stands/)
      // The theme comes from the pictures, in place of the one the template starts a project with: said here, and not in the template.
      assert.match(told, /the colours and the typeface as the theme's tokens, in place of the ones DESIGN\.md starts the project with/)
      assert.match(told, /Every later task keeps that theme, and none sets another\./)
      assert.match(told, /photographs the page 1440 wide, opens the photograph and the picture one after the other/)
      // The instructions never carry the key.
      assert.doesNotMatch(own() + designPart(loadFactory()), /a-secret/)
      delete process.env.ACTOR_HIGGSFIELD_KEY
      assert.doesNotMatch(own(), /The tool `picture` is on/)
    } finally {
      delete process.env.ACTOR_HIGGSFIELD_KEY
      resetFactory()
    }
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
