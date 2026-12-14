import { SANDBOX } from '../support/data.ts'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { complete } from '../../src/core/i18n.ts'
import { COMPOSE_WORKSPACE, environments } from '../../src/node/environment.ts'
import type { Environment } from '../../src/node/environment.ts'

/** A clone with these files in it, in a folder of its own. The files are written in the order given. */
function clone(files: Record<string, string>): string {
  const dir = mkdtempSync(join(SANDBOX, 'clone-'))
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), content)
  }
  return dir
}

const kinds = (dir: string) => environments(dir).map(environment => environment.kind)

/** The candidate of one kind for a clone. */
const candidate = (dir: string, kind: Environment['kind']) => environments(dir).find(environment => environment.kind === kind)

/** What the devcontainer candidate of a clone with this one devcontainer.json runs from. */
const configOf = (path: string, json: string) => {
  const dir = clone({ [path]: json })
  return { dir, config: candidate(dir, 'devcontainer')?.config }
}

describe('environments', () => {
  const everything = clone({
    '.devcontainer/devcontainer.json': '{ "image": "node:22" }',
    'compose.yaml': 'services:\n  app:\n    build: .\n',
    Dockerfile: 'FROM node:22\n',
    'package.json': '{}',
  })

  it("offers the repository's own devcontainer first, then its Compose file, its Dockerfile, and a standard image", () => {
    assert.deepEqual(kinds(everything), ['devcontainer', 'compose', 'dockerfile', 'image'])
  })

  it('always has the standard image to fall back on', () => {
    assert.deepEqual(kinds(clone({ 'README.md': '# app\n' })), ['image'])
  })

  it('names every candidate to the operator in every language of the pages', () => {
    for (const environment of environments(everything)) assert.ok(complete(environment.label), environment.kind)
  })

  it("takes a devcontainer.json that holds nothing for the repository's devcontainer all the same, with no settings", () => {
    // The devcontainer CLI then says what it lacks, which the repository's authors should hear.
    for (const text of ['', '// To be written.\n', 'null', '[]', '"ubuntu"']) {
      const [first] = environments(clone({ '.devcontainer/devcontainer.json': text }))
      assert.deepEqual([first.kind, first.config], ['devcontainer', {}], JSON.stringify(text))
    }
  })
})

describe("the repository's devcontainer", () => {
  it('is .devcontainer/devcontainer.json before .devcontainer.json, and both before one in a folder of .devcontainer/', () => {
    const all = clone({
      '.devcontainer/app/devcontainer.json': '{ "name": "in a folder" }',
      '.devcontainer.json': '{ "name": "at the root" }',
      '.devcontainer/devcontainer.json': '{ "name": "in .devcontainer" }',
    })
    assert.equal(candidate(all, 'devcontainer')?.config.name, 'in .devcontainer')
    const root = clone({ '.devcontainer/app/devcontainer.json': '{ "name": "in a folder" }', '.devcontainer.json': '{ "name": "at the root" }' })
    assert.equal(candidate(root, 'devcontainer')?.config.name, 'at the root')
  })

  it('is the one in the first folder of .devcontainer/ by name, when they are in folders', () => {
    const dir = clone({
      '.devcontainer/zeta/devcontainer.json': '{ "name": "zeta" }',
      '.devcontainer/alpha/devcontainer.json': '{ "name": "alpha" }',
      '.devcontainer/README.md': 'Pick one.\n',
    })
    assert.equal(candidate(dir, 'devcontainer')?.config.name, 'alpha')
  })

  it('is none when .devcontainer/ holds no devcontainer.json', () => {
    assert.deepEqual(kinds(clone({ '.devcontainer/Dockerfile': 'FROM ubuntu\n', '.devcontainer/tools/setup.sh': 'echo\n' })), ['image'])
  })

  it('is read with the comments and trailing commas a devcontainer.json may have', () => {
    const { config } = configOf(
      '.devcontainer/devcontainer.json',
      '{\n  // The image the team uses.\n  "image": "node:22",\n  /* none yet */\n  "features": {},\n}\n',
    )
    assert.deepEqual(config, { image: 'node:22', features: {} })
  })

  it("has its Compose files' paths made absolute, from the folder it is in", () => {
    const many = configOf('.devcontainer/devcontainer.json', '{ "dockerComposeFile": ["../compose.yaml", "dev.yaml", "/srv/shared.yaml"], "service": "app" }')
    assert.deepEqual(many.config?.dockerComposeFile, [join(many.dir, 'compose.yaml'), join(many.dir, '.devcontainer', 'dev.yaml'), '/srv/shared.yaml'])
    const one = configOf('.devcontainer/devcontainer.json', '{ "dockerComposeFile": "docker-compose.yml", "service": "app" }')
    assert.deepEqual(one.config?.dockerComposeFile, [join(one.dir, '.devcontainer', 'docker-compose.yml')])
  })

  it('has its Dockerfile and build context made absolute, the context being its own folder when it names none', () => {
    const plain = configOf('.devcontainer/devcontainer.json', '{ "build": { "dockerfile": "Dockerfile", "args": { "NODE": "22" } } }')
    assert.deepEqual(plain.config?.build, {
      dockerfile: join(plain.dir, '.devcontainer', 'Dockerfile'),
      context: join(plain.dir, '.devcontainer'),
      args: { NODE: '22' },
    })
    const parent = configOf('.devcontainer/app/devcontainer.json', '{ "build": { "dockerfile": "Dockerfile", "context": "../.." } }')
    assert.deepEqual(parent.config?.build, { dockerfile: join(parent.dir, '.devcontainer', 'app', 'Dockerfile'), context: parent.dir })
  })

  it('has the paths of the older dockerFile and context made absolute too', () => {
    const plain = configOf('.devcontainer/devcontainer.json', '{ "dockerFile": "../Dockerfile" }')
    assert.deepEqual(plain.config, { dockerFile: join(plain.dir, 'Dockerfile'), context: join(plain.dir, '.devcontainer') })
    const root = configOf('.devcontainer.json', '{ "dockerFile": "docker/Dockerfile", "context": "docker" }')
    assert.deepEqual(root.config, { dockerFile: join(root.dir, 'docker', 'Dockerfile'), context: join(root.dir, 'docker') })
  })
})

describe('a Compose file', () => {
  it('runs the code in the service built from the repository, and names every service for the override of the task', () => {
    const dir = clone({ 'compose.yaml': 'services:\n  db:\n    image: postgres:16\n  app:\n    build: .\n  cache:\n' })
    assert.deepEqual(candidate(dir, 'compose'), {
      kind: 'compose',
      label: { ja: 'compose.yaml の app', en: 'app of compose.yaml' },
      config: { dockerComposeFile: [join(dir, 'compose.yaml')], service: 'app', workspaceFolder: COMPOSE_WORKSPACE, overrideCommand: true },
      services: ['db', 'app', 'cache'],
    })
  })

  it('runs it in the first service when none is built from the repository', () => {
    const dir = clone({ 'docker-compose.yml': 'services:\n  web:\n    image: nginx\n  db:\n    image: postgres:16\n' })
    assert.equal(candidate(dir, 'compose')?.config.service, 'web')
  })

  it('is compose.yaml before the older names', () => {
    const dir = clone({ 'docker-compose.yml': 'services:\n  old:\n    image: x\n', 'compose.yaml': 'services:\n  new:\n    image: x\n' })
    assert.deepEqual(candidate(dir, 'compose')?.config.dockerComposeFile, [join(dir, 'compose.yaml')])
  })

  it('is passed over when it cannot be read or names no service', () => {
    const passed: Record<string, string>[] = [{ 'compose.yaml': 'services: [unclosed\n' }, { 'compose.yml': 'version: "3"\n' }, { 'docker-compose.yaml': '' }]
    for (const files of passed) assert.deepEqual(kinds(clone(files)), ['image'], JSON.stringify(files))
  })
})

describe('a Dockerfile', () => {
  it('is built with the whole repository as its context', () => {
    const dir = clone({ Dockerfile: 'FROM ubuntu\n' })
    assert.deepEqual(candidate(dir, 'dockerfile'), {
      kind: 'dockerfile',
      label: 'Dockerfile',
      config: { build: { dockerfile: join(dir, 'Dockerfile'), context: dir } },
    })
  })
})

describe('the standard image', () => {
  it("brings the toolchains the repository's files ask for, each once", () => {
    const image = candidate(clone({ 'package.json': '{}', 'Cargo.toml': '', 'go.mod': 'module app\n', 'pyproject.toml': '', 'requirements.txt': '' }), 'image')
    assert.deepEqual(Object.keys(image?.config.features as object), [
      'ghcr.io/devcontainers/features/node:1',
      'ghcr.io/devcontainers/features/rust:1',
      'ghcr.io/devcontainers/features/go:1',
      'ghcr.io/devcontainers/features/python:1',
    ])
    assert.deepEqual(image?.label, { ja: '標準イメージ（Node.js、Rust、Go、Python）', en: 'the standard image (Node.js, Rust, Go, Python)' })
  })

  it('is a plain Ubuntu image where no file asks for a toolchain', () => {
    const image = candidate(clone({ Makefile: 'all:\n' }), 'image')
    assert.match(String(image?.config.image), /ubuntu/)
    assert.deepEqual(image?.config.features, {})
    assert.deepEqual(image?.label, { ja: '標準イメージ', en: 'the standard image' })
  })
})
