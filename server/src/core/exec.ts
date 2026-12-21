import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import type { Readable } from 'node:stream'
import { StringDecoder } from 'node:string_decoder'
import { commandName, log } from './logger.ts'

export interface RunOptions {
  cwd?: string
  env?: NodeJS.ProcessEnv
  /** Called for each stdout line as it arrives. */
  onLine?: (line: string) => void
  /** Called for each stderr line as it arrives. */
  onErrorLine?: (line: string) => void
  /** Written to the command's standard input, which is then closed. */
  input?: string
  /** Receives the child, so the caller can stop it. */
  onSpawn?: (child: ChildProcess) => void
}

export interface RunResult {
  code: number
  stdout: string
  stderr: string
}

/**
 * Each line of a stream as it arrives, and `ended` once there are no more. A line ends at a line feed or a carriage
 * return and nowhere else: `readline` also ends one at U+2028 and U+2029, which JSON writes as they are, so that a
 * message with one of them in a text arrived in pieces.
 */
export function eachLine(stream: Readable, on: (line: string) => void, ended?: () => void): void {
  const decoder = new StringDecoder('utf8')
  let rest = ''
  const take = (last: boolean) => {
    for (;;) {
      const found = /\r\n|\n|\r/.exec(rest)
      // A carriage return at the very end may be the first half of a pair whose line feed is still to come.
      if (!found || (!last && found[0] === '\r' && found.index === rest.length - 1)) break
      on(rest.slice(0, found.index))
      rest = rest.slice(found.index + found[0].length)
    }
    if (last && rest) on(rest)
  }
  stream.on('data', (chunk: Buffer | string) => {
    rest += typeof chunk === 'string' ? chunk : decoder.write(chunk)
    take(false)
  })
  stream.on('end', () => {
    rest += decoder.end()
    take(true)
    ended?.()
  })
}

/** Run a command to its end. Never rejects on a non-zero exit; see `must`. */
export function run(command: string, args: string[], options: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const began = performance.now()
    const child = spawn(command, args, { cwd: options.cwd, env: options.env, stdio: ['pipe', 'pipe', 'pipe'] })
    // A command that gets nothing finds its input at its end.
    child.stdin.on('error', () => undefined)
    child.stdin.end(options.input)
    options.onSpawn?.(child)
    const out: string[] = []
    let stderr = ''
    eachLine(child.stdout, line => {
      out.push(line)
      options.onLine?.(line)
    })
    eachLine(child.stderr, line => {
      // Keep the tail: a failing build can print megabytes.
      stderr = `${stderr}${line}\n`.slice(-8000)
      options.onErrorLine?.(line)
    })
    child.on('error', error => {
      log.warn('command.unstartable', { command: commandName(command, args), error })
      reject(error)
    })
    child.on('close', code => {
      // Many a command is asked whether something is there, and says no by its exit code: that is no failure here.
      log.debug('command', { command: commandName(command, args), code: code ?? 1, ms: Math.round(performance.now() - began) })
      resolve({ code: code ?? 1, stdout: out.join('\n'), stderr })
    })
  })
}

/** Like `run`, but a non-zero exit is an error that carries the end of the output. */
export async function must(command: string, args: string[], options: RunOptions = {}): Promise<string> {
  const result = await run(command, args, options)
  if (result.code !== 0) {
    const tail = (result.stderr.trim() || result.stdout.trim()).split('\n').slice(-15).join('\n')
    log.warn('command.failed', { command: commandName(command, args), code: result.code, output: tail })
    throw new Error(`${command} ${args[0] ?? ''} exited with ${result.code}\n${tail}`)
  }
  return result.stdout
}
