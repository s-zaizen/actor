import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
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
    createInterface({ input: child.stdout }).on('line', line => {
      out.push(line)
      options.onLine?.(line)
    })
    createInterface({ input: child.stderr }).on('line', line => {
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
