import { containerEnv } from '../core/credentials.ts'
import { must, run } from '../core/exec.ts'
import { Problem } from '../core/i18n.ts'
import type { CacheVolume, NodeStatus, Snapshot } from '../core/protocol.ts'
import { bytes } from './memory.ts'

/**
 * What this node is and has, for the server to place tasks by.
 */

/** A tool's version line, or null where the node does not have the tool. */
async function version(command: string): Promise<string | null> {
  try {
    const result = await run(command, ['--version'], { env: containerEnv() })
    return result.code === 0 ? result.stdout.split('\n')[0].trim() || null : null
  } catch {
    return null
  }
}

/** What this node is and has. */
export async function status(): Promise<NodeStatus> {
  const env = containerEnv()
  const tools = { docker: await version('docker'), devcontainer: await version('devcontainer'), git: await version('git'), gh: await version('gh') }
  const info = tools.docker ? await run('docker', ['info', '--format', '{{.NCPU}} {{.MemTotal}}'], { env }) : undefined
  if (!info || info.code !== 0) {
    const why = info ? `\n${info.stderr.trim().split('\n').pop()}` : ''
    throw new Problem({ ja: `Docker に接続できません。${why}`, en: `Docker cannot be reached.${why}` })
  }
  const [cpus, memory] = info.stdout.trim().split(' ').map(Number)
  // Asked from inside a container: Docker's disk and memory are not always the node's own (Docker Desktop, Colima).
  // The node's own cgroups are read the same way; a pool's limit is in the host's tree, not in this container's.
  const parent = process.env.ACTOR_CGROUP_PARENT?.trim()
  const probe = await run(
    'docker',
    [
      'run',
      '--rm',
      ...(parent ? ['-v', '/sys/fs/cgroup:/host/cgroup:ro'] : []),
      'busybox',
      'sh',
      '-c',
      `df -Pk / | tail -1; grep MemAvailable /proc/meminfo; cat /proc/loadavg${parent ? `; cat /host/cgroup/${parent}/memory.max` : ''}`,
    ],
    { env },
  )
  const [df = '', meminfo = '', loadavg = '', poolMemory = ''] = probe.stdout.trim().split('\n')
  const load = Number(loadavg.split(' ')[0])
  const [, total, , free] = df.split(/\s+/).map(Number)
  const available = Number(meminfo.match(/(\d+) kB/)?.[1])
  const listed = await run(
    'docker',
    ['volume', 'ls', '--filter', 'label=actor.cache', '--format', '{{.Name}}\t{{.Label "actor.repository"}}\t{{.Label "actor.path"}}'],
    { env },
  )
  const caches: CacheVolume[] = listed.stdout
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const [volume, repository, path] = line.split('\t')
      return { volume, repository, path, size: null }
    })
  const images = await run(
    'docker',
    ['images', '--filter', 'label=actor.snapshot', '--format', '{{.Repository}}:{{.Tag}}\t{{.Label "actor.snapshot"}}\t{{.Size}}'],
    { env },
  )
  const snapshots: Snapshot[] = images.stdout
    .split('\n')
    .filter(line => line.startsWith('actor-env-'))
    .map(line => {
      const [image, repository, size] = line.split('\t')
      return { image, repository, size: bytes(size) }
    })
  const online = await fetch('https://api.github.com/zen', { signal: AbortSignal.timeout(5000) }).then(
    response => response.status < 500,
    () => false,
  )
  return {
    snapshots,
    online,
    cpus,
    memory,
    available: Number.isFinite(available) ? available * 1024 : null,
    load: Number.isFinite(load) && loadavg ? load : null,
    disk: probe.code === 0 && Number.isFinite(free) ? { free: free * 1024, total: total * 1024 } : null,
    tools,
    caches,
    // "max", or no such cgroup: nothing holds the tasks together, so each keeps a limit of its own.
    pool: parent && /^\d+$/.test(poolMemory.trim()) ? { parent, memory: Number(poolMemory) } : null,
  }
}

/** The size of every cache on this node, in bytes, by volume. */
export async function cacheSizes(): Promise<Record<string, number>> {
  const usage = await must('docker', ['system', 'df', '-v', '--format', '{{json .Volumes}}'], { env: containerEnv() })
  const sizes: Record<string, number> = {}
  for (const volume of JSON.parse(usage) as { Name: string; Size: string }[]) {
    const size = bytes(volume.Size)
    if (volume.Name.startsWith('actor-cache-') && size !== null) sizes[volume.Name] = size
  }
  return sizes
}
