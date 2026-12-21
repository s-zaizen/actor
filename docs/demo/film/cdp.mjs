// A headless Chrome over the DevTools protocol, with Node's own WebSocket.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const sleep = ms => new Promise(done => setTimeout(done, ms))

export async function launch({ width = 1280, height = 720, scale = 1 } = {}) {
  const port = 9300 + Math.floor(Math.random() * 500)
  const profile = mkdtempSync(join(tmpdir(), 'film-'))
  const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--hide-scrollbars', '--no-first-run', '--lang=en-US', `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' })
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
  const waiting = new Map(), events = [], handlers = new Map()
  socket.addEventListener('message', message => {
    const data = JSON.parse(message.data)
    if (data.id) { const { done, fail } = waiting.get(data.id); waiting.delete(data.id); data.error ? fail(new Error(data.error.message)) : done(data.result) }
    else { events.push(data.method); handlers.get(data.method)?.(data.params) }
  })
  const send = (method, params = {}) => new Promise((done, fail) => { waiting.set(++id, { done, fail }); socket.send(JSON.stringify({ id, method, params })) })
  const evaluate = async expression => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false })
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] })
  await send('Network.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', acceptLanguage: 'en-US', platform: 'MacIntel' })
  const go = async url => {
    events.length = 0
    await send('Page.navigate', { url })
    for (let n = 0; n < 100 && !events.includes('Page.loadEventFired'); n++) await sleep(100)
  }
  const shot = async path => writeFileSync(path, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  const close = async () => { socket.close(); chrome.kill(); await sleep(300); rmSync(profile, { recursive: true, force: true }) }
  const on = (method, handler) => handlers.set(method, handler)
  return { send, evaluate, go, shot, close, on }
}
