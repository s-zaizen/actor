// Films the page frame by frame with the Chrome on this machine, and writes its sound beside the frames:
//   node film.mjs <page.html> <out-dir> [--fps 30] [--stills 1,5,12] [--scale 1.2] [--music groove|chip|calm|none] [--sound-only] [--steady]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { launch, sleep } from './cdp.mjs'

const [page, outDir, ...rest] = process.argv.slice(2)
const option = (name, usual) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : usual)
const fps = Number(option('--fps', 30)), scale = Number(option('--scale', 1.2))
const stills = option('--stills', ''), music = option('--music', ''), soundOnly = rest.includes('--sound-only'), steady = rest.includes('--steady')
mkdirSync(outDir, { recursive: true })

// The page is written as a fragment (an Artifact wraps it); for filming it gets a document of its own.
const wrapped = join(outDir, '_page.html')
writeFileSync(wrapped, `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>html,body{margin:0}</style></head><body>${readFileSync(page, 'utf8')}</body></html>`)

const chrome = await launch({ width: 1600, height: 900, scale })
try {
  await chrome.go(`file://${resolve(wrapped)}?capture=1${steady ? '&steady=1' : ''}`)
  await chrome.evaluate('window.__ready.then(() => true)')
  await sleep(400)
  const total = await chrome.evaluate('window.__total')
  const times = soundOnly ? [] : stills ? stills.split(',').map(Number) : Array.from({ length: Math.round(total * fps) }, (_, n) => n / fps)
  for (const [n, time] of times.entries()) {
    await chrome.evaluate(`window.__seek(${time})`)
    await chrome.shot(join(outDir, stills ? `still-${String(time).replace('.', '_')}.png` : `f${String(n).padStart(5, '0')}.png`))
    if (!stills && n % 150 === 0) console.log(`${n} / ${times.length}`)
  }
  // `--music chip` takes another of the page's tunes; `--sound-only` writes the sound and no frames.
  if (!stills && !steady) writeFileSync(join(outDir, 'sound.wav'), Buffer.from(await chrome.evaluate(`window.__wav(${music ? JSON.stringify(music) : ''})`), 'base64'))
  console.log(`${times.length} frames, ${total} s`)
} finally {
  await chrome.close()
}
