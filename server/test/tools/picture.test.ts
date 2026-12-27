import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

/**
 * The command that has a picture made, run as a task's environment runs it, against stand-ins: a package of the
 * client's name beside it that answers as the client does, and a server in the service's place for the price and
 * for the picture's file. Nothing here reaches the real service.
 */
const KEY = 'key-id-of-the-test:secret-of-the-test'
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')

let place: string
let repo: string
let api: string
let asked: { url: string; authorization?: string; body: string }[] = []
let close: () => void

/** What the stand-in client was asked, as it wrote it down. */
const calls = () =>
  readFileSync(join(place, 'calls.jsonl'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line) as { endpoint: string; input: Record<string, unknown>; credentials: string })

/** Run the command in the repository; the server of this process answers it, so the run cannot block the process. */
const picture = (args: string[], env: Record<string, string> = {}) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>(done => {
    const child = spawn(process.execPath, [join(place, 'picture.mjs'), ...args], {
      cwd: repo,
      env: { PATH: process.env.PATH ?? '', HF_CREDENTIALS: KEY, ACTOR_PICTURE_API: api, ...env },
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => (stdout += String(chunk)))
    child.stderr.on('data', chunk => (stderr += String(chunk)))
    child.on('close', status => done({ status, stdout, stderr }))
  })

before(async () => {
  place = mkdtempSync(join(tmpdir(), 'actor-picture-'))
  repo = join(place, 'repo')
  mkdirSync(repo)
  spawnSync('git', ['init', '-q'], { cwd: repo })
  copyFileSync(new URL('../../src/core/picture.mjs', import.meta.url), join(place, 'picture.mjs'))
  const client = join(place, 'node_modules', '@higgsfield', 'client')
  mkdirSync(client, { recursive: true })
  writeFileSync(join(client, 'package.json'), JSON.stringify({ name: '@higgsfield/client', version: '0.0.0', exports: { './v2': './v2.js' } }))
  // As the client's own README has it: a set of jobs, the first with the address of what was made.
  writeFileSync(
    join(client, 'v2.js'),
    `const { appendFileSync } = require('node:fs')
exports.createHiggsfieldClient = options => ({
  subscribe: async (endpoint, { input }) => {
    appendFileSync(${JSON.stringify(join(place, 'calls.jsonl'))}, JSON.stringify({ endpoint, input, credentials: options.credentials }) + '\\n')
    if (/refuse/.test(input.prompt)) return { isCompleted: false, isNsfw: true, jobs: [{ status: 'nsfw' }] }
    if (/break/.test(input.prompt)) throw new Error('Authentication failed for ' + options.credentials)
    if (/penniless/.test(input.prompt)) throw Object.assign(new Error('Not enough credits'), { statusCode: 403 })
    // Made, and its file is not where the service says it is.
    if (/lost/.test(input.prompt)) return { isCompleted: true, jobs: [{ status: 'completed', results: { raw: { url: options.baseURL + '/gone/lost.png' } } }] }
    // Slow enough for the commands that were started beside this one to have looked at what was made before them.
    if (/beside/.test(input.prompt)) await new Promise(resolve => setTimeout(resolve, 300))
    return { isCompleted: true, jobs: [{ status: 'completed', results: { raw: { url: options.baseURL + '/files/' + encodeURIComponent(input.prompt) + '.png' } } }] }
  },
})
`,
  )
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', chunk => (body += String(chunk)))
    request.on('end', () => {
      asked.push({ url: request.url ?? '', authorization: request.headers.authorization, body })
      // A model the service gives no estimate for.
      if (request.url === '/estimate/acme/unpriced') {
        response.statusCode = 404
        return void response.setHeader('content-type', 'application/json').end(JSON.stringify({ detail: 'Not Found' }))
      }
      // As the service's documentation shows it: the amount as text.
      if (request.url?.startsWith('/estimate/')) return void response.setHeader('content-type', 'application/json').end(JSON.stringify({ usd: '0.016' }))
      if (request.url?.startsWith('/files/')) return void response.setHeader('content-type', 'image/png').end(PNG)
      response.statusCode = 404
      response.end()
    })
  })
  await new Promise<void>(listening => server.listen(0, '127.0.0.1', listening))
  api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  close = () => server.close()
})

after(() => {
  close()
  rmSync(place, { recursive: true, force: true })
})

describe('picture', () => {
  it('has a picture made, keeps it in the repository, and writes down what it cost', async () => {
    const ran = await picture(['--out', 'docs/design/home.png', 'The', 'home', 'page'])
    assert.equal(ran.status, 0, ran.stderr)
    assert.match(ran.stdout, /^docs\/design\/home\.png \(meta\/muse-image-2\.0\/text-to-image, \$0\.016; 1 of 8\)\n$/)
    assert.deepEqual(readFileSync(join(repo, 'docs/design/home.png')), PNG)
    const [call] = calls()
    assert.equal(call.endpoint, 'meta/muse-image-2.0/text-to-image')
    assert.deepEqual(call.input, { prompt: 'The home page', resolution: '2k', aspect_ratio: '16:9' })
    const [line] = readFileSync(join(repo, '.actor/spend.jsonl'), 'utf8').trim().split('\n')
    const paid = JSON.parse(line) as Record<string, unknown>
    assert.deepEqual(
      { what: paid.what, model: paid.model, usd: paid.usd, file: paid.file, url: paid.url },
      { what: 'higgsfield', model: 'meta/muse-image-2.0/text-to-image', usd: 0.016, file: 'docs/design/home.png', url: `${api}/files/The%20home%20page.png` },
    )
    // The price is asked with the key as the service wants it, for the same request.
    const estimate = asked.find(request => request.url === '/estimate/meta/muse-image-2.0/text-to-image')!
    assert.equal(estimate.authorization, `Key ${KEY}`)
    assert.deepEqual(JSON.parse(estimate.body), call.input)
  })

  it('shows the model an earlier picture by the address it was made at, so that the next has its look', async () => {
    const ran = await picture(['--out', 'docs/design/list.png', '--ratio', '9:16', '--size', '1k', '--like', 'docs/design/home.png', 'The list page'])
    assert.equal(ran.status, 0, ran.stderr)
    // With a picture to look at, the model is asked at its other endpoint, and its price there.
    assert.equal(calls().at(-1)!.endpoint, 'meta/muse-image-2.0/edit')
    assert.deepEqual(calls().at(-1)!.input, {
      prompt: 'The list page',
      resolution: '1k',
      aspect_ratio: '9:16',
      image_urls: [`${api}/files/The%20home%20page.png`],
    })
    assert.ok(asked.some(request => request.url === '/estimate/meta/muse-image-2.0/edit'))
    const other = await picture(['--out', 'docs/design/x.png', '--like', 'README.md', 'Another'])
    assert.equal(other.status, 1)
    assert.match(other.stderr, /README\.md is not a picture this task made/)
  })

  it('asks another model of the service by its name, with what that model takes', async () => {
    const ran = await picture(['--out', 'docs/design/ad.png', '--model', 'marketing-studio/image', '--size', '4k', '--quality', 'medium', 'An advertisement'], {
      ACTOR_PICTURES_MOST: '9',
    })
    assert.equal(ran.status, 0, ran.stderr)
    assert.equal(calls().at(-1)!.endpoint, 'marketing-studio/image')
    assert.deepEqual(calls().at(-1)!.input, { prompt: 'An advertisement', resolution: '4k', aspect_ratio: '16:9', quality: 'medium', enhance_prompt: false })
    // The model asked by default has no such size, and says so before anything is asked.
    const refused = await picture(['--out', 'docs/design/big.png', '--size', '4k', 'Too large'], { ACTOR_PICTURES_MOST: '9' })
    assert.equal(refused.status, 2)
    assert.match(refused.stderr, /--size is one of 1k, 2k\n/)
  })

  it('makes the picture where the service names no price, and writes down what the service said instead', async () => {
    const ran = await picture(['--out', 'docs/design/odd.png', '--model', 'acme/unpriced', 'An odd page'], { ACTOR_PICTURES_MOST: '9' })
    assert.equal(ran.status, 0, ran.stderr)
    assert.match(ran.stdout, /^docs\/design\/odd\.png \(acme\/unpriced, price not known: the estimate answered 404: \{"detail":"Not Found"\}; 4 of 9\)\n$/)
    const paid = JSON.parse(readFileSync(join(repo, '.actor/spend.jsonl'), 'utf8').trim().split('\n').at(-1)!) as Record<string, unknown>
    assert.deepEqual([paid.usd, paid.unpriced], [null, 'the estimate answered 404: {"detail":"Not Found"}'])
    assert.doesNotMatch(JSON.stringify(paid), /secret-of-the-test/)
  })

  it('makes no more pictures than a task may, and says so', async () => {
    const before = calls().length
    const ran = await picture(['--out', 'docs/design/third.png', 'A third'], { ACTOR_PICTURES_MOST: '4' })
    assert.equal(ran.status, 1)
    assert.match(ran.stderr, /this task has made its 4 pictures; no more are made/)
    assert.equal(calls().length, before)
    assert.equal(existsSync(join(repo, 'docs/design/third.png')), false)
  })

  it('says what went wrong in the service without ever printing the key, and writes down no payment', async () => {
    const lines = () => readFileSync(join(repo, '.actor/spend.jsonl'), 'utf8').trim().split('\n').length
    const before = lines()
    const refused = await picture(['--out', 'docs/design/no.png', 'refuse this'])
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, /refused by its moderation\. Nothing was paid\./)
    const broken = await picture(['--out', 'docs/design/no.png', 'break this'])
    assert.equal(broken.status, 1)
    assert.match(broken.stderr, /Higgsfield did not make it: Authentication failed for \*\*\*/)
    assert.doesNotMatch(broken.stderr + broken.stdout, /secret-of-the-test/)
    const penniless = await picture(['--out', 'docs/design/no.png', 'penniless this'])
    assert.equal(penniless.status, 1)
    assert.match(penniless.stderr, /refused the request \(403\): the balance of its API has run out, or the key is disabled or expired/)
    assert.equal(lines(), before)
    const keyless = await picture(['--out', 'docs/design/no.png', 'Anything'], { HF_CREDENTIALS: '' })
    assert.equal(keyless.status, 1)
    assert.match(keyless.stderr, /no key for Higgsfield \(HF_CREDENTIALS\)/)
  })

  it('writes down a picture that was made and paid for even where its file never arrives', async () => {
    const lines = () => readFileSync(join(repo, '.actor/spend.jsonl'), 'utf8').trim().split('\n')
    const places = () => readdirSync(join(repo, '.actor/pictures')).length
    const before = { lines: lines().length, places: places() }
    const ran = await picture(['--out', 'docs/design/lost.png', 'A lost one'])
    assert.equal(ran.status, 1)
    assert.match(ran.stderr, /the picture was made but could not be fetched \(404\)\. It is paid for and counts among the task's pictures; it is still at http/)
    assert.equal(existsSync(join(repo, 'docs/design/lost.png')), false)
    // Counted into the task's cost, and among the pictures the task may make.
    assert.deepEqual([lines().length, places()], [before.lines + 1, before.places + 1])
    const paid = JSON.parse(lines().at(-1)!) as Record<string, unknown>
    assert.deepEqual([paid.usd, paid.file], [0.016, 'docs/design/lost.png'])
    // What the service refused took no place: those before gave theirs back.
    const refused = await picture(['--out', 'docs/design/no.png', 'refuse this'])
    assert.equal(refused.status, 1)
    assert.equal(places(), before.places + 1)
  })

  it('makes no more than a task may of pictures asked for side by side', async () => {
    const made = readdirSync(join(repo, '.actor/pictures')).length
    const before = calls().length
    // Six at once, with room for three: each started before any of the others was made.
    const ran = await Promise.all(
      Array.from({ length: 6 }, (_unused, index) =>
        picture(['--out', `docs/design/beside-${index}.png`, `beside ${index}`], { ACTOR_PICTURES_MOST: String(made + 3) }),
      ),
    )
    assert.deepEqual(ran.map(one => one.status).sort(), [0, 0, 0, 1, 1, 1])
    for (const one of ran.filter(one => one.status === 1)) assert.match(one.stderr, /this task has made its \d+ pictures; no more are made/)
    // The service was asked for three, and three were paid.
    assert.equal(calls().length, before + 3)
    assert.equal(readdirSync(join(repo, '.actor/pictures')).length, made + 3)
  })

  it('refuses what it cannot ask for before it asks anything', async () => {
    const before = calls().length
    for (const args of [
      ['The page'],
      ['--out', '../out.png', 'The page'],
      ['--out', 'a.png', '--ratio', '7:3', 'The page'],
      ['--out', 'a.txt', 'The page'],
      ['--out', 'a.png'],
    ]) {
      const ran = await picture(args)
      assert.equal(ran.status, 2, args.join(' '))
    }
    assert.equal(calls().length, before)
  })
})
