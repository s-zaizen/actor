#!/usr/bin/env node
// Has one picture made by an image model of Higgsfield's and keeps it as a file in the repository:
//
//   picture --out docs/design/home.png [--ratio 16:9] [--size 2k] [--like <a picture made here>] "<what it shows>"
//
// It is installed in a task's environment by actor (the tool `higgsfield`), beside the client it asks with. The
// key is the environment's `HF_CREDENTIALS`. What each picture cost is written to `.actor/spend.jsonl` at the
// repository's root, where actor's node reads it and counts it into the task's cost; each picture's place among
// the few a task may make is a file under `.actor/pictures`.
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

/**
 * The image models the command knows how to ask: the endpoint that makes a picture from words, the one that makes
 * it with pictures before the model's eyes, and what each takes. Any other endpoint of the service's can be named
 * with `--model`; it is asked for a prompt, a size and a ratio, which most of them take.
 */
const MODELS = {
  // Meta's Muse Image 2.0: a fixed price a picture.
  'meta/muse-image-2.0': {
    make: 'meta/muse-image-2.0/text-to-image',
    like: 'meta/muse-image-2.0/edit',
    ratios: ['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '4:5', '5:4', '21:9'],
    sizes: ['1k', '2k'],
    most: 600000,
    input: () => ({}),
  },
  // Higgsfield's Marketing Studio Image: priced by what a picture took to make, which the service says only afterwards.
  'marketing-studio/image': {
    make: 'marketing-studio/image',
    like: 'marketing-studio/image',
    ratios: ['auto', '1:1', '3:2', '2:3', '4:3', '3:4', '16:9', '9:16', '21:9'],
    sizes: ['1k', '2k', '4k'],
    most: 5000,
    input: options => ({ quality: options.quality, enhance_prompt: false }),
  },
}
const MODEL = 'meta/muse-image-2.0'
const RATIOS = [...new Set(Object.values(MODELS).flatMap(model => model.ratios))]
const SIZES = ['1k', '2k', '4k']
const QUALITIES = ['low', 'medium', 'high']
// Another address only where actor's own tests stand in for the service.
const API = (process.env.ACTOR_PICTURE_API || 'https://api.higgsfield.ai').replace(/\/+$/, '')
const MOST = Number(process.env.ACTOR_PICTURES_MOST) > 0 ? Number(process.env.ACTOR_PICTURES_MOST) : 8

const USAGE = `picture --out <file.png> [--ratio ${RATIOS.join('|')}] [--size ${SIZES.join('|')}] [--quality ${QUALITIES.join('|')}] [--like <file>]... [--model <id>] "<prompt>"

  --out     where the picture is kept, inside the repository (docs/design/home.png)
  --ratio   width to height; 16:9 unless given (9:16 or 2:3 for a tall page)
  --size    1k or 2k (4k where the model has it); 2k unless given
  --like    a picture this task made earlier: the new one is made with it before the model's eyes, in its look
  --model   another image model of Higgsfield's than ${MODEL}: ${Object.keys(MODELS)
    .filter(name => name !== MODEL)
    .join(', ')}, or any endpoint's id
  --quality low, medium or high, for a model that takes it

A task makes at most ${MOST} pictures. Each one is paid for.`

const fail = (message, code = 1) => {
  console.error(`picture: ${message}`)
  process.exit(code)
}

// ---- What was asked ----
const options = { out: '', ratio: '16:9', size: '2k', quality: 'high', model: MODEL, like: [] }
const words = []
const args = process.argv.slice(2)
for (let at = 0; at < args.length; at++) {
  const arg = args[at]
  if (arg === '-h' || arg === '--help') {
    console.log(USAGE)
    process.exit(0)
  }
  const name = /^--(out|ratio|size|quality|model|like)$/.exec(arg)?.[1]
  if (!name) {
    if (arg.startsWith('--')) fail(`no such option: ${arg}\n\n${USAGE}`, 2)
    words.push(arg)
    continue
  }
  const value = args[++at]
  if (value === undefined) fail(`${arg} wants a value\n\n${USAGE}`, 2)
  if (name === 'like') options.like.push(value)
  else options[name] = value
}
const prompt = words.join(' ').trim()
if (!prompt || !options.out) fail(`a prompt and --out are needed\n\n${USAGE}`, 2)
if (!/^[\w.-]+(\/[\w.-]+)+$/.test(options.model)) fail('--model is an id such as marketing-studio/image', 2)
// A model the command does not know is asked at the endpoint named, with what most of them take.
const model = MODELS[options.model] ?? { make: options.model, like: options.model, ratios: RATIOS, sizes: SIZES, most: 5000, input: () => ({}) }
if (prompt.length > model.most) fail(`the prompt has ${prompt.length} characters; ${model.most} at most`, 2)
if (!model.ratios.includes(options.ratio)) fail(`--ratio is one of ${model.ratios.join(', ')}`, 2)
if (!model.sizes.includes(options.size)) fail(`--size is one of ${model.sizes.join(', ')}`, 2)
if (!QUALITIES.includes(options.quality)) fail(`--quality is one of ${QUALITIES.join(', ')}`, 2)
if (!/\.(png|jpe?g|webp)$/i.test(options.out)) fail('--out ends in .png, .jpg or .webp', 2)

// ---- Where it is kept, and what this task has made so far ----
let root = process.cwd()
try {
  root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || root
} catch {
  // Not a repository: the folder the command was started in is the root.
}
const out = resolve(options.out)
if (relative(root, out).startsWith('..')) fail('--out is a place inside the repository', 2)
const ledger = join(root, '.actor', 'spend.jsonl')
const made = existsSync(ledger)
  ? readFileSync(ledger, 'utf8')
      .split('\n')
      .filter(Boolean)
      .flatMap(line => {
        try {
          return [JSON.parse(line)]
        } catch {
          return []
        }
      })
  : []

const credentials =
  process.env.HF_CREDENTIALS || (process.env.HF_API_KEY && process.env.HF_API_SECRET ? `${process.env.HF_API_KEY}:${process.env.HF_API_SECRET}` : '')
if (!credentials) fail('this environment has no key for Higgsfield (HF_CREDENTIALS)')

// A picture can be shown to the model only by an address the service can reach: the one an earlier picture was made at.
const like = options.like.map(file => {
  const entry = made.findLast(candidate => candidate.file && resolve(root, candidate.file) === resolve(file))
  if (!entry?.url) fail(`${file} is not a picture this task made with this command, so the model cannot be shown it`)
  return entry.url
})
const endpoint = like.length ? model.like : model.make
const input = { prompt, resolution: options.size, aspect_ratio: options.ratio, ...model.input(options), ...(like.length ? { image_urls: like } : {}) }

// ---- A place among the task's pictures ----
// Taken before the service is asked, as a file only one command can make: the most a task may make then holds for
// pictures asked for side by side as well, each of which would otherwise count those made before it started. The
// place is given back where nothing was paid.
const places = join(root, '.actor', 'pictures')
mkdirSync(places, { recursive: true })
const take = number => {
  try {
    writeFileSync(join(places, String(number)), '', { flag: 'wx' })
    return true
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error
    return false
  }
}
// A payment that was written down before pictures had places has one all the same.
for (let number = 1; number <= Math.min(made.length, MOST); number++) take(number)
let place
for (let number = 1; number <= MOST && !place; number++) if (take(number)) place = join(places, String(number))
if (!place) fail(`this task has made its ${MOST} pictures; no more are made`)
const unpaid = message => {
  rmSync(place, { force: true })
  fail(message)
}

// ---- What it will cost, as the service says; where it does not say, why not ----
let usd = null
let unpriced = ''
try {
  const estimate = await fetch(`${API}/estimate/${endpoint}`, {
    method: 'POST',
    headers: { authorization: `Key ${credentials}`, 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal: AbortSignal.timeout(20000),
  })
  const text = await estimate.text()
  let answer
  try {
    answer = JSON.parse(text)
  } catch {
    // Not JSON: said below as it came.
  }
  // The service writes the amount as text ("0.094").
  const amount = typeof answer?.usd === 'string' && answer.usd.trim() ? Number(answer.usd) : answer?.usd
  if (estimate.ok && typeof amount === 'number' && Number.isFinite(amount) && amount >= 0) usd = amount
  else unpriced = `the estimate answered ${estimate.status}: ${text.replace(/\s+/g, ' ').slice(0, 160).replaceAll(credentials, '***')}`
} catch (error) {
  // The picture is made all the same.
  unpriced = `the estimate could not be asked: ${String(error?.message ?? error)
    .slice(0, 120)
    .replaceAll(credentials, '***')}`
}

// ---- The picture ----
let result
try {
  const sdk = await import('@higgsfield/client/v2')
  const { createHiggsfieldClient } = sdk.createHiggsfieldClient ? sdk : sdk.default
  const client = createHiggsfieldClient({ credentials, ...(process.env.ACTOR_PICTURE_API ? { baseURL: API } : {}), maxPollTime: 300000 })
  result = await client.subscribe(endpoint, { input, withPolling: true })
} catch (error) {
  // The service answers 403 both where the balance has run out and where the key is disabled or expired, and
  // its client calls either one a lack of credits. There is no asking the service what the balance is.
  if (error?.statusCode === 403)
    unpaid('Higgsfield refused the request (403): the balance of its API has run out, or the key is disabled or expired. Nothing was paid.')
  // The service's own words, and never the key.
  unpaid(`Higgsfield did not make it: ${String(error?.message ?? error).replaceAll(credentials, '***')}`)
}
const url = result?.jobs?.[0]?.results?.raw?.url ?? result?.images?.[0]?.url
if (!url) {
  const status =
    result?.isNsfw || result?.status === 'nsfw' ? 'refused by its moderation' : `ended as ${result?.status ?? result?.jobs?.[0]?.status ?? 'not completed'}`
  unpaid(`Higgsfield made no picture: ${status}. Nothing was paid.`)
}
// The picture is made, and paid for: written down before anything else can go wrong, so that it is counted into
// the task's cost and among its pictures even where its file never arrives.
mkdirSync(dirname(ledger), { recursive: true })
appendFileSync(
  ledger,
  `${JSON.stringify({ at: new Date().toISOString(), what: 'higgsfield', model: endpoint, usd, ...(unpriced ? { unpriced } : {}), file: relative(root, out), url })}\n`,
)
const paid = `It is paid for and counts among the task's pictures; it is still at ${url}`
const file = await fetch(url, { signal: AbortSignal.timeout(120000) }).catch(() => undefined)
if (!file?.ok) fail(`the picture was made but could not be fetched (${file?.status ?? 'no answer'}). ${paid}`)
try {
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, Buffer.from(await file.arrayBuffer()))
} catch (error) {
  fail(`the picture was made but could not be kept as ${options.out} (${String(error?.message ?? error)}). ${paid}`)
}
console.log(
  `${relative(process.cwd(), out)} (${endpoint}${usd === null ? `, price not known: ${unpriced}` : `, $${usd}`}; ${readdirSync(places).length} of ${MOST})`,
)
