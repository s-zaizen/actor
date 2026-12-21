// Films the page frame by frame with the Chrome on this machine (see README.md beside it):
//   node film.mjs <page.html> <out-dir> [--fps 30] [--stills 1,5,12] [--scale 1.5]
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const [page, outDir, ...rest] = process.argv.slice(2)
const option = (name, usual) => (rest.includes(name) ? rest[rest.indexOf(name) + 1] : usual)
const fps = Number(option('--fps', 30)), scale = Number(option('--scale', 1.5))
const stills = option('--stills', '')
mkdirSync(outDir, { recursive: true })

// The page is written as a fragment (an Artifact wraps it); for filming it gets a document of its own.
const wrapped = join(outDir, '_page.html')
writeFileSync(wrapped, `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>html,body{margin:0}</style></head><body>${readFileSync(page, 'utf8')}</body></html>`)

const port = 9300 + Math.floor(Math.random() * 500)
const profile = mkdtempSync(join(tmpdir(), 'film-'))
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', '--window-size=1280,720', 'about:blank'], { stdio: 'ignore' })
const sleep = ms => new Promise(done => setTimeout(done, ms))
let target
for (let n = 0; n < 60 && !target; n++) {
  await sleep(250)
  try {
    target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(entry => entry.type === 'page')
  } catch {}
}
if (!target) throw new Error('Chrome did not start')
const socket = new WebSocket(target.webSocketDebuggerUrl)
await new Promise(done => socket.addEventListener('open', done))
let id = 0
const waiting = new Map(), events = []
socket.addEventListener('message', message => {
  const data = JSON.parse(message.data)
  if (data.id) { const { done, fail } = waiting.get(data.id); waiting.delete(data.id); data.error ? fail(new Error(data.error.message)) : done(data.result) }
  else events.push(data.method)
})
const send = (method, params = {}) => new Promise((done, fail) => { waiting.set(++id, { done, fail }); socket.send(JSON.stringify({ id, method, params })) })
const evaluate = async expression => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
  return result.value
}

try {
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: scale, mobile: false })
  await send('Page.navigate', { url: `file://${resolve(wrapped)}?capture=1` })
  for (let n = 0; n < 100 && !events.includes('Page.loadEventFired'); n++) await sleep(100)
  await evaluate('window.__ready.then(() => true)')
  await sleep(300)
  const total = await evaluate('window.__total')
  const times = stills ? stills.split(',').map(Number) : Array.from({ length: Math.round(total * fps) }, (_, n) => n / fps)
  for (const [n, time] of times.entries()) {
    await evaluate(`window.__seek(${time})`)
    const { data } = await send('Page.captureScreenshot', { format: 'png' })
    writeFileSync(join(outDir, stills ? `still-${String(time).replace('.', '_')}.png` : `f${String(n).padStart(5, '0')}.png`), Buffer.from(data, 'base64'))
    if (!stills && n % 150 === 0) console.log(`${n} / ${times.length}`)
  }
  console.log(`${times.length} frames, ${total} s`)
} finally {
  socket.close()
  chrome.kill()
  await sleep(300)
  rmSync(profile, { recursive: true, force: true })
}
