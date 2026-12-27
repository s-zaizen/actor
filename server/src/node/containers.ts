import { createHash } from 'node:crypto'
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { containerEnv } from '../core/credentials.ts'
import { must, run } from '../core/exec.ts'
import { DATA } from '../core/paths.ts'
import type { Resources } from '../core/protocol.ts'
import type { Task } from '../core/task.ts'
import { limits, network, note, pool, projectName, restMarker, serviceUnits, workDir } from './job.ts'

/**
 * The task's containers as Docker sees them: finding them, holding them to
 * what the task may use, stopping and removing them.
 */

/** A cache of a repository, as the volume that holds it and the folder it is mounted on. */
export interface Mount {
  volume: string
  path: string
}

/**
 * The most one container of the task may hold. On a node with a pool the pool
 * is what holds the tasks together, and this only stops one that runs away.
 */
export const megabytes = () => Math.round((pool?.ceiling ?? limits?.memory ?? 0) * 1024)

/** CPUs as a weight, not a cap: a task alone on its node may use every core. */
export const shares = (resources: Resources) => Math.max(2, Math.round(resources.cpus * 1024))

/**
 * The container runtime the node's operator chose for the containers a task's work runs in (Sysbox's `sysbox-runc`).
 * Under it root in the container is an ordinary user on the node, and the container can still run a Docker of its own,
 * so a repository that asks for a privileged container gets nothing on the node by it.
 */
export const runtime = process.env.ACTOR_TASK_RUNTIME?.trim() || undefined

/** What `docker run` takes to hold a new container of the task to that. */
export const confinement = () =>
  limits ? [`--memory=${megabytes()}m`, `--cpu-shares=${shares(limits)}`, ...(pool ? [`--cgroup-parent=${pool.parent}`] : [])] : []

/**
 * The volumes that keep a repository's caches on this node, made if they are
 * not there. One volume per repository and folder, whatever task uses it:
 * the tools that write there (cargo, pnpm) lock what they share.
 */
export async function cacheVolumes(github: string, paths: string[] = []): Promise<Mount[]> {
  const env = containerEnv()
  const mounts: Mount[] = []
  for (const path of paths) {
    const volume = `actor-cache-${github.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${createHash('sha1').update(path).digest('hex').slice(0, 8)}`
    mounts.push({ volume, path })
    if ((await run('docker', ['volume', 'inspect', volume], { env })).code === 0) continue
    await must('docker', ['volume', 'create', '--label', 'actor.cache=1', '--label', `actor.repository=${github}`, '--label', `actor.path=${path}`, volume], {
      env,
    })
    // A new volume belongs to root; the environment's user, whoever that is, has to write to it.
    await run('docker', ['run', '--rm', '-v', `${volume}:/cache`, 'busybox', 'chmod', '1777', '/cache'], { env })
  }
  return mounts
}

/**
 * Hold a container to what the task may use. For one that was started before the limits changed.
 * Docker cannot move a container into the pool; one made before the node had a pool stays outside it.
 */
export async function confine(id: string): Promise<void> {
  if (!limits) return
  await run('docker', ['update', `--memory=${megabytes()}m`, `--memory-swap=${megabytes() * 2}m`, `--cpu-shares=${shares(limits)}`, id], {
    env: containerEnv(),
  })
}

/** The container the task's (or a service's) environment runs in. */
export async function containerId(task: Task): Promise<string> {
  const found = await run('docker', ['ps', '-q', '--filter', `label=devcontainer.local_folder=${workDir(task)}`], { env: containerEnv() })
  const id = found.stdout.trim().split('\n')[0]
  if (!id) throw new Error(`No container is running for ${task.repo}.`)
  return id
}

/** Put a container on the task's network, under a host name if it is a service. */
export async function attach(task: Task, id: string, alias?: string): Promise<void> {
  const joined = await run('docker', ['network', 'connect', ...(alias ? ['--alias', alias] : []), network(task), id], { env: containerEnv() })
  if (joined.code !== 0 && !joined.stderr.includes('already exists')) throw new Error(joined.stderr.trim())
}

/** The task's containers: its environment, its services and theirs. */
export async function containers(task: Task): Promise<string[]> {
  const found = await run('docker', ['ps', '--format', '{{.Names}}', '--filter', `name=^actor-${task.id.toLowerCase()}-`], { env: containerEnv() })
  return found.stdout.split('\n').filter(Boolean)
}

/**
 * Remove the containers, volumes, networks and built image of the task's environment. They
 * are found by their labels, not through Compose: with HOME moved, the docker
 * CLI may not find its Compose plugin.
 */
export async function removeContainers(task: Task): Promise<void> {
  const env = containerEnv()
  const list = async (args: string[]) => (await run('docker', args, { env })).stdout.split('\n').filter(Boolean)
  const project = `label=com.docker.compose.project=${projectName(task)}`
  const containers = [
    ...(await list(['ps', '-aq', '--filter', project])),
    // An environment that is not Compose-based is found by the folder it was started from.
    ...(await list(['ps', '-aq', '--filter', `label=devcontainer.local_folder=${workDir(task)}`])),
  ]
  if (containers.length) await run('docker', ['rm', '-fv', ...containers], { env })
  const volumes = await list(['volume', 'ls', '-q', '--filter', project])
  if (volumes.length) await run('docker', ['volume', 'rm', '-f', ...volumes], { env })
  const networks = await list(['network', 'ls', '-q', '--filter', project])
  if (networks.length) await run('docker', ['network', 'rm', ...networks], { env })
  // The image Compose built for this project; its layers are shared, its name would pile up.
  const images = await list(['images', '-q', '--filter', `reference=${projectName(task)}-*`])
  if (images.length) await run('docker', ['rmi', ...images], { env })
}

/**
 * Stop the task's containers, its services' included, and keep them with all they hold. A task that waits
 * for the operator needs its checkout, which is on the node's disk, and no running process. Its next run
 * starts the containers again. Answers how many were running.
 */
export async function pause(task: Task): Promise<number> {
  const env = containerEnv()
  const list = async (filter: string) => (await run('docker', ['ps', '-q', '--filter', filter], { env })).stdout.split('\n').filter(Boolean)
  const folder = join(DATA, 'work', task.id)
  if (!existsSync(folder)) return 0
  const units = [task, ...serviceUnits(task, readdirSync(folder))]
  const ids = new Set(await list(`label=actor.task=${task.id}`))
  for (const unit of units) {
    for (const id of await list(`label=com.docker.compose.project=${projectName(unit)}`)) ids.add(id)
    for (const id of await list(`label=devcontainer.local_folder=${workDir(unit)}`)) ids.add(id)
  }
  if (ids.size === 0) return 0
  // A service, or a preview's application, is found running by its process ID; in a container started again that number is another process's.
  for (const id of ids) await run('docker', ['exec', id, 'rm', '-f', '/tmp/actor-service.pid', '/tmp/actor-preview.pid'], { env })
  await must('docker', ['stop', ...ids], { env })
  writeFileSync(restMarker(task), new Date().toISOString())
  return ids.size
}

/** Remove the task's containers, volumes and checkout. The events and the diff stay in the database. */
export async function teardown(task: Task): Promise<void> {
  const env = containerEnv()
  const folder = join(DATA, 'work', task.id)
  for (const unit of existsSync(folder) ? serviceUnits(task, readdirSync(folder)) : []) await removeContainers(unit)
  const services = await run('docker', ['ps', '-aq', '--filter', `label=actor.task=${task.id}`], { env })
  if (services.stdout.trim()) await run('docker', ['rm', '-fv', ...services.stdout.trim().split('\n')], { env })
  await removeContainers(task)
  await run('docker', ['network', 'rm', network(task)], { env })
  try {
    rmSync(join(DATA, 'work', task.id), { recursive: true, force: true })
  } catch (error) {
    note(
      task.id,
      null,
      { ja: `チェックアウトを消せませんでした: ${(error as Error).message}`, en: `The checkout could not be removed: ${(error as Error).message}` },
      'error',
    )
  }
}
