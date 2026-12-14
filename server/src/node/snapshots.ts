import { spawn } from 'node:child_process'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { containerEnv } from '../core/credentials.ts'

/**
 * Saved environments cross nodes through the server: a node hands over each one it saves, and a node that lacks
 * one takes it from there instead of creating it from the start. The server keeps one per repository, as
 * `docker save` wrote it.
 */
const address = (image: string) => process.env.ACTOR_SERVER && `${process.env.ACTOR_SERVER.replace(/\/+$/, '')}/agent/snapshots/${encodeURIComponent(image)}`

const headers = () => ({ authorization: `Bearer ${process.env.ACTOR_NODE_KEY ?? ''}` })

/** Load an environment the server holds into this node's Docker. `found` is called once it is known to be there. */
export async function fetchSnapshot(image: string, found: () => void): Promise<boolean> {
  const url = address(image)
  if (!url) return false
  try {
    const response = await fetch(url, { headers: headers() })
    if (!response.ok || !response.body) return false
    found()
    const load = spawn('docker', ['load'], { env: containerEnv(), stdio: ['pipe', 'ignore', 'ignore'] })
    const ended = new Promise<number>(resolve => load.on('close', code => resolve(code ?? 1)))
    await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), load.stdin)
    return (await ended) === 0
  } catch {
    return false
  }
}

/** Hand an environment over to the server, in the background: the task does not wait for it, and nothing depends on it. */
export function sendSnapshot(image: string, onlyIfMissing = false): void {
  const url = address(image)
  if (!url) return
  void (async () => {
    if (onlyIfMissing && (await fetch(url, { method: 'HEAD', headers: headers() })).status !== 404) return
    const save = spawn('docker', ['save', image], { env: containerEnv(), stdio: ['ignore', 'pipe', 'ignore'] })
    await fetch(url, { method: 'PUT', headers: headers(), body: Readable.toWeb(save.stdout) as ReadableStream, duplex: 'half' } as RequestInit)
  })().catch(() => undefined)
}
