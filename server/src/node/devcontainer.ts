import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { claudeToken, containerEnv, OPENROUTER_KEY, openrouterKey } from '../core/credentials.ts'
import { must, run } from '../core/exec.ts'
import { Problem, inLanguage } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { DATA } from '../core/paths.ts'
import type { Task } from '../core/task.ts'
import { containerId, megabytes, removeContainers, runtime, shares } from './containers.ts'
import type { Mount } from './containers.ts'
import { COMPOSE_WORKSPACE, environments } from './environment.ts'
import type { Environment } from './environment.ts'
import {
  carried,
  chosenEnvironment,
  installMarker,
  limits,
  note,
  operatorEnv,
  overrideConfig,
  pool,
  progress,
  projectName,
  serviceOf,
  stopped,
  track,
  workDir,
} from './job.ts'
import { COMPOSE_FILES } from './environment.ts'
import { confinement } from './containers.ts'
import { fetchSnapshot, sendSnapshot } from './snapshots.ts'

/**
 * A task's environment through the devcontainer CLI: the files that make it
 * safe to start once per task, starting it, and saving it for the
 * repository's next task.
 */

/**
 * Write the files that make an environment safe to start once per task: a
 * Compose project name of its own (Compose would otherwise name the project
 * after the folder and attach to the operator's own devcontainer of the same
 * repository), no host network and no published ports (tasks would collide
 * with each other and with the host), and the Claude login, with the key for OpenRouter when there is one.
 * The container gets an init as its first process unless the repository's devcontainer says it has one of its
 * own (`init: false`): what is left behind by a process whose parent ended first is reaped, where a command
 * such as `sleep infinity` in its place keeps every one as a zombie for the task's whole life.
 */
function writeOverride(task: Task, environment: Environment, caches: Mount[], snapshot?: string): void {
  const folder = join(workDir(task), '.devcontainer')
  mkdirSync(folder, { recursive: true })
  const config = structuredClone(environment.config)
  delete config.forwardPorts
  delete config.portsAttributes
  delete config.appPort
  if (snapshot) {
    // The saved image is the environment as it was once created: built, with its features, its creation scripts run.
    for (const key of ['build', 'dockerFile', 'context', 'features', ...CREATION]) delete config[key]
    if (!config.dockerComposeFile) config.image = snapshot
  }
  // Where the clone is inside: the place a cache's relative path starts from.
  const inside =
    environment.kind === 'compose'
      ? COMPOSE_WORKSPACE
      : typeof config.workspaceFolder === 'string'
        ? config.workspaceFolder.replaceAll('${localWorkspaceFolderBasename}', basename(workDir(task)))
        : `/workspaces/${basename(workDir(task))}`
  const mounts = caches.map(cache => ({ volume: cache.volume, target: cache.path.startsWith('/') ? cache.path : `${inside}/${cache.path}` }))
  if (config.dockerComposeFile) {
    const service = String(config.service)
    const compose = join(folder, '.actor.compose.yml')
    const lines = [`name: ${projectName(task)}`, 'services:', `  ${service}:`, '    network_mode: !reset null', '    ports: !override []']
    if (config.init !== false) lines.push('    init: true')
    if (limits) lines.push(`    mem_limit: ${megabytes()}m`, `    cpu_shares: ${shares(limits)}`)
    if (pool) lines.push(`    cgroup_parent: ${pool.parent}`)
    if (runtime) lines.push(`    runtime: ${runtime}`)
    if (snapshot) lines.push(`    image: ${snapshot}`, '    build: !reset null')
    const volumes = mounts.map(mount => `${mount.volume}:${mount.target}`)
    // A plain Compose file does not know about the clone, and its fixed names and ports are meant for one copy.
    if (environment.kind === 'compose') {
      lines.push('    container_name: !reset null')
      volumes.unshift(`${workDir(task)}:${COMPOSE_WORKSPACE}`)
    }
    if (volumes.length) lines.push('    volumes:', ...volumes.map(volume => `      - ${JSON.stringify(volume)}`))
    if (environment.kind === 'compose') {
      for (const other of environment.services?.filter(name => name !== service) ?? []) {
        lines.push(`  ${other}:`, '    ports: !override []', '    container_name: !reset null', ...(pool ? [`    cgroup_parent: ${pool.parent}`] : []))
      }
    }
    // Made by actor before the start and kept after the task: Compose must neither create nor remove them.
    if (mounts.length) lines.push('volumes:', ...mounts.flatMap(mount => [`  ${mount.volume}:`, '    external: true']))
    writeFileSync(compose, `${lines.join('\n')}\n`)
    config.dockerComposeFile = [...(config.dockerComposeFile as string[]), compose]
  } else {
    config.init ??= true
    config.mounts = [...((config.mounts as unknown[] | undefined) ?? []), ...mounts.map(mount => `source=${mount.volume},target=${mount.target},type=volume`)]
    config.runArgs = [
      ...((config.runArgs as string[] | undefined) ?? []),
      // Named as Compose would name it, so every container of a task is found by the task's name.
      ...['--name', projectName(task)],
      ...confinement(),
      ...(runtime ? [`--runtime=${runtime}`] : []),
    ]
  }
  // Resolved by the devcontainer CLI from its own environment, so no value is written here.
  config.remoteEnv = {
    ...(config.remoteEnv as Record<string, string> | undefined),
    ...Object.fromEntries(Object.keys(operatorEnv.get(task.id) ?? {}).map(name => [name, `\${localEnv:${carried(name)}}`])),
    ...(claudeToken() ? { CLAUDE_CODE_OAUTH_TOKEN: '${localEnv:CLAUDE_CODE_OAUTH_TOKEN}' } : {}),
    ...(openrouterKey() ? { [OPENROUTER_KEY]: `\${localEnv:${OPENROUTER_KEY}}` } : {}),
  }
  writeFileSync(overrideConfig(task), JSON.stringify(config, null, 2))
  const exclude = join(workDir(task), '.git', 'info', 'exclude')
  if (!readFileSync(exclude, 'utf8').includes('.actor.')) appendFileSync(exclude, '\n.devcontainer/.actor.*\n.devcontainer/devcontainer-lock.json\n/.actor/\n')
  // A cache inside the clone is not part of the change.
  for (const cache of caches) {
    if (!cache.path.startsWith('/') && !readFileSync(exclude, 'utf8').includes(`\n/${cache.path}/\n`)) appendFileSync(exclude, `/${cache.path}/\n`)
  }
}

/** The scripts of a devcontainer that run once, when its container is created. */
const CREATION = ['onCreateCommand', 'updateContentCommand', 'postCreateCommand']

/**
 * The name of the image that holds a repository's environment as it is right
 * after creation. The tag follows from what defines the environment, so a
 * change to the repository's devcontainer, Compose file or Dockerfile makes a
 * new one.
 */
async function snapshotName(task: Task, environment: Environment, github: string): Promise<string> {
  const files = await run('git', ['-C', workDir(task), 'ls-files', '-s', '--', '.devcontainer', '.devcontainer.json', 'Dockerfile', ...COMPOSE_FILES])
  const config = JSON.stringify(environment.config).replaceAll(workDir(task), '.')
  const key = createHash('sha1').update(`1\n${environment.kind}\n${config}\n${files.stdout}`).digest('hex').slice(0, 12)
  return `actor-env-${github.toLowerCase().replace(/[^a-z0-9]+/g, '-')}:${key}`
}

/**
 * The name of the image that holds that environment with what the repository's recipe has installed in it
 * (`install`): the same, with a second part that follows from those commands. A change to them makes a new one,
 * started from the environment as it was created.
 */
const installedName = (created: string, install: string[]) => `${created}-${createHash('sha1').update(JSON.stringify(install)).digest('hex').slice(0, 12)}`

/**
 * Save a task's freshly created environment as an image, so that the
 * repository's next task starts from it instead of building the image and
 * running the creation scripts again. Only the container's own files are in
 * it: not the clone, not the volumes, not what is passed in at run time.
 */
async function saveSnapshot(task: Task, image: string, github: string): Promise<void> {
  const env = containerEnv()
  note(task.id, 'prepare', { ja: '次のタスクのために、できあがった環境を保存しています', en: 'Saving the finished environment for the next task' })
  try {
    const id = await containerId(task)
    const label = (await must('docker', ['inspect', '-f', '{{index .Config.Labels "devcontainer.metadata"}}', id], { env })).trim()
    // What the devcontainer CLI would run on creation is recorded on the container; in the saved image it has been done.
    const entries = (label ? [JSON.parse(label)].flat() : []) as Record<string, unknown>[]
    const metadata = JSON.stringify(entries.map(entry => Object.fromEntries(Object.entries(entry).filter(([key]) => !CREATION.includes(key)))))
    const quoted = `"${metadata.replace(/[\\"$]/g, character => `\\${character}`)}"`
    await must('docker', ['commit', '--change', `LABEL devcontainer.metadata=${quoted}`, '--change', `LABEL actor.snapshot="${github}"`, id, image], { env })
    const kept = (await must('docker', ['inspect', '-f', '{{index .Config.Labels "devcontainer.metadata"}}', image], { env })).trim()
    if (JSON.stringify(JSON.parse(kept)) !== metadata) throw new Error("The environment's description did not survive the save.")
    // One saved environment per repository, and one more with what its recipe has installed: the older ones were
    // made from definitions, or with installs, that are gone. The one as created stays beside the one with the
    // installs: the repository as a service of another starts from it, and so does a recipe whose installs change.
    const [name, tag] = image.split(':')
    const created = `${name}:${tag.split('-')[0]}`
    const others = (await run('docker', ['images', '--format', '{{.Repository}}:{{.Tag}}', name], { env })).stdout
      .split('\n')
      .filter(other => other && other !== image && other !== created && !(image === created && other.startsWith(`${created}-`)))
    if (others.length) await run('docker', ['rmi', ...others], { env })
    sendSnapshot(image)
  } catch (error) {
    await run('docker', ['rmi', image], { env })
    const why = (error as Error).message.split('\n')[0]
    note(task.id, 'prepare', {
      ja: `環境を保存できませんでした（次のタスクも最初から作ります）: ${why}`,
      en: `The environment could not be saved (the next task creates it from the start too): ${why}`,
    })
  }
}

/**
 * Whether the environment a task would run in is saved on this node, with what its recipe installs in it: the
 * task then starts from that in seconds. Where it is not, the task makes it, which takes minutes, and a second
 * task that started beside it would make the same again (`pipeline.ts` has one of them wait for the other).
 */
export async function isSaved(task: Task, github: string, install: string[] = []): Promise<boolean> {
  const all = environments(workDir(task))
  if (!all.length) return false
  const kind = existsSync(chosenEnvironment(task)) ? readFileSync(chosenEnvironment(task), 'utf8').trim() : undefined
  const kept = all.filter(candidate => candidate.kind === kind)
  // A task that has not started yet has chosen none: any of the candidates `up` would try may be the one the
  // task before it ended in and saved (a Compose file the agent cannot run in gives way to the next). Looking
  // for the first alone would find nothing for such a repository, task after task, and each would wait for
  // the one before it through all of its start.
  const candidates = kept.length ? kept : all[0].kind === 'devcontainer' ? [all[0]] : all
  for (const environment of candidates) {
    const created = await snapshotName(task, environment, github)
    const name = install.length ? installedName(created, install) : created
    if ((await run('docker', ['image', 'inspect', name], { env: containerEnv() })).code === 0) return true
  }
  return false
}

/**
 * Save the task's environment with what its recipe had installed in it, for the repository's next task. For an
 * environment in which nothing else has happened since it was created.
 */
export async function saveInstalled(task: Task, github: string, install: string[]): Promise<void> {
  const kind = readFileSync(chosenEnvironment(task), 'utf8').trim()
  const environment = environments(workDir(task)).find(candidate => candidate.kind === kind)
  if (environment) await saveSnapshot(task, installedName(await snapshotName(task, environment, github), install), github)
}

/**
 * Run the devcontainer CLI for the task's environment. `input` is what an `exec`'s command reads on its standard
 * input: the CLI passes it on. Whatever may be long goes that way, since an argument of a command has a limit
 * (128 KiB each on Linux) past which the command is not started at all.
 */
export function devcontainer(
  task: Task,
  command: 'up' | 'exec',
  args: string[],
  onLine?: (line: string) => void,
  onErrorLine?: (line: string) => void,
  input?: string,
) {
  return run('devcontainer', [command, '--workspace-folder', workDir(task), '--override-config', overrideConfig(task), ...args], {
    env: {
      ...containerEnv(),
      ...Object.fromEntries(Object.entries(operatorEnv.get(task.id) ?? {}).map(([name, value]) => [carried(name), value])),
    },
    onLine,
    onErrorLine,
    input,
    onSpawn: track(task.id),
  })
}

/**
 * Start one environment and make sure Claude Code runs in it. Returns what went wrong, if anything did.
 * `install` is what the recipe wants installed in it: an environment saved with that is started from first, then
 * the one saved as it was created. `scratch` creates it from the repository's own definition, whatever is saved
 * here or on the server.
 */
async function provision(
  task: Task,
  environment: Environment,
  agent: boolean,
  caches: Mount[],
  github: string,
  install: string[],
  scratch = false,
): Promise<Localized | undefined> {
  const created = await snapshotName(task, environment, github)
  const installed = install.length ? installedName(created, install) : undefined
  let image: string | undefined
  for (const candidate of scratch ? [] : [...(installed ? [installed] : []), created]) {
    const here = (await run('docker', ['image', 'inspect', candidate], { env: containerEnv() })).code === 0
    // Saved on another node: taken from the server. Saved here: the server gets it if it has none.
    const saved =
      here ||
      (await fetchSnapshot(candidate, () =>
        note(task.id, 'prepare', { ja: 'ほかのノードが保存した環境を受け取っています', en: 'Taking the environment another node saved' }),
      ))
    if (here) sendSnapshot(candidate, true)
    if (saved) {
      image = candidate
      break
    }
  }
  const saved = Boolean(image)
  writeOverride(task, environment, caches, image)
  const service = serviceOf(task)
  const name = service ? { ja: `${service} の環境`, en: `the environment of ${service}` } : { ja: '環境', en: 'the environment' }
  note(task.id, 'prepare', {
    ja: `${name.ja}を起動しています: ${inLanguage(environment.label, 'ja')}${saved ? '（保存してある環境から）' : ''}`,
    en: `Starting ${name.en}: ${inLanguage(environment.label, 'en')}${saved ? ' (from the saved environment)' : ''}`,
  })
  // The CLI logs to stderr, one JSON entry per line: what it starts, and the output of each build and script.
  const log: string[] = []
  const phases = new Set<string>()
  const phase = (key: string, text: Localized) => {
    if (phases.has(key)) return
    phases.add(key)
    note(task.id, 'prepare', text)
  }
  // What it ends with is one JSON line on stdout: of a failure before any build, the only word there is.
  const outcome = (line: string) => {
    try {
      const { message, description } = JSON.parse(line) as { message?: string; description?: string }
      log.push(...[description, message].filter((part): part is string => Boolean(part?.trim()) && !log.includes(part!)))
    } catch {
      // Not the outcome.
    }
  }
  // A container the task already has is taken up again as it is: it holds the task's work, and is no environment
  // "as created" to save for the tasks to come.
  const had = await run('docker', ['ps', '-aq', '--filter', `label=devcontainer.local_folder=${workDir(task)}`], { env: containerEnv() })
  const worked = had.code === 0 && had.stdout.trim() !== ''
  const result = await devcontainer(task, 'up', ['--log-format', 'json'], outcome, line => {
    let entry: { type?: string; text?: string; name?: string }
    try {
      entry = JSON.parse(line)
    } catch {
      if (line.trim() && !/^\s+at /.test(line)) log.push(line)
      return
    }
    const text = entry.text ?? entry.name ?? ''
    // The repository's own scripts, announced by the CLI as it reaches each.
    const script = text.match(/Running the (\w+Command) from/)
    if (script)
      return phase(script[1], {
        ja: `${name.ja}の初期化スクリプトを実行しています: ${script[1]}`,
        en: `Running the creation script of ${name.en}: ${script[1]}`,
      })
    if (entry.type === 'start' || entry.type === 'progress') {
      if (/^Run: docker .*\bbuild\b/.test(text)) phase('build', { ja: `${name.ja}のイメージをビルドしています`, en: `Building the image of ${name.en}` })
      else if (/^Run: docker .*\b(pull|up -d|run)\b/.test(text) || text === 'Starting container')
        phase('start', { ja: `${name.ja}のコンテナを起動しています`, en: `Starting the container of ${name.en}` })
      return
    }
    if (entry.type === 'stop' || !text.trim()) return
    log.push(...text.split(/\r?\n/).filter(part => part.trim()))
    log.splice(0, log.length - 40)
    progress(text)
  })
  progress('')
  if (stopped.has(task.id)) throw new Error('Stopped.')
  if (result.code !== 0 && saved) {
    // The saved environment may be what is wrong; the repository's own definition decides.
    note(task.id, 'prepare', {
      ja: `保存してある環境からは起動できなかったので、最初から作り直します\n${log.slice(-5).join('\n')}`,
      en: `It could not be started from the saved environment, so it is created from the start\n${log.slice(-5).join('\n')}`,
    })
    await removeContainers(task)
    await run('docker', ['rmi', '-f', image!], { env: containerEnv() })
    return provision(task, environment, agent, caches, github, install, true)
  }
  if (result.code !== 0) {
    const tail = log.slice(-20).map(line => line.slice(0, 300))
    // A full disk shows up in many disguises; apt's is a signature error.
    const full = /no space left on device|invalid signature was encountered/i.test(log.join('\n'))
    return {
      ja: `${inLanguage(environment.label, 'ja')} を起動できませんでした。${full ? 'Docker のディスクの空きが足りないようです。' : ''}\n${tail.join('\n')}`,
      en: `Could not start ${inLanguage(environment.label, 'en')}.${full ? " Docker's disk seems to be short of room." : ''}\n${tail.join('\n')}`,
    }
  }

  await ownCaches(task, caches)
  // Inside, the bind-mounted checkout can belong to another user.
  await devcontainer(task, 'exec', ['git', 'config', '--global', '--add', 'safe.directory', '*'])
  const claude = agent ? await devcontainer(task, 'exec', ['bash', '-lc', 'PATH="$HOME/.local/bin:$PATH" command -v claude']) : undefined
  if (claude && claude.code !== 0) {
    note(task.id, 'prepare', { ja: '環境に Claude Code を入れています', en: 'Installing Claude Code in the environment' })
    // A production image may have no curl: the pipe alone would still end well, so the result is what is checked.
    const install = await devcontainer(task, 'exec', [
      'bash',
      '-lc',
      'set -o pipefail; curl -fsSL https://claude.ai/install.sh | bash && PATH="$HOME/.local/bin:$PATH" command -v claude',
    ])
    if (stopped.has(task.id)) throw new Error('Stopped.')
    // The installer says on its output what stood in its way, and nothing on its errors.
    if (install.code !== 0)
      return `Claude Code could not be installed.\n${[install.stderr.trim(), ...install.stdout.trim().split('\n').slice(-8)].filter(Boolean).join('\n')}`
  }
  // Saved before anything of this task is in it; again when Claude Code was added to a saved one.
  if (!worked && (!image || (claude && claude.code !== 0))) await saveSnapshot(task, image ?? created, github)
  // Started from the environment that was saved with what the recipe has installed: there is nothing left to install.
  if (image && image === installed) writeFileSync(installMarker(task), JSON.stringify(install))
  return undefined
}

/**
 * Give the environment's user the folders under its home that Docker made for a cache. A mount point that is not
 * in the image, and every folder above it that is not, is made as root's: a cache at `~/.local/share/pnpm/store`
 * leaves `~/.local` closed to the user, and whatever is installed there afterwards (Claude Code, for one) fails
 * with "permission denied". Done as root from outside, since the user may not be allowed to; what it cannot
 * do, it leaves as it is.
 */
async function ownCaches(task: Task, caches: Mount[]): Promise<void> {
  const paths = caches.map(cache => cache.path).filter(path => path.startsWith('/'))
  if (paths.length === 0) return
  const asked = await devcontainer(task, 'exec', ['bash', '-lc', 'echo "$(id -u):$(id -g):$HOME"'])
  const [uid, gid, home] = asked.stdout.trim().split('\n').at(-1)?.split(':') ?? []
  if (asked.code !== 0 || !home || uid === '0') return
  // From each mount point upwards, as far as the user's home: what is root's there becomes the user's.
  const script =
    'uid=$1; gid=$2; home=$3; shift 3; for dir in "$@"; do while [ "$dir" != "$home" ] && [ "${dir#"$home"/}" != "$dir" ]; do [ "$(stat -c %u "$dir" 2>/dev/null)" = 0 ] && chown "$uid:$gid" "$dir"; dir=$(dirname "$dir"); done; done'
  const id = await containerId(task).catch(() => undefined)
  if (id) await run('docker', ['exec', '-u', '0', id, 'sh', '-c', script, 'own', uid, gid, home, ...paths], { env: containerEnv() })
}

/**
 * Start the task's environment, or find it running. Safe to repeat. The first
 * time, the repository's files decide what it is; a Compose file or Dockerfile
 * that Claude Code cannot run in gives way to the next candidate. Returns the
 * one that runs. `install` is what the repository's recipe wants installed in it: where an environment was
 * saved with that, the task starts from it.
 */
export async function up(task: Task, github: string, agent = true, caches: Mount[] = [], install: string[] = []): Promise<Environment> {
  mkdirSync(join(DATA, 'home', '.claude'), { recursive: true })
  const all = environments(workDir(task))
  const kind = existsSync(chosenEnvironment(task)) ? readFileSync(chosenEnvironment(task), 'utf8').trim() : undefined
  const kept = all.filter(environment => environment.kind === kind)
  // What the repository's authors set up is used as it is; if it fails, they should hear about it.
  const candidates = kept.length ? kept : all[0].kind === 'devcontainer' ? [all[0]] : all
  for (const [index, environment] of candidates.entries()) {
    const problem = await provision(task, environment, agent, caches, github, install)
    if (!problem) {
      writeFileSync(chosenEnvironment(task), environment.kind)
      return environment
    }
    if (index === candidates.length - 1) throw new Problem(problem)
    note(task.id, 'prepare', {
      ja: `${inLanguage(environment.label, 'ja')} では動かせないので、次の候補に切り替えます`,
      en: `It cannot run in ${inLanguage(environment.label, 'en')}, so the next candidate is tried`,
    })
    await removeContainers(task)
  }
  // A repository always has a candidate: the standard image is the last.
  throw new Error('No environment to start.')
}
