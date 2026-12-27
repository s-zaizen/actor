import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { parse } from 'yaml'
import { ghEnv, higgsfieldKey } from '../core/credentials.ts'
import { SUGGESTED_SKILLS, TOOLS } from '../core/equipment.ts'
import type { Equipment, Skill, Tool } from '../core/equipment.ts'
import { run } from '../core/exec.ts'
import { parseGithub } from '../core/factory.ts'
import { Problem } from '../core/i18n.ts'
import { DATA, save } from '../core/paths.ts'

/**
 * The skills and tools of this installation: which there are and which are on. Skills are fetched from GitHub
 * with the connection actor has, at one commit, and kept in the data folder; nothing changes them until the
 * operator asks for the newest commit. The tools are the ones `core/equipment.ts` lists.
 */

const FILE = join(DATA, 'equipment.json')
const SKILLS_DIR = join(DATA, 'skills')

/** No skill is larger than this: its files travel with every job. */
const MOST_FILES = 500
const MOST_BYTES = 8 * 1024 * 1024

interface Kept {
  skills: Skill[]
  /** The tools that are on, by ID. */
  tools: string[]
}

function read(): Kept {
  try {
    const kept = JSON.parse(readFileSync(FILE, 'utf8')) as Partial<Kept>
    return { skills: kept.skills ?? [], tools: kept.tools ?? [] }
  } catch {
    return { skills: [], tools: [] }
  }
}

const write = (kept: Kept) => save(FILE, `${JSON.stringify(kept, null, 2)}\n`)

/** A name Claude Code can take as a folder, and nothing that leads out of one. */
const NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/i

async function gh<T>(path: string): Promise<T> {
  const result = await run('gh', ['api', path], { env: ghEnv() })
  if (result.code !== 0) {
    const why = result.stderr.trim().split('\n')[0]
    throw new Problem({ ja: `GitHub から読めませんでした（${path}）: ${why}`, en: `Could not read from GitHub (${path}): ${why}` })
  }
  return JSON.parse(result.stdout) as T
}

/** What the operator pasted, as a repository, a branch or commit, and a folder: `owner/repo`, its URL, or the URL of a folder in it (`…/tree/<ref>/<path>`). */
function parseSource(input: string): { github: string; ref?: string; path: string } | undefined {
  const text = input.trim().replace(/\/+$/, '')
  const tree = text.match(/^https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:tree|blob)\/([^/]+)(?:\/(.+))?$/)
  if (tree) return { github: tree[1], ref: tree[2], path: (tree[3] ?? '').replace(/\/SKILL\.md$/, '') }
  const github = parseGithub(text)
  return github ? { github, path: '' } : undefined
}

interface Tree {
  sha: string
  truncated?: boolean
  tree: { path: string; type: string; sha: string; size?: number }[]
}

/** A skill found in a repository, before it is taken. */
export interface Found {
  github: string
  sha: string
  path: string
  name: string
  description: string
  files: { path: string; size: number }[]
  scripts: boolean
  /** Its `SKILL.md`, for the operator to read before it is added. */
  text: string
}

/** What a `SKILL.md` says of itself between the `---` lines at its top. */
function headOf(text: string): { name?: string; description?: string } {
  const match = text.replace(/\r\n?/g, '\n').match(/^---\n([\s\S]*?)\n---/)
  try {
    const head = (match ? parse(match[1]) : {}) as { name?: unknown; description?: unknown } | null
    return { name: typeof head?.name === 'string' ? head.name : undefined, description: typeof head?.description === 'string' ? head.description : undefined }
  } catch {
    return {}
  }
}

const blob = async (github: string, sha: string) => Buffer.from((await gh<{ content: string }>(`repos/${github}/git/blobs/${sha}`)).content, 'base64')

/** Anything but text to read: a script, a program, or a file marked to be run. */
const isScript = (path: string) => /\.(sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|php|exe|bin)$/i.test(path) || /(^|\/)scripts?\//.test(path)

/** The skills under what the operator pasted: the folder itself when it holds a `SKILL.md`, else every folder below it that does. At most 30. */
export async function findSkills(source: string): Promise<Found[]> {
  const parsed = parseSource(source)
  if (!parsed)
    throw new Problem({
      ja: 'GitHub のリポジトリか、その中のフォルダの URL を入れてください。',
      en: 'Enter a GitHub repository, or the URL of a folder in one.',
    })
  const { github } = parsed
  const { sha } = await gh<{ sha: string }>(`repos/${github}/commits/${encodeURIComponent(parsed.ref ?? 'HEAD')}`)
  const tree = await gh<Tree>(`repos/${github}/git/trees/${sha}?recursive=1`)
  const under = (folder: string, path: string) => !folder || path.startsWith(`${folder}/`)
  const folders = tree.tree
    .filter(entry => entry.type === 'blob' && (entry.path === 'SKILL.md' || entry.path.endsWith('/SKILL.md')) && under(parsed.path, entry.path))
    .map(entry => dirname(entry.path).replace(/^\.$/, ''))
    // A skill's own folders are part of it, not skills of their own.
    .filter((folder, _, all) => !all.some(other => other !== folder && under(other, `${folder}/`) && other !== ''))
    .slice(0, 30)
  if (!folders.length) throw new Problem({ ja: 'そこに SKILL.md のあるフォルダが見つかりません。', en: 'No folder with a SKILL.md was found there.' })
  return Promise.all(
    folders.map(async folder => {
      const files = tree.tree
        .filter(entry => entry.type === 'blob' && under(folder, entry.path))
        .map(entry => ({ path: folder ? relative(folder, entry.path) : entry.path, size: entry.size ?? 0, sha: entry.sha }))
      const text = (await blob(github, files.find(file => file.path === 'SKILL.md')!.sha)).toString('utf8')
      const head = headOf(text)
      return {
        github,
        sha,
        path: folder,
        name: (folder.split('/').pop() || head.name || github.split('/')[1]).toLowerCase(),
        description: head.description ?? '',
        files: files.map(({ path, size }) => ({ path, size })),
        scripts: files.some(file => isScript(file.path)),
        text: text.slice(0, 20_000),
      }
    }),
  )
}

/** Take a skill at a commit and keep it, in place of one of the same name. It is on from then, as it was before when it replaces one. */
export async function addSkill(github: string, sha: string, path: string): Promise<Skill> {
  if (!parseGithub(github) || !/^[0-9a-f]{40}$/.test(sha))
    throw new Problem({ ja: 'リポジトリかコミットの指定が正しくありません。', en: 'The repository or the commit is not given correctly.' })
  const [found] = (await findSkills(`https://github.com/${github}/tree/${sha}/${path}`)).filter(skill => skill.path === path)
  if (!found) throw new Problem({ ja: 'そのフォルダに SKILL.md がありません。', en: 'That folder has no SKILL.md.' })
  if (!NAME.test(found.name)) throw new Problem({ ja: `スキルの名前「${found.name}」は使えません。`, en: `The skill's name "${found.name}" cannot be used.` })
  const total = found.files.reduce((sum, file) => sum + file.size, 0)
  if (found.files.length > MOST_FILES || total > MOST_BYTES) {
    throw new Problem({
      ja: `スキルが大きすぎます（${found.files.length} ファイル、${Math.round(total / 1024)} KB。上限は ${MOST_FILES} ファイル、${MOST_BYTES / 1024} KB）。`,
      en: `The skill is too large (${found.files.length} files, ${Math.round(total / 1024)} KB; at most ${MOST_FILES} files and ${MOST_BYTES / 1024} KB).`,
    })
  }
  const tree = await gh<Tree>(`repos/${github}/git/trees/${sha}?recursive=1`)
  // Written beside its place and moved there whole, so a fetch that fails halfway leaves what was there.
  const folder = join(SKILLS_DIR, found.name)
  const draft = `${folder}.${process.pid}.tmp`
  rmSync(draft, { recursive: true, force: true })
  try {
    const waiting = [...found.files]
    const fetchNext = async (): Promise<void> => {
      for (let file = waiting.pop(); file; file = waiting.pop()) {
        if (file.path.split('/').some(part => part === '..' || part === ''))
          throw new Problem({ ja: `ファイルの場所「${file.path}」は使えません。`, en: `The file's place "${file.path}" cannot be used.` })
        const { path: place } = file
        const entry = tree.tree.find(candidate => candidate.path === (path ? `${path}/${place}` : place))!
        mkdirSync(dirname(join(draft, place)), { recursive: true })
        writeFileSync(join(draft, place), await blob(github, entry.sha))
      }
    }
    // A few at a time: a skill can have hundreds of files.
    await Promise.all(Array.from({ length: 8 }, fetchNext))
    rmSync(folder, { recursive: true, force: true })
    renameSync(draft, folder)
  } finally {
    rmSync(draft, { recursive: true, force: true })
  }
  const kept = read()
  const before = kept.skills.find(skill => skill.name === found.name)
  const skill: Skill = {
    name: found.name,
    description: found.description,
    github,
    path,
    sha,
    enabled: before?.enabled ?? true,
    files: found.files.length,
    scripts: found.scripts,
  }
  write({ ...kept, skills: [...kept.skills.filter(other => other.name !== skill.name), skill].sort((a, b) => a.name.localeCompare(b.name)) })
  return skill
}

/** Take a skill again at the newest commit of where it came from. */
export async function updateSkill(name: string): Promise<Skill> {
  const skill = read().skills.find(candidate => candidate.name === name)
  if (!skill) throw new Problem({ ja: 'そのスキルはありません。', en: 'There is no such skill.' })
  const { sha } = await gh<{ sha: string }>(`repos/${skill.github}/commits/HEAD`)
  return sha === skill.sha ? skill : addSkill(skill.github, sha, skill.path)
}

export function setSkill(name: string, enabled: boolean): void {
  const kept = read()
  write({ ...kept, skills: kept.skills.map(skill => (skill.name === name ? { ...skill, enabled } : skill)) })
}

export function removeSkill(name: string): void {
  const kept = read()
  if (!kept.skills.some(skill => skill.name === name)) return
  rmSync(join(SKILLS_DIR, name), { recursive: true, force: true })
  write({ ...kept, skills: kept.skills.filter(skill => skill.name !== name) })
}

export function setTool(id: string, enabled: boolean): void {
  if (!TOOLS.some(tool => tool.id === id)) return
  const kept = read()
  write({ ...kept, tools: enabled ? [...new Set([...kept.tools, id])] : kept.tools.filter(other => other !== id) })
}

/** The server's own key a tool needs, where the server has it. The keys there are, by the variable each is set under. */
const keyOf = (tool: Tool): string | undefined => (tool.key?.server === 'ACTOR_HIGGSFIELD_KEY' ? higgsfieldKey() : undefined)

/** A tool that is on and can work: one that needs a key the server has not got is given to no task. */
const ready = (tool: Tool, on: string[]) => on.includes(tool.id) && (!tool.key || keyOf(tool) !== undefined)

/** Whether a tool is on and can work, for what the instructions say of it. */
export const toolOn = (id: string): boolean => TOOLS.some(tool => tool.id === id && ready(tool, read().tools))

/**
 * What the tools that are on add to a task's environment: each one's key, under the name the tool reads it by.
 * It travels as a repository's own values do, and a repository's value of the same name stands over it.
 */
export const toolEnv = (tools: Tool[]): Record<string, string> =>
  Object.fromEntries(tools.flatMap(tool => (tool.key && keyOf(tool) ? [[tool.key.env, keyOf(tool)!]] : [])))

/** What the settings page shows: the skills kept, the tools there are and which are on, and the skills it offers to add. */
export function equipmentView() {
  const kept = read()
  return {
    skills: kept.skills,
    tools: TOOLS.map(tool => ({
      id: tool.id,
      title: tool.title,
      description: tool.description,
      homepage: tool.homepage,
      licence: tool.licence,
      version: tool.version,
      enabled: kept.tools.includes(tool.id),
      // The variable of a key the tool needs and the server has not got: turned on, it does nothing until that is set.
      ...(tool.key && keyOf(tool) === undefined ? { missing: tool.key.server } : {}),
    })),
    suggested: SUGGESTED_SKILLS.filter(suggested => !kept.skills.some(skill => skill.github === suggested.github && skill.path === suggested.path)),
  }
}

const filesUnder = (folder: string, from = folder): string[] =>
  readdirSync(folder, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? filesUnder(join(folder, entry.name), from) : entry.isFile() ? [relative(from, join(folder, entry.name))] : [],
  )

/** What a job carries: the skills that are on, with their files, and the tools that are on. A skill whose files are gone is left out. */
export function equipment(): Equipment {
  const kept = read()
  return {
    skills: kept.skills
      .filter(skill => skill.enabled && existsSync(join(SKILLS_DIR, skill.name, 'SKILL.md')))
      .map(skill => ({
        name: skill.name,
        sha: skill.sha,
        files: filesUnder(join(SKILLS_DIR, skill.name)).map(path => ({ path, data: readFileSync(join(SKILLS_DIR, skill.name, path)).toString('base64') })),
      })),
    tools: TOOLS.filter(tool => ready(tool, kept.tools)),
  }
}
