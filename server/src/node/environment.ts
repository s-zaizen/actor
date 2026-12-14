import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { parse as parseJsonc } from 'jsonc-parser'
import { parse as parseYaml } from 'yaml'
import type { Localized } from '../core/i18n.ts'

/** What a task's clone runs in. Every kind is started by the devcontainer CLI from `config`. */
export interface Environment {
  kind: 'devcontainer' | 'compose' | 'dockerfile' | 'image'
  /** Shown to the operator when the environment starts. */
  label: Localized
  /** A devcontainer.json, with every path absolute. */
  config: Record<string, unknown>
  /** For `compose`: every service of the project, so the task's override can reach each one. */
  services?: string[]
}

export const COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']

/** Where a generated Compose environment mounts the clone. */
export const COMPOSE_WORKSPACE = '/workspace'

/** The toolchains of the fallback image, by the file that shows a repository needs one. */
const TOOLCHAINS: [marker: string[], name: string, feature: string][] = [
  [['package.json'], 'Node.js', 'ghcr.io/devcontainers/features/node:1'],
  [['Cargo.toml'], 'Rust', 'ghcr.io/devcontainers/features/rust:1'],
  [['go.mod'], 'Go', 'ghcr.io/devcontainers/features/go:1'],
  [['pyproject.toml', 'requirements.txt'], 'Python', 'ghcr.io/devcontainers/features/python:1'],
]

const absolute = (folder: string, path: string) => (isAbsolute(path) ? path : join(folder, path))

/** The repository's own devcontainer.json, in any of the places the specification allows. */
function ownConfig(dir: string): { path: string; folder: string } | undefined {
  const folder = join(dir, '.devcontainer')
  if (existsSync(join(folder, 'devcontainer.json'))) return { path: join(folder, 'devcontainer.json'), folder }
  if (existsSync(join(dir, '.devcontainer.json'))) return { path: join(dir, '.devcontainer.json'), folder: dir }
  if (!existsSync(folder)) return undefined
  for (const entry of readdirSync(folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(folder, entry.name, 'devcontainer.json')
    if (entry.isDirectory() && existsSync(path)) return { path, folder: join(folder, entry.name) }
  }
  return undefined
}

function devcontainer(dir: string): Environment | undefined {
  const own = ownConfig(dir)
  if (!own) return undefined
  const written: unknown = parseJsonc(readFileSync(own.path, 'utf8'))
  // A file that holds nothing, or something other than settings, is a devcontainer that says nothing: the CLI says what it lacks.
  const config = (typeof written === 'object' && written !== null && !Array.isArray(written) ? written : {}) as Record<string, unknown>
  // actor's copy of the config lives elsewhere, so the paths relative to the original are fixed here.
  if (config.dockerComposeFile) {
    config.dockerComposeFile = ([] as string[]).concat(config.dockerComposeFile as string | string[]).map(file => absolute(own.folder, file))
  }
  const build = config.build as { dockerfile?: string; context?: string } | undefined
  if (build?.dockerfile) {
    config.build = { ...build, dockerfile: absolute(own.folder, build.dockerfile), context: absolute(own.folder, build.context ?? '.') }
  }
  if (typeof config.dockerFile === 'string') {
    config.dockerFile = absolute(own.folder, config.dockerFile)
    config.context = absolute(own.folder, typeof config.context === 'string' ? config.context : '.')
  }
  return { kind: 'devcontainer', label: { ja: 'リポジトリの devcontainer', en: "the repository's devcontainer" }, config }
}

function compose(dir: string): Environment | undefined {
  const file = COMPOSE_FILES.find(name => existsSync(join(dir, name)))
  if (!file) return undefined
  let services: Record<string, { build?: unknown } | null>
  try {
    services = (parseYaml(readFileSync(join(dir, file), 'utf8')) as { services?: typeof services })?.services ?? {}
  } catch {
    return undefined
  }
  const names = Object.keys(services)
  // The service built from this repository is the one its code runs in.
  const service = names.find(name => services[name]?.build) ?? names[0]
  if (!service) return undefined
  return {
    kind: 'compose',
    label: { ja: `${file} の ${service}`, en: `${service} of ${file}` },
    config: { dockerComposeFile: [join(dir, file)], service, workspaceFolder: COMPOSE_WORKSPACE, overrideCommand: true },
    services: names,
  }
}

function dockerfile(dir: string): Environment | undefined {
  if (!existsSync(join(dir, 'Dockerfile'))) return undefined
  return { kind: 'dockerfile', label: 'Dockerfile', config: { build: { dockerfile: join(dir, 'Dockerfile'), context: dir } } }
}

/** Always possible: a plain Ubuntu image with the toolchains the repository's files ask for. */
function image(dir: string): Environment {
  const found = TOOLCHAINS.filter(([markers]) => markers.some(marker => existsSync(join(dir, marker))))
  return {
    kind: 'image',
    label: {
      ja: `標準イメージ${found.length ? `（${found.map(([, name]) => name).join('、')}）` : ''}`,
      en: `the standard image${found.length ? ` (${found.map(([, name]) => name).join(', ')})` : ''}`,
    },
    config: {
      image: 'mcr.microsoft.com/devcontainers/base:ubuntu',
      features: Object.fromEntries(found.map(([, , feature]) => [feature, {}])),
    },
  }
}

/**
 * The environments a clone can run in, best first: the repository's own
 * devcontainer, its Compose file, its Dockerfile, then a standard image.
 * A Compose file or a Dockerfile often describes production, not development,
 * so the caller moves on to the next one when Claude Code cannot run in it.
 */
export function environments(dir: string): Environment[] {
  return [devcontainer(dir), compose(dir), dockerfile(dir), image(dir)].filter(candidate => candidate !== undefined)
}
