import { createHash } from 'node:crypto'
import { appendFileSync, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { stateIn } from './state.ts'

/**
 * Stands in for a repository's application, as a preview starts it: a real server on a port of this machine, which
 * the stand-in for Docker joins a preview's connections to. It says back what it was asked, so a test sees what
 * reached it; it sends the browser to its own address, sets cookies and takes an upgrade, so a test sees what
 * comes back. It ends when it is ended, or when its test's factory stops.
 *
 *   app.ts <stand-ins' folder> <container> <the port the recipe names> [--never] [--fail]
 */
const [dir, container, named, ...flags] = process.argv.slice(2)
const state = stateIn(dir)
const logFile = join(dir, `preview-${container}.log`)
const say = (line: string) => appendFileSync(logFile, `${line}\n`)

say('> standin-app')
if (flags.includes('--fail')) {
  say('Error: listen EADDRINUSE: address already in use :::3000')
  process.exit(1)
}

const server = createServer((request, response) => {
  const chunks: Buffer[] = []
  request.on('data', chunk => chunks.push(chunk as Buffer))
  request.on('end', () => {
    const url = new URL(request.url ?? '/', 'http://app')
    if (url.pathname === '/redirect') {
      response.writeHead(302, { location: `http://localhost:${named}/landed?from=redirect` })
      return response.end()
    }
    if (url.pathname === '/elsewhere') {
      response.writeHead(302, { location: 'https://example.test/away' })
      return response.end()
    }
    if (url.pathname === '/cookies') {
      response.writeHead(200, {
        'set-cookie': ['session=abc; Path=/; Domain=localhost; HttpOnly', 'actor_access=stolen; Path=/', 'actor_access =spaced; Path=/api'],
      })
      return response.end('cookies')
    }
    // Answers no well-behaved server gives, written on the connection as they are: a status under 100, and a reason no header can hold.
    if (url.pathname === '/status-99') return void request.socket.end('HTTP/1.1 099 Odd\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
    if (url.pathname === '/reason') return void request.socket.end('HTTP/1.1 200 O\x01K\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok')
    if (url.pathname === '/big') {
      // A megabyte and a half that is not all the same, sent in pieces.
      const body = Buffer.alloc(1_500_000, 0).map((_byte, index) => (index * 31) % 251)
      response.writeHead(200, { 'content-type': 'application/octet-stream', 'x-sha256': createHash('sha256').update(body).digest('hex') })
      for (let at = 0; at < body.length; at += 100_000) response.write(body.subarray(at, at + 100_000))
      return response.end()
    }
    if (url.pathname === '/') {
      // What a person who opens the preview of a factory of stand-ins sees.
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return response.end(
        `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="light dark"><title>standin-app</title><body style="font:16px/1.6 system-ui,sans-serif;max-width:34rem;margin:18vh auto;padding:0 1.5rem"><h1>standin-app</h1><p>This stands in for the application of a repository. It was asked as <code>${request.headers.host}</code>.</p>`,
      )
    }
    const body = Buffer.concat(chunks)
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(
      JSON.stringify({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: body.toString('utf8').slice(0, 200),
        bytes: body.length,
        sha256: createHash('sha256').update(body).digest('hex'),
      }),
    )
  })
})

// What a development server reloads its page over: taken, and everything sent is sent back.
server.on('upgrade', (request, socket) => {
  socket.write(
    `HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: echo\r\nX-Asked-Host: ${request.headers.host}\r\nX-Asked-Origin: ${request.headers.origin ?? ''}\r\n\r\n`,
  )
  socket.on('data', chunk => socket.write(chunk))
  socket.on('error', () => socket.destroy())
})

const listening = () => {
  const { port } = server.address() as AddressInfo
  state.docker(docker => {
    const held = docker.containers.find(candidate => candidate.name === container)
    if (held) held.labels['standin.preview.port'] = String(port)
  })
  say(`   - Local:  http://localhost:${named}`)
}
if (!flags.includes('--never')) server.listen(0, '127.0.0.1', listening)

// Nothing ends it but a preview's end, and the end of the factory it was started in.
setInterval(() => {
  if (existsSync(join(dir, 'shutdown')) || !existsSync(dir)) process.exit(0)
}, 200)
setTimeout(() => process.exit(0), 10 * 60_000).unref()
