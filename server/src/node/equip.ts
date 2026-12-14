import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { TOOLS_DIR, TOOLS_FALLBACK } from '../core/equipment.ts'
import type { Equipment, Tool } from '../core/equipment.ts'
import type { Filled } from '../core/report.ts'
import type { Task } from '../core/task.ts'
import { devcontainer } from './devcontainer.ts'
import { note, stopped, workDir } from './job.ts'

/**
 * Giving a task's environment its skills and tools. Skills go to Claude Code's own folder for them in the
 * environment's home, outside the clone, so they never show in a diff. Tools are installed by their scripts.
 * Neither stops a task: one that cannot be put there is said in the record, and the task runs without it.
 */

/** Where the skills lie in the clone on their way into the environment; git there ignores `.actor/`. */
const STAGING = '.actor/skills'

/** The tools installed for the task this process works on: Claude Code is told of them, and finds them on its `PATH`. */
export let toolsNow: Tool[] = []

/** The folders tools may be in, for Claude Code's `PATH`. */
export const TOOLS_PATH = `${TOOLS_DIR}/bin:${TOOLS_FALLBACK}/bin`

/**
 * Put the skills that are on into the environment and take out the ones actor put there before that are not on
 * any more: the environment lives as long as the task, and the operator may have turned one off since.
 */
async function placeSkills(task: Task, equipment: Equipment): Promise<string[]> {
  const staging = join(workDir(task), STAGING)
  rmSync(staging, { recursive: true, force: true })
  mkdirSync(staging, { recursive: true })
  for (const skill of equipment.skills) {
    for (const file of skill.files) {
      // A name or a path that leads out of the folder is not written; the server refused such a skill already.
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(skill.name) || file.path.split('/').some(part => part === '..' || part === '')) continue
      mkdirSync(dirname(join(staging, skill.name, file.path)), { recursive: true })
      writeFileSync(join(staging, skill.name, file.path), Buffer.from(file.data, 'base64'))
    }
  }
  const placed = await devcontainer(task, 'exec', [
    'bash',
    '-lc',
    [
      'set -e; s="$HOME/.claude/skills"; mkdir -p "$s"',
      'if [ -f "$s/.actor" ]; then while IFS= read -r n; do [ -n "$n" ] && rm -rf "$s/$n"; done < "$s/.actor"; fi',
      `ls -1 ${STAGING} > "$s/.actor"`,
      `cp -R ${STAGING}/. "$s/"`,
    ].join('\n'),
  ])
  rmSync(staging, { recursive: true, force: true })
  if (placed.code === 0) return equipment.skills.map(skill => `${skill.name}@${skill.sha.slice(0, 7)}`)
  note(
    task.id,
    'prepare',
    {
      ja: `スキルを環境に置けませんでした: ${placed.stderr.trim().split('\n').pop() ?? ''}`,
      en: `The skills could not be put into the environment: ${placed.stderr.trim().split('\n').pop() ?? ''}`,
    },
    'error',
  )
  return []
}

async function install(task: Task, tool: Tool): Promise<boolean> {
  note(task.id, 'prepare', { ja: `${tool.title} を環境に入れています`, en: `Installing ${tool.title} in the environment` })
  const script = [`set -e; T=${TOOLS_DIR}; { mkdir -p "$T/bin" 2>/dev/null && [ -w "$T" ]; } || T="${TOOLS_FALLBACK}"; mkdir -p "$T/bin"`, tool.install].join(
    '\n',
  )
  const result = await devcontainer(task, 'exec', ['bash', '-lc', script])
  if (stopped.has(task.id)) throw new Error('Stopped.')
  if (result.code === 0) return true
  const why = result.stderr.trim().split('\n').slice(-3).join('\n')
  note(
    task.id,
    'prepare',
    {
      ja: `${tool.title} を入れられませんでした。このタスクはそれなしで進めます。\n${why}`,
      en: `${tool.title} could not be installed. This task goes on without it.\n${why}`,
    },
    'error',
  )
  return false
}

/** Give the environment what is on, and say what it got as a section of the preparation's report. */
export async function equip(task: Task, equipment: Equipment | undefined): Promise<Filled> {
  const skills = await placeSkills(task, equipment ?? { skills: [], tools: [] })
  toolsNow = []
  for (const tool of equipment?.tools ?? []) if (await install(task, tool)) toolsNow.push(tool)
  return { title: { ja: 'スキルと道具', en: 'Skills and tools' }, type: 'list', value: [...skills, ...toolsNow.map(tool => `${tool.id} ${tool.version}`)] }
}
