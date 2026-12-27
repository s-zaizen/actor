import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import { containerEnv } from '../core/credentials.ts'
import { TOOLS_DIR } from '../core/equipment.ts'
import { run } from '../core/exec.ts'
import type { Factory } from '../core/factory.ts'
import { Problem } from '../core/i18n.ts'
import type { Job, Upstream } from '../core/protocol.ts'
import { parsePreview } from '../core/recipe.ts'
import type { Preview, Recipe } from '../core/recipe.ts'
import type { Task } from '../core/task.ts'
import { agentName, call, remoteEnv } from './call.ts'
import { companions, scratch } from './companions.ts'
import { cacheVolumes, containerId, pause } from './containers.ts'
import { devcontainer, up } from './devcontainer.ts'
import { begin, note, progress, recipeNow, saveRecipe, sleep, stopped, workDir } from './job.ts'

/**
 * A preview: the repository's own application, started in the environment of a task that waits for review, and
 * the operator's browser carried to it. The application listens inside the task's container and no port of it is
 * published: this node opens connections to the server, as it does for everything else, and the server sends a
 * browser's connection down one of them. Here each is joined to the application's port by a command in the
 * container that copies both ways.
 */

const PID = '/tmp/actor-preview.pid'

const LOG = '/tmp/actor-preview.log'

/**
 * Starts the command behind the shell, as a service is started, and in a process group of its own (`set -m`): a
 * development server starts others, and all of them end together.
 */
const START = `set -m; nohup bash -lc "$0" > ${LOG} 2>&1 < /dev/null & echo $! > ${PID}`

/** Ends that group: asked first, and after five seconds made to. As root, whoever the environment's user is. */
const END = `pid=$(cat ${PID} 2>/dev/null) || exit 0
rm -f ${PID}
kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || exit 0
n=0
while kill -0 -- "-$pid" 2>/dev/null && [ "$n" -lt 20 ]; do sleep 0.25; n=$((n + 1)); done
kill -KILL -- "-$pid" 2>/dev/null
exit 0`

/**
 * Joins what the command reads and writes to a port in the container, and ends when either side closes.
 * `localhost` is whichever of the loopback addresses the application listens on.
 */
const pipeTo = (port: number) => `exec 3<>/dev/tcp/localhost/${port} || exit 1; cat <&3 & cat <&0 >&3 & wait -n; kill $(jobs -p) 2>/dev/null`

/** How many connections to the server are kept open ahead of the browser, which opens up to six to one address at once. */
const SPARE = 6

/** How long Claude Code may take to work out how the application is started: it reads files and writes one. */
const WORK_OUT_MINUTES = 15

const root = (id: string, script: string) => run('docker', ['exec', '-u', '0', id, 'bash', '-c', script], { env: containerEnv() })

const alive = async (id: string) => (await root(id, `kill -0 "$(cat ${PID})"`)).code === 0

/** Whether something in the container listens on a port. */
const answers = async (id: string, port: number) =>
  (await run('docker', ['exec', id, 'bash', '-c', `exec 3<>/dev/tcp/localhost/${port}`], { env: containerEnv() })).code === 0

/** The end of what the application printed, without a terminal's colours. */
const tail = async (id: string) => (await root(id, `tail -n 30 ${LOG}`)).stdout.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim()

/** End the application a preview started in the task's environment, if one is still there. */
export async function endApplication(task: Task): Promise<void> {
  const id = await containerId(task).catch(() => undefined)
  if (id) await root(id, END)
}

/** Ends the preview that is up; set while one is. */
let halt: (() => void) | undefined

/** The server said to stop. While the preview is still starting, the job's own stop ends it. */
export function stopPreview(): void {
  halt?.()
}

/** Have Claude Code read the repository and write down how its application is started, for a recipe that does not say. */
async function workOut(task: Task, factory: Factory, recipe: Recipe): Promise<Recipe> {
  const written = join(scratch(task), 'preview.json')
  rmSync(written, { force: true })
  const agent = agentName(task, factory, 'prepare')
  note(task.id, 'prepare', { ja: `プレビューの起動方法を ${agent} が調べています`, en: `${agent} is working out how the preview is started` })
  const prompt = readFileSync(join(import.meta.dirname, 'preview.md'), 'utf8').replaceAll(
    '{{recipe}}',
    JSON.stringify({ services: recipe.services, env: recipe.env, setup: recipe.setup, notes: recipe.notes }, null, 2),
  )
  await call(task, factory, 'prepare', prompt, { session: false, minutes: WORK_OUT_MINUTES })
  if (!existsSync(written)) throw new Problem({ ja: '`.actor/preview.json` が書かれていません。', en: '`.actor/preview.json` was not written.' })
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(written, 'utf8'))
  } catch (error) {
    throw new Problem({
      ja: `\`.actor/preview.json\` を JSON として読めません: ${(error as Error).message}`,
      en: `\`.actor/preview.json\` cannot be read as JSON: ${(error as Error).message}`,
    })
  }
  // A file that says nothing says there is nothing to show.
  return saveRecipe({ ...recipe, preview: parsePreview(parsed) ?? null })
}

/** Wait until the application answers on its port. */
async function listening(task: Task, id: string, shown: Preview): Promise<void> {
  const timeout = shown.timeout ?? 300
  const deadline = Date.now() + timeout * 1000
  const ended = async () => {
    const log = await tail(id)
    return new Problem({ ja: `アプリは起動の途中で終了しました。\n${log}`, en: `The application ended while it was starting.\n${log}` })
  }
  for (let tries = 0; !(await answers(id, shown.port)); tries++) {
    if (stopped.has(task.id)) throw new Error('Stopped.')
    if (!(await alive(id))) throw await ended()
    if (Date.now() > deadline) {
      const log = await tail(id)
      throw new Problem({
        ja: `${timeout} 秒待っても、アプリはポート ${shown.port} を開きませんでした。\n${log}`,
        en: `The application did not open the port ${shown.port} within ${timeout} seconds.\n${log}`,
      })
    }
    progress(await tail(id))
    // Asked often at first: an application that is quick to start is not kept waiting.
    await sleep(tries < 10 ? 500 : 2000)
  }
  // The port answers: the application's, and not somebody else's while the application has ended.
  if (!(await alive(id))) throw await ended()
  progress('')
}

/**
 * Carry the server's connections to the application until the preview is told to stop, or the application ends.
 * A few connections to the server are kept open and idle; the first bytes on one start the command that joins it
 * to the application's port, and another is opened in its place.
 */
function carry(channel: string, id: string, port: number): Promise<void> {
  const server = new URL(process.env.ACTOR_SERVER ?? 'http://127.0.0.1:12001')
  const key = process.env.ACTOR_NODE_KEY ?? ''
  const spare = new Set<Duplex>()
  const pipes = new Set<ChildProcess>()
  let over = false
  let dialing = 0
  let refused = 0

  return new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      if (over) return
      over = true
      halt = undefined
      clearInterval(watch)
      for (const socket of spare) socket.destroy()
      // A pipe ends by itself once its input closes; one that does not is ended.
      for (const pipe of pipes) pipe.stdin?.end()
      setTimeout(
        () => {
          for (const pipe of pipes) pipe.kill('SIGKILL')
          if (error) reject(error)
          else resolve()
        },
        pipes.size ? 500 : 0,
      )
    }
    halt = () => finish()

    const connect = (socket: Duplex, first: Buffer) => {
      const pipe = spawn('docker', ['exec', '-i', id, 'bash', '-c', pipeTo(port)], { env: containerEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
      pipes.add(pipe)
      pipe.stdin.on('error', () => undefined)
      pipe.stdin.write(first)
      socket.pipe(pipe.stdin)
      pipe.stdout.pipe(socket)
      socket.on('close', () => pipe.stdin.end())
      pipe.on('error', () => socket.destroy())
      pipe.on('close', () => {
        pipes.delete(pipe)
        socket.end()
      })
    }

    const fill = () => {
      while (!over && spare.size + dialing < SPARE) dial()
    }

    const dial = () => {
      dialing++
      let settled = false
      const failed = () => {
        if (settled) return
        settled = true
        dialing--
        refused++
        // The server is away, or busy: asked again, each time a little later.
        if (!over) setTimeout(fill, Math.min(250 * 2 ** refused, 5000))
      }
      const asked = request({
        host: server.hostname,
        port: server.port || 80,
        path: `/agent/tunnel/${channel}`,
        headers: { connection: 'Upgrade', upgrade: 'actor-tunnel', authorization: `Bearer ${key}` },
      })
      asked.on('upgrade', (_response, socket, head) => {
        settled = true
        dialing--
        refused = 0
        if (over) return void socket.destroy()
        socket.setKeepAlive(true, 15_000)
        socket.setNoDelay(true)
        socket.on('error', () => socket.destroy())
        spare.add(socket)
        const gone = () => {
          if (spare.delete(socket)) fill()
        }
        socket.once('close', gone)
        const used = (first: Buffer) => {
          spare.delete(socket)
          socket.off('close', gone)
          socket.pause()
          connect(socket, first)
          fill()
        }
        if (head.length) used(head)
        else socket.once('data', used)
      })
      asked.on('response', response => {
        response.resume()
        // The server no longer has this preview: there is nothing left to carry.
        if (response.statusCode === 410) finish()
        else failed()
      })
      asked.on('error', failed)
      asked.end()
    }

    // An application that falls over is not started again: the operator hears what it said.
    const watch = setInterval(() => {
      void alive(id).then(async there => {
        if (there || over) return
        const log = await tail(id)
        finish(new Problem({ ja: `アプリが終了しました。\n${log}`, en: `The application ended.\n${log}` }))
      })
    }, 15_000)

    fill()
  })
}

/**
 * One preview, from the environment to its end: start the task's containers again where they were stopped, and
 * what its recipe runs beside them; start the application and wait for its port; then carry connections to it.
 */
export async function preview(job: Extract<Job, { op: 'preview' }>, send: (message: Upstream) => void): Promise<void> {
  const { task, factory } = job
  // What actor says as it starts a preview is for the window beside the button and no part of the task's record.
  // What Claude Code does to work out the command is the task's: it is kept, and costs what the record says.
  let kept = false
  begin(
    message => {
      if (message.type !== 'event') return send(message)
      const data = message.data as { type?: string; level?: string; text?: unknown } | null
      if (data?.type === 'actor' && (data.level === 'info' || data.level === 'error') && data.text !== undefined)
        send({ type: 'step', text: data.text as Extract<Upstream, { type: 'step' }>['text'], level: data.level })
      if (kept) send(message)
    },
    task,
    job,
  )
  const repo = factory.repositories[task.repo]
  if (!repo) throw new Error(`factory.yaml has no repository named ${task.repo}`)
  if (!existsSync(workDir(task))) throw new Problem({ ja: 'このタスクのチェックアウトが、ノードにありません。', en: "The task's checkout is not on its node." })
  let started: string | undefined
  const start = async () =>
    up(
      task,
      repo.github,
      true,
      await cacheVolumes(repo.github, [...(recipeNow?.caches ?? []), ...(job.equipment?.tools.length ? [TOOLS_DIR] : [])]),
      recipeNow?.install,
    )
  try {
    await start()
    if (stopped.has(task.id)) throw new Error('Stopped.')
    let recipe = await companions(task, factory, repo)
    if (recipe.preview === undefined) {
      if (recipe.source === 'operator')
        throw new Problem({
          ja: '手順書に、プレビューの起動方法（preview）が書かれていません。工場設定の手順書に書いてください。',
          en: "The recipe does not say how the preview is started (preview). Write it in the recipe, in the factory's settings.",
        })
      kept = true
      recipe = await workOut(task, factory, recipe).finally(() => (kept = false))
    }
    const shown = recipe.preview
    if (!shown)
      throw new Problem({
        ja: 'このリポジトリには、ブラウザで開けるものがありません（手順書の preview が null）。',
        en: "This repository has nothing a browser could open (the recipe's preview is null).",
      })
    let id = await containerId(task)
    // One left by a preview whose worker did not get to end it.
    await root(id, END)
    // Something else listens on the application's port already: a server a stage started and left running, most
    // likely. The application could not open the port, and the browser would be shown whatever is there. The
    // task's containers are stopped and started again, as they are after a wait in review, which ends all that
    // a stage left in them.
    if (await answers(id, shown.port)) {
      note(task.id, 'prepare', {
        ja: `ポート ${shown.port} を、環境に残っていたプロセスが使っています。環境を止めて、起動し直します`,
        en: `Something left in the environment listens on port ${shown.port}. The environment is stopped and started again`,
      })
      await pause(task)
      await start()
      if (stopped.has(task.id)) throw new Error('Stopped.')
      await companions(task, factory, repo)
      id = await containerId(task)
      if (await answers(id, shown.port))
        throw new Problem({
          ja: `ポート ${shown.port} は、環境を起動し直しても、ほかのプロセスが使っています。アプリを起動できません。手順書の preview のポートと、環境が自分で起動するものを確かめてください。`,
          en: `Something else listens on port ${shown.port} even after the environment was started again, so the application cannot be started. Check the port of the recipe's preview against what the environment starts by itself.`,
        })
    }
    const command = shown.command.length > 160 ? `${shown.command.slice(0, 160)}…` : shown.command
    note(task.id, 'prepare', { ja: `アプリを起動しています: ${command}`, en: `Starting the application: ${command}` })
    started = id
    const begun = await devcontainer(task, 'exec', [...remoteEnv(task, { ...recipe.env, ...shown.env }), 'bash', '-lc', START, shown.command])
    if (stopped.has(task.id)) throw new Error('Stopped.')
    if (begun.code !== 0)
      throw new Problem({
        ja: `アプリを起動できませんでした（終了コード ${begun.code}）。\n${begun.stderr.trim()}`,
        en: `The application could not be started (exit code ${begun.code}).\n${begun.stderr.trim()}`,
      })
    await listening(task, id, shown)
    // Told to stop in the last wait for the port.
    if (stopped.has(task.id)) throw new Error('Stopped.')
    send({ type: 'preview', port: shown.port, path: shown.path ?? '/' })
    await carry(job.channel, id, shown.port)
  } finally {
    progress('')
    if (started) await root(started, END)
  }
}
