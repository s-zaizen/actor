import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { basename, join } from 'node:path'
import { GIB, notUnderstood, ownState, pairs, valuesOf } from './state.ts'
import type { Container, Docker } from './state.ts'

/**
 * Stands in for the `docker` command, as far as actor uses it. It runs nothing: containers, volumes, images and
 * networks are entries in a file, which the stand-in for the devcontainer CLI and the test read and write too.
 * What actor asks that is not known here ends with an error and is noted, so a test fails where actor has
 * learnt a call the stand-in lacks.
 */
const state = ownState()
const args = process.argv.slice(2)
const [command, ...rest] = args
state.called('docker', args)

const out = (text: string) => process.stdout.write(text.endsWith('\n') || text === '' ? text : `${text}\n`)
const fail = (text: string, code = 1): never => {
  console.error(text)
  process.exit(code)
}

/** What follows the flags: `docker rm -fv a b` → `a`, `b`. `taking` are the flags that have a value. */
function operands(list: string[], taking: string[] = []): string[] {
  const found: string[] = []
  for (let index = 0; index < list.length; index++) {
    if (taking.includes(list[index])) index++
    else if (!list[index].startsWith('-')) found.push(list[index])
  }
  return found
}

/** Whether something with these labels and this name passes `--filter`s as Docker reads them. */
function passes(filters: string[], item: { name: string; labels: Record<string, string> }): boolean {
  return filters.every(filter => {
    const [kind, ...parts] = filter.split('=')
    const value = parts.join('=')
    if (kind === 'label') {
      const at = value.indexOf('=')
      return at === -1 ? value in item.labels : item.labels[value.slice(0, at)] === value.slice(at + 1)
    }
    if (kind === 'name') return new RegExp(value).test(item.name)
    // An image's name against a pattern with `*`.
    if (kind === 'reference') return new RegExp(`^${value.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}(:|$)`).test(item.name)
    return notUnderstood(state, 'docker', args)
  })
}

/** Whether a container is the one a command names: by its name, its ID or the start of it. */
const named = (container: Container, name: string) => container.name === name || container.id === name || (name.length >= 6 && container.id.startsWith(name))

const find = (docker: Docker, name: string): Container | undefined => docker.containers.find(container => named(container, name))

/** A label's value as `docker commit --change` writes it: `LABEL key="va\"lue"`. */
function labelOf(change: string): [string, string] {
  const match = change.match(/^LABEL ([\w.-]+)=([\s\S]*)$/)
  if (!match) return notUnderstood(state, 'docker', args)
  const value = match[2].startsWith('"') ? match[2].slice(1, -1).replace(/\\([\s\S])/g, '$1') : match[2]
  return [match[1], value]
}

const kib = (bytes: number) => Math.round(bytes / 1024)

switch (command) {
  case '--version':
    out('Docker version 27.0.0, build standin')
    break

  // Which daemon the CLI talks to; actor passes it on when it has moved HOME.
  case 'context':
    out('')
    break

  case 'info':
    out(state.docker(docker => `${docker.machine.cpus} ${docker.machine.memory}`))
    break

  case 'run': {
    const script = rest.at(-1) ?? ''
    if (rest.includes('busybox') && script.includes('df -Pk')) {
      // actor asks a throwaway container what the machine has.
      const { machine } = state.docker(docker => docker)
      const lines = [
        `overlay ${kib(machine.disk.total)} ${kib(machine.disk.total - machine.disk.free)} ${kib(machine.disk.free)} 20% /`,
        `MemAvailable:   ${kib(machine.available)} kB`,
        `${machine.load.toFixed(2)} 0.40 0.30 1/100 4242`,
      ]
      const pool = script.match(/\/host\/cgroup\/(\S+)\/memory\.max/)
      if (pool) lines.push(String(state.read<Record<string, number>>('pools', {})[pool[1]] ?? 'max'))
      out(lines.join('\n'))
    } else if (rest.includes('busybox')) {
      // Opening a new cache to the environment's user.
    } else if (rest.includes('-d')) {
      // A service of a recipe, from an image; or the container a repository's CI is run in, with a Docker of its own.
      const [image] = operands(rest, ['--name', '--label', '--network', '--network-alias', '-e', '-v'])
      const container: Container = {
        id: randomBytes(6).toString('hex'),
        name: valuesOf(rest, '--name')[0],
        image,
        labels: { ...pairs(valuesOf(rest, '--label')), 'standin.alias': valuesOf(rest, '--network-alias')[0] ?? '' },
        running: true,
      }
      state.docker(docker => docker.containers.push(container))
      out(container.id)
    } else notUnderstood(state, 'docker', args)
    break
  }

  case 'volume': {
    const [verb, ...more] = rest
    if (verb === 'inspect') {
      if (!state.docker(docker => docker.volumes.some(volume => volume.name === more[0]))) fail(`Error response from daemon: get ${more[0]}: no such volume`)
      out('[]')
    } else if (verb === 'create') {
      const name = operands(more, ['--label'])[0]
      state.docker(docker => docker.volumes.push({ name, labels: pairs(valuesOf(more, '--label')) }))
      out(name)
    } else if (verb === 'ls') {
      const volumes = state.docker(docker => docker.volumes.filter(volume => passes(valuesOf(more, '--filter'), volume)))
      const format = valuesOf(more, '--format')[0]
      out(
        volumes
          .map(volume => (format ? [volume.name, volume.labels['actor.repository'] ?? '', volume.labels['actor.path'] ?? ''].join('\t') : volume.name))
          .join('\n'),
      )
    } else if (verb === 'rm') {
      const names = operands(more)
      const missing = state.docker(docker => {
        const lacking = names.filter(name => !docker.volumes.some(volume => volume.name === name))
        docker.volumes = docker.volumes.filter(volume => !names.includes(volume.name))
        return lacking
      })
      if (missing.length && !more.includes('-f')) fail(`Error response from daemon: get ${missing[0]}: no such volume`)
    } else notUnderstood(state, 'docker', args)
    break
  }

  case 'images': {
    const reference = operands(rest, ['--filter', '--format'])[0]
    const images = state.docker(docker =>
      docker.images.filter(image => passes(valuesOf(rest, '--filter'), image) && (!reference || image.name.split(':')[0] === reference)),
    )
    const format = valuesOf(rest, '--format')[0] ?? ''
    out(images.map(image => (format.includes('.Label') ? [image.name, image.labels['actor.snapshot'] ?? '', image.size].join('\t') : image.name)).join('\n'))
    break
  }

  case 'image':
    if (rest[0] !== 'inspect') notUnderstood(state, 'docker', args)
    if (!state.docker(docker => docker.images.some(image => image.name === rest[1]))) fail(`Error response from daemon: No such image: ${rest[1]}`)
    out('[]')
    break

  case 'inspect': {
    const format = valuesOf(rest, '-f')[0] ?? ''
    const name = operands(rest, ['-f'])[0]
    const found = state.docker(docker => find(docker, name) ?? docker.images.find(image => image.name === name))
    if (!found) fail(`Error: No such object: ${name}`)
    const label = format.match(/index \.Config\.Labels "([^"]+)"/)
    if (label) out(found!.labels[label[1]] ?? '')
    else if (format.includes('.State.Running')) out(String('running' in found! && found.running))
    else notUnderstood(state, 'docker', args)
    break
  }

  case 'commit': {
    const [id, image] = operands(rest, ['--change'])
    const labels = Object.fromEntries(valuesOf(rest, '--change').map(labelOf))
    state.docker(docker => {
      if (!find(docker, id)) fail(`Error response from daemon: No such container: ${id}`)
      docker.images = [...docker.images.filter(other => other.name !== image), { name: image, labels, size: '1.2GB' }]
    })
    out(`sha256:${randomBytes(8).toString('hex')}`)
    break
  }

  case 'rmi': {
    const names = operands(rest)
    const missing = state.docker(docker => {
      const lacking = names.filter(name => !docker.images.some(image => image.name === name))
      docker.images = docker.images.filter(image => !names.includes(image.name))
      return lacking
    })
    if (missing.length && !rest.includes('-f')) fail(`Error response from daemon: No such image: ${missing[0]}`)
    break
  }

  case 'ps': {
    const all = rest.some(arg => /^-[a-z]*a/.test(arg))
    const found = state.docker(docker => docker.containers.filter(container => (all || container.running) && passes(valuesOf(rest, '--filter'), container)))
    out(found.map(container => (valuesOf(rest, '--format')[0]?.includes('.Names') ? container.name : container.id)).join('\n'))
    break
  }

  case 'rm': {
    const names = operands(rest)
    state.docker(docker => {
      docker.containers = docker.containers.filter(container => !names.some(name => named(container, name)))
    })
    break
  }

  case 'stop':
  case 'start': {
    const names = operands(rest)
    const missing = state.docker(docker => {
      const lacking = names.filter(name => !find(docker, name))
      for (const name of names) {
        const container = find(docker, name)
        if (container) container.running = command === 'start'
      }
      return lacking
    })
    if (missing.length) fail(`Error response from daemon: No such container: ${missing[0]}`)
    out(names.join('\n'))
    break
  }

  case 'network': {
    const [verb, ...more] = rest
    if (verb === 'create') {
      const name = operands(more)[0]
      if (state.docker(docker => docker.networks.includes(name) || (docker.networks.push(name), false)))
        fail(`Error response from daemon: network with name ${name} already exists`)
      out(name)
    } else if (verb === 'connect') {
      // Which container is on which network is not kept, only the name it is reached by there.
      const alias = valuesOf(more, '--alias')[0]
      const [, id] = operands(more, ['--alias'])
      state.docker(docker => {
        const container = find(docker, id)
        if (container && alias) container.labels['standin.alias'] = alias
      })
    } else if (verb === 'rm') {
      const names = operands(more)
      state.docker(docker => {
        docker.networks = docker.networks.filter(name => !names.includes(name))
      })
    } else if (verb === 'ls') out('')
    else notUnderstood(state, 'docker', args)
    break
  }

  case 'update':
    break

  case 'exec': {
    // `-i` joins the command's input to this one's; `-u` says who runs it and `-e` with what set, which make no
    // difference here; `-w` says in which folder.
    let first = 0
    while (rest[first]?.startsWith('-')) first += ['-u', '-w', '-e'].includes(rest[first]) ? 2 : 1
    const folder = valuesOf(rest.slice(0, first), '-w')[0] ?? ''
    const [name, ...inside] = rest.slice(first)
    const container = state.docker(docker => find(docker, name))
    if (!container?.running) fail(`Error response from daemon: container ${name} is not running`)
    const script = inside.join(' ')
    /** The application a preview started in the container (`app.ts`): its process, if it still runs. */
    const application = () => {
      const pid = Number(state.docker(docker => find(docker, name)?.labels['standin.preview.pid']))
      try {
        if (pid) process.kill(pid, 0)
        return pid || undefined
      } catch {
        return undefined
      }
    }
    const endApplication = () => {
      const pid = application()
      if (pid) process.kill(pid, 'SIGTERM')
      state.docker(docker => {
        const held = find(docker, name)
        if (held) for (const label of ['standin.preview.pid', 'standin.preview.port']) delete held.labels[label]
      })
    }
    const events = () => {
      const kills = state.read<Record<string, { oom: number; oom_kill: number }>>('memory', {})[container!.name] ?? { oom: 0, oom_kill: 0 }
      return `low 0\nhigh 0\nmax 0\noom ${kills.oom}\noom_kill ${kills.oom_kill}`
    }
    // The folders of a cache handed to the environment's user: there is nothing to hand over here, and the call is noted.
    if (script.includes('chown "$uid:$gid"')) break
    // The container a repository's CI is run in: its own Docker is up as soon as it is, and act is there without being fetched.
    if ((inside[0] === 'docker' && inside[1] === 'info') || (inside[0] === 'sh' && script.includes('act_Linux'))) break
    if (inside[0]?.endsWith('/act')) {
      // act prints what a test said a run in this copy of the repository prints (`head`, the work; `base`, the commit
      // before it): the runs in turn, the last of them for every run after it. It fails when a job did, and when it
      // says it could not run.
      const lines = state.update('act', {} as Record<string, string[][]>, runs => {
        const kept = runs[basename(folder)] ?? []
        return (kept.length > 1 ? kept.shift() : kept[0]) ?? []
      })
      out(lines.join('\n'))
      if (lines.some(line => line.includes('"jobResult":"failure"') || line.startsWith('Error:'))) process.exit(1)
      break
    }
    if (script.includes('memory.peak')) out(`${1 * GIB}\n\n${8 * GIB}\n\n${events()}`)
    else if (script.includes('memory.events')) out(events())
    else if (inside[0] === 'df') out(`Filesystem 1024-blocks Used Available Capacity Mounted on\noverlay 524288000 104857600 419430400 20% /`)
    else if (inside[0] === 'rm' && script.includes('actor-service.pid')) {
      // Forgotten before the container stops: what a recipe started in it, and with it an application a preview left there.
      state.docker(docker => void (find(docker, name)!.labels['standin.service'] = 'stopped'))
      endApplication()
    } else if (script.includes('actor-preview.')) {
      // A preview's application: whether it runs, what it printed, and its end.
      if (script.includes('kill -TERM')) endApplication()
      else if (script.includes('kill -0')) process.exit(application() ? 0 : 1)
      else if (inside[0] === 'bash' && script.includes('tail -n')) {
        const log = join(state.dir, `preview-${container!.name}.log`)
        out(existsSync(log) ? readFileSync(log, 'utf8') : '')
      } else notUnderstood(state, 'docker', args)
    } else if (script.includes('/dev/tcp/localhost/')) {
      // The container's own port: the application's, once it listens. Asked alone, whether it does; with more, joined to it.
      // Something a stage left behind holds the port, as often as a test says: it answers before any application was started.
      if (!script.includes('cat <&3') && !application() && state.fault('port held')) break
      const port = Number(application() && state.docker(docker => find(docker, name)?.labels['standin.preview.port']))
      if (!port) process.exit(1)
      if (script.includes('cat <&3')) {
        const socket = connect(port, '127.0.0.1')
        process.stdin.pipe(socket)
        socket.pipe(process.stdout)
        socket.on('error', () => process.exit(1))
        socket.on('close', () => process.exit(0))
        // Not ended by the `break` below: it lives as long as either side has something to say.
      }
    } else if (script.includes('/dev/tcp/')) {
      // A service listens as soon as it runs: an image's container, or a repository's once its command was started in it.
      const host = script.match(/\/dev\/tcp\/([^/]+)\//)?.[1]
      const listening = state.docker(docker =>
        docker.containers.some(other => other.running && other.labels['standin.alias'] === host && other.labels['standin.service'] !== 'stopped'),
      )
      if (!listening) process.exit(1)
    } else if (script.includes('actor-service.')) {
      // A service started from a repository: the stand-in for the devcontainer CLI notes on the container that its command runs.
      if (script.includes('kill -0') && container!.labels['standin.service'] !== 'running') process.exit(1)
    } else notUnderstood(state, 'docker', args)
    break
  }

  case 'stats':
    // A container holds what a task of the default size is given for: once a node has sampled it, which it does as
    // time passes, the repository's tasks are still asked the default, so nothing here depends on how fast a test runs.
    out(state.docker(docker => docker.containers.filter(container => container.running).map(container => `${container.name}\t5GiB / 8GiB\t1.50%`)).join('\n'))
    break

  case 'system':
    out(JSON.stringify(state.docker(docker => docker.volumes.map(volume => ({ Name: volume.name, Size: '12MB' })))))
    break

  case 'logs':
    out('')
    break

  // An image as a file is its entry here, so that one node's saved environment can be another's.
  case 'save': {
    const image = state.docker(docker => docker.images.find(candidate => candidate.name === rest[0]))
    if (!image) fail(`Error response from daemon: reference does not exist`)
    out(JSON.stringify(image))
    break
  }

  case 'load': {
    const image = JSON.parse(readFileSync(0, 'utf8')) as Docker['images'][number]
    state.docker(docker => {
      docker.images = [...docker.images.filter(other => other.name !== image.name), image]
    })
    out(`Loaded image: ${image.name}`)
    break
  }

  default:
    notUnderstood(state, 'docker', args)
}
