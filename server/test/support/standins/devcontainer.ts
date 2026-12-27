import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import { STANDINS, notUnderstood, ownState, pairs, valuesOf } from './state.ts'
import type { Container } from './state.ts'

/**
 * Stands in for the devcontainer CLI. `up` reads the configuration actor wrote for the task and notes a
 * container for it in the stand-in Docker's file; nothing is built or started. `exec` runs the command on this
 * machine, in the task's clone, as near to "inside" as a test needs: a home per container, the variables the
 * configuration and the call give it and no others, and a `PATH` that holds a few plain tools and the stand-in for
 * Claude Code and nothing else of the machine.
 */
const state = ownState()
const args = process.argv.slice(2)
const [command, ...rest] = args

if (command === '--version') {
  console.log('0.91.0')
  process.exit(0)
}
if (command !== 'up' && command !== 'exec') notUnderstood(state, 'devcontainer', args)

const folder = valuesOf(rest, '--workspace-folder')[0]
const configFile = valuesOf(rest, '--override-config')[0]
const config = JSON.parse(readFileSync(configFile, 'utf8')) as Record<string, unknown>

/** The scripts of a devcontainer that run once, when its container is created. */
const CREATION = ['onCreateCommand', 'updateContentCommand', 'postCreateCommand']

/** A line of the CLI's log, as `--log-format json` writes it to stderr. */
const log = (type: string, text: string) => process.stderr.write(`${JSON.stringify({ type, level: 2, timestamp: Date.now(), text })}\n`)

/** The task's container as Docker would name it: actor names it itself, through Compose or `docker run`. */
function nameOf(): string {
  const files = config.dockerComposeFile as string[] | undefined
  if (files) {
    const project = readFileSync(files.at(-1)!, 'utf8').match(/^name: (.+)$/m)?.[1]
    return `${project}-${String(config.service)}-1`
  }
  const runArgs = (config.runArgs as string[] | undefined) ?? []
  return runArgs[runArgs.indexOf('--name') + 1] ?? `standin-${basename(folder)}`
}

/** What a command run "inside" gets as its environment. `${localEnv:NAME}` is read from this process's own, as the CLI does. */
function inside(container: Container, given: Record<string, string> = {}): NodeJS.ProcessEnv {
  const home = join(state.dir, 'homes', container.name)
  mkdirSync(home, { recursive: true })
  const remote = Object.fromEntries(
    Object.entries((config.remoteEnv as Record<string, string> | undefined) ?? {}).map(([name, value]) => [
      name,
      value.replace(/\$\{localEnv:(\w+)\}/g, (_whole, local: string) => process.env[local] ?? ''),
    ]),
  )
  return { PATH: join(state.dir, 'inside'), HOME: home, [STANDINS]: state.dir, ACTOR_STANDIN_CONTAINER: container.name, ...remote, ...given }
}

/** A command as it is run here: a login shell's script by a plain shell, so that nothing of the machine's own profile comes in. */
function here(words: string[], container: Container): [string, string[]] {
  const [program, ...more] = words
  const tools = join(state.dir, 'inside')
  // The one place outside the clone and the home that actor names in an environment, moved under the container's own root.
  const rooted = (script: string) => script.replaceAll('/opt/actor-tools', join(state.dir, 'roots', container.name, 'opt/actor-tools'))
  if (program === 'bash' && more[0] === '-lc') return [join(tools, 'bash'), ['-c', rooted(more[1]), ...more.slice(2)]]
  return [join(tools, program), more]
}

if (command === 'up') {
  state.called('devcontainer', args, { config })
  const name = nameOf()
  const image = (config.image as string | undefined) ?? `built-${name}`
  const saved = image.startsWith('actor-env-')
  const fault = state.fault('devcontainer up', found => !found.saved || saved)
  const lacking = saved && !state.docker(docker => docker.images.some(candidate => candidate.name === image))
  if (fault || lacking) {
    const message = fault?.message ?? `Error response from daemon: No such image: ${image}`
    log('text', message)
    console.log(JSON.stringify({ outcome: 'error', message }))
    process.exit(1)
  }
  let container = state.docker(docker => docker.containers.find(candidate => candidate.labels['devcontainer.local_folder'] === folder))
  if (container) {
    // Stopped while its task waited for the operator: started as it was.
    state.docker(docker => void (docker.containers.find(candidate => candidate.id === container!.id)!.running = true))
  } else {
    if (config.build || config.dockerFile || Object.keys((config.features as object | undefined) ?? {}).length)
      log('start', 'Run: docker build -f Dockerfile .')
    log('start', config.dockerComposeFile ? 'Run: docker compose up -d' : 'Run: docker run --sig-proxy=false')
    // An environment saved as an image says of itself what it was made from; a new one is described by its configuration.
    const metadata = saved
      ? state.docker(docker => docker.images.find(candidate => candidate.name === image)!.labels['devcontainer.metadata'])
      : JSON.stringify([{ id: 'standin' }, Object.fromEntries(Object.entries(config).filter(([key]) => ['remoteUser', ...CREATION].includes(key)))])
    container = {
      id: randomBytes(6).toString('hex'),
      name,
      image,
      labels: {
        'devcontainer.local_folder': folder,
        'devcontainer.metadata': metadata,
        ...(config.dockerComposeFile ? { 'com.docker.compose.project': name.replace(/-[^-]+-1$/, '') } : {}),
      },
      running: true,
    }
    state.docker(docker => docker.containers.push(container!))
    for (const key of CREATION) {
      if (typeof config[key] !== 'string') continue
      log('text', `Running the ${key} from devcontainer.json...`)
      const [shell, script] = here(['bash', '-lc', config[key]], container)
      const ran = spawnSync(shell, script, { cwd: folder, env: inside(container), encoding: 'utf8' })
      if (ran.stdout) log('text', ran.stdout)
      if (ran.status !== 0) {
        log('text', `${key} failed with exit code ${ran.status}\n${ran.stderr}`)
        console.log(JSON.stringify({ outcome: 'error', message: `${key} failed` }))
        process.exit(1)
      }
    }
  }
  console.log(JSON.stringify({ outcome: 'success', containerId: container.id, remoteUser: 'dev', remoteWorkspaceFolder: `/workspaces/${basename(folder)}` }))
  process.exit(0)
}

// exec: everything after the flags is the command.
const flagged = ['--workspace-folder', '--override-config', '--remote-env']
let first = 0
while (flagged.includes(rest[first])) first += 2
const words = rest.slice(first)
const container = state.docker(docker => docker.containers.find(candidate => candidate.labels['devcontainer.local_folder'] === folder && candidate.running))
if (!container) {
  console.error('Error: Dev container not found.')
  process.exit(1)
}
const script = words[0] === 'bash' ? (words[2] ?? '') : ''
if (script.includes('actor-service.pid')) {
  // A recipe's service started from a repository: it would run on for ever. That it was started is noted, with its command.
  state.called('devcontainer', args, { service: words.at(-1) })
  state.docker(docker => void (docker.containers.find(candidate => candidate.id === container.id)!.labels['standin.service'] = 'running'))
  process.exit(0)
}
const env = inside(container, pairs(valuesOf(rest.slice(0, first), '--remote-env')))
if (script.includes('actor-preview.pid')) {
  // The application a preview starts: a real server on this machine (`app.ts`), when the recipe's command is
  // `standin-app`, with `--port` for the port the recipe names; any other command ends at once, as one that
  // cannot be run does.
  const command = words.at(-1) ?? ''
  state.called('devcontainer', args, { preview: command, env, container: container.name })
  rmSync(join(state.dir, `preview-${container.name}.log`), { force: true })
  const flags = command.split(/\s+/)
  const app =
    flags[0] === 'standin-app'
      ? spawn(
          process.execPath,
          [
            join(import.meta.dirname, 'app.ts'),
            state.dir,
            container.name,
            flags[flags.indexOf('--port') + 1] ?? '3000',
            ...flags.filter(flag => ['--never', '--fail'].includes(flag)),
          ],
          { detached: true, stdio: 'ignore' },
        )
      : undefined
  app?.unref()
  state.docker(docker => {
    const held = docker.containers.find(candidate => candidate.id === container.id)!
    delete held.labels['standin.preview.port']
    held.labels['standin.preview.pid'] = String(app?.pid ?? 0)
  })
  process.exit(0)
}
state.called('devcontainer', args, { exec: words, container: container.name })
const [program, given] = here(words, container)
if (!existsSync(program)) {
  console.error(`bash: ${words[0]}: command not found`)
  process.exit(127)
}
// In a group of its own, so that a stop reaches whatever the command started.
const child = spawn(program, given, { cwd: folder, env, stdio: 'inherit', detached: true })
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.on(signal, () => {
    try {
      process.kill(-child.pid!, signal)
    } catch {
      // Gone already.
    }
  })
}
child.on('close', (code, signal) => process.exit(signal ? 128 + (signal === 'SIGKILL' ? 9 : 15) : (code ?? 1)))
