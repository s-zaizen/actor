import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { containerEnv } from '../core/credentials.ts'
import { must, run } from '../core/exec.ts'
import type { Factory, Repository } from '../core/factory.ts'
import { Problem, inLanguage, mapped, said, stacked } from '../core/i18n.ts'
import type { Localized } from '../core/i18n.ts'
import { DATA } from '../core/paths.ts'
import { parseRecipe, written } from '../core/recipe.ts'
import type { Recipe, Service } from '../core/recipe.ts'
import type { Task } from '../core/task.ts'
import { RECIPE_FILE } from './briefing.ts'
import { agentName, call, remoteEnv } from './call.ts'
import { attach, cacheVolumes, confine, containerId } from './containers.ts'
import { devcontainer, saveInstalled, up } from './devcontainer.ts'
import { checkout } from './git.ts'
import {
  filled,
  installMarker,
  network,
  note,
  operatorEnv,
  progress,
  recipeNow,
  report,
  restMarker,
  saveRecipe,
  serviceUnit,
  sleep,
  stopped,
  workDir,
} from './job.ts'
import { diskFull, memoryFailure, memoryKills } from './memory.ts'
import { confinement } from './containers.ts'

/**
 * What a repository needs beside its environment, from its recipe: the
 * services, the setup, and having Claude Code write or correct the recipe.
 */

/** The clone's folder for what actor puts there, which the environment's user, who may not be the host's, can write to. Git ignores it. */
function scratch(task: Task): string {
  const folder = join(workDir(task), '.actor')
  mkdirSync(folder, { recursive: true })
  chmodSync(folder, 0o777)
  const exclude = join(workDir(task), '.git', 'info', 'exclude')
  if (!readFileSync(exclude, 'utf8').includes('/.actor/')) appendFileSync(exclude, '\n/.actor/\n')
  return folder
}

/** Put the recipe where the stages can read and correct it, unless it is there: Claude Code's own, or one a stage has corrected. */
export function layOut(task: Task, recipe: Recipe): void {
  const file = join(scratch(task), 'environment.json')
  if (existsSync(file)) return
  writeFileSync(file, JSON.stringify({ changes: [], ...written(recipe) }, null, 2))
  chmodSync(file, 0o666)
}

/** Hand the server the recipe as the stages left it, when they corrected it. */
export function propose(task: Task, factory: Factory, repo: Repository, recipe: Recipe): void {
  try {
    const parsed = JSON.parse(readFileSync(join(workDir(task), RECIPE_FILE), 'utf8')) as { changes?: unknown }
    const corrected = parseRecipe(parsed, repo.github, factory, recipe.source)
    const [before, after]: Record<string, unknown>[] = [written(recipe), written(corrected)]
    const parts = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(part => JSON.stringify(before[part]) !== JSON.stringify(after[part]))
    if (parts.length === 0) return
    const reasons = (Array.isArray(parsed.changes) ? parsed.changes : []).map(String).filter(Boolean)
    report({ type: 'proposal', reasons, recipe: corrected })
    // A stage that corrected the recipe and wrote no reason has still changed it: the parts that differ are named.
    note(
      task.id,
      null,
      reasons.length
        ? {
            ja: `手順書の修正案があります（${reasons.length} 件）。自己改善のページで確認できます。`,
            en: `There is a proposal for the recipe (${reasons.length} ${reasons.length === 1 ? 'change' : 'changes'}). It can be reviewed on the Self Improvement page.`,
          }
        : {
            ja: `手順書の修正案があります（変わるのは ${parts.join('、')}。理由は書かれていません）。自己改善のページで確認できます。`,
            en: `There is a proposal for the recipe (it changes ${parts.join(', ')}, and gives no reason). It can be reviewed on the Self Improvement page.`,
          },
    )
  } catch (error) {
    const why = said(error)
    note(
      task.id,
      null,
      { ja: `手順書の修正案を読めませんでした: ${inLanguage(why, 'ja')}`, en: `The proposal for the recipe could not be read: ${inLanguage(why, 'en')}` },
      'error',
    )
  }
}

/** How long Claude Code may take to write or correct a recipe. It reads files and writes one; it is not there to run the project's checks. */
const RECIPE_MINUTES = 30

/**
 * Work of actor's own that a recipe has no part in, such as fetching a repository. It is tried a second time,
 * and a failure carries `own`: Claude Code is not asked to correct a recipe for it.
 */
async function own<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch {
    await sleep(3000)
    return work().catch(error => {
      throw Object.assign(error as Error, { own: true })
    })
  }
}

/** Start one service, or find it running, and wait until it listens. `main` is the task's own container. `rested` says the task's containers were stopped while it waited for the operator. */
async function startService(task: Task, factory: Factory, service: Service, main: string, rested: boolean): Promise<void> {
  const env = containerEnv()
  const origin = service.repository ?? service.image
  const settings = Object.entries(service.env ?? {}).map(([key, value]) => [key, filled(task, value)] as const)
  // Asked from the task's own container: what matters is that its code can reach the service.
  const listening = async () =>
    service.port !== undefined && (await run('docker', ['exec', main, 'bash', '-c', `exec 3<>/dev/tcp/${service.name}/${service.port}`], { env })).code === 0
  let alive: () => Promise<boolean>
  let log: () => Promise<string>

  note(task.id, 'prepare', { ja: `${service.name}（${origin}）を立ち上げています`, en: `Bringing up ${service.name} (${origin})` })
  if (service.image) {
    const name = `${network(task)}-${service.name}`
    alive = async () => (await run('docker', ['inspect', '-f', '{{.State.Running}}', name], { env })).stdout.trim() === 'true'
    log = async () => {
      const logs = await run('docker', ['logs', '--tail', '30', name], { env })
      return `${logs.stdout}\n${logs.stderr}`.trim()
    }
    // Stopped while the task waited, it is started as it was: a database in it keeps what the setup put there.
    if ((await alive()) || (rested && (await run('docker', ['start', name], { env })).code === 0)) await confine(name)
    else {
      await run('docker', ['rm', '-fv', name], { env })
      await must(
        'docker',
        [
          'run',
          '-d',
          '--name',
          name,
          '--label',
          `actor.task=${task.id}`,
          '--network',
          network(task),
          '--network-alias',
          service.name,
          ...confinement(),
          // By name only: docker takes the values from its own environment.
          ...settings.flatMap(([key]) => ['-e', key]),
          service.image,
          ...(service.command ? ['sh', '-c', service.command] : []),
        ],
        { env: { ...env, ...Object.fromEntries(settings) } },
      )
    }
  } else {
    const unit = serviceUnit(task, service)
    const repo = Object.values(factory.repositories).find(candidate => candidate.github === service.repository)
    if (!repo)
      throw new Problem({
        ja: `${service.name}: ${service.repository} は工場の定義にありません。`,
        en: `${service.name}: ${service.repository} is not in the factory's definition.`,
      })
    if (!existsSync(workDir(unit))) await own(() => checkout(repo, workDir(unit), true))
    // An environment that does not build is not something a better recipe fixes.
    const caches = await cacheVolumes(repo.github, service.caches)
    await up(unit, repo.github, false, caches).catch(error => {
      throw Object.assign(error as Error, { environment: true })
    })
    const id = await containerId(unit)
    await confine(id)
    await attach(task, id, service.name)
    alive = async () => (await run('docker', ['exec', id, 'sh', '-c', 'kill -0 "$(cat /tmp/actor-service.pid)"'], { env })).code === 0
    log = async () => (await run('docker', ['exec', id, 'tail', '-n', '30', '/tmp/actor-service.log'], { env })).stdout.trim()
    if (!(await alive())) {
      const command = service.command!.length > 160 ? `${service.command!.slice(0, 160)}…` : service.command!
      note(task.id, 'prepare', { ja: `${service.name} を起動しています: ${command}`, en: `Starting ${service.name}: ${command}` })
      await devcontainer(unit, 'exec', [
        ...settings.flatMap(([key, value]) => ['--remote-env', `${key}=${value}`]),
        'bash',
        '-lc',
        'nohup bash -lc "$0" > /tmp/actor-service.log 2>&1 < /dev/null & echo $! > /tmp/actor-service.pid',
        service.command!,
      ])
    }
  }

  const timeout = service.timeout ?? 900
  const deadline = Date.now() + timeout * 1000
  // Without a port there is nothing to wait for but a moment in which it could fall over.
  if (service.port === undefined) await sleep(5000)
  while (!(await listening())) {
    if (stopped.has(task.id)) throw new Error('Stopped.')
    if (!(await alive())) {
      const tail = await log()
      throw new Problem({ ja: `${service.name} は起動の途中で終了しました。\n${tail}`, en: `${service.name} ended while it was starting.\n${tail}` })
    }
    if (service.port === undefined) return
    if (Date.now() > deadline) {
      const tail = await log()
      throw new Problem({
        ja: `${service.name} は ${timeout} 秒待ってもポート ${service.port} が開きませんでした。\n${tail}`,
        en: `${service.name} did not open the port ${service.port} within ${timeout} seconds.\n${tail}`,
      })
    }
    progress(await log())
    await sleep(3000)
  }
  progress('')
  note(task.id, 'prepare', { ja: `${service.name} が :${service.port} で待ち受けています`, en: `${service.name} is listening on :${service.port}` })
}

/**
 * Install what the recipe says the environment itself needs, unless it is in it: an environment started from the
 * one that was saved with it has it, and so has this task's own once it was installed there. `untouched` says
 * that nothing has happened in the environment since it was created: it is then saved with what was installed,
 * and the repository's next task starts from that. An environment the agent has worked in is not saved.
 */
async function install(task: Task, repo: Repository, recipe: Recipe, untouched: boolean): Promise<void> {
  const marker = installMarker(task)
  const wanted = JSON.stringify(recipe.install)
  const first = !existsSync(marker)
  if (!first && readFileSync(marker, 'utf8') === wanted) return
  for (const command of recipe.install) {
    note(task.id, 'prepare', { ja: `インストール: ${command}`, en: `Install: ${command}` })
    const result = await devcontainer(task, 'exec', ['bash', '-lc', command], progress, progress)
    progress('')
    if (stopped.has(task.id)) throw new Error('Stopped.')
    if (result.code !== 0) {
      const tail = `${result.stdout}\n${result.stderr}`
        .split(/\r?\n/)
        .filter(line => line.trim())
        .slice(-20)
        .join('\n')
      throw new Problem({
        ja: `インストールの「${command}」が失敗しました（終了コード ${result.code}）。\n${tail}`,
        en: `The install command "${command}" failed (exit code ${result.code}).\n${tail}`,
      })
    }
  }
  writeFileSync(marker, wanted)
  if (recipe.install.length && first && untouched) await saveInstalled(task, repo.github, recipe.install)
}

/**
 * Run the project's own setup in the task's environment, once per task and
 * again when the recipe's setup changes.
 */
async function setup(task: Task, recipe: Recipe): Promise<void> {
  const marker = join(DATA, 'work', task.id, '.setup')
  const wanted = JSON.stringify(recipe.setup)
  if (recipe.setup.length === 0 || (existsSync(marker) && readFileSync(marker, 'utf8') === wanted)) return
  for (const command of recipe.setup) {
    note(task.id, 'prepare', { ja: `セットアップ: ${command}`, en: `Setup: ${command}` })
    const result = await devcontainer(task, 'exec', [...remoteEnv(task, recipe.env), 'bash', '-lc', command], progress, progress)
    progress('')
    if (stopped.has(task.id)) throw new Error('Stopped.')
    if (result.code !== 0) {
      const tail = `${result.stdout}\n${result.stderr}`
        .split(/\r?\n/)
        .filter(line => line.trim())
        .slice(-20)
        .join('\n')
      throw new Problem({
        ja: `セットアップの「${command}」が失敗しました（終了コード ${result.code}）。\n${tail}`,
        en: `The setup command "${command}" failed (exit code ${result.code}).\n${tail}`,
      })
    }
  }
  writeFileSync(marker, wanted)
}

/**
 * Have Claude Code read the repository, and the others in the definition, and
 * write down what has to run beside it. `failure` is what went wrong with the
 * recipe so far.
 */
async function investigate(task: Task, factory: Factory, repo: Repository, failure?: string): Promise<Recipe> {
  const folder = scratch(task)
  mkdirSync(join(folder, 'repos'), { recursive: true })

  const readable: string[] = []
  for (const [name, other] of Object.entries(factory.repositories)) {
    if (other.github === repo.github) continue
    const copy = join(folder, 'repos', name)
    try {
      if (!existsSync(copy)) await checkout(other, copy, false)
      readable.push(`- \`.actor/repos/${name}/\`: ${other.github}`)
    } catch (error) {
      const why = mapped(said(error), text => text.split('\n')[0])
      note(task.id, 'prepare', {
        ja: `${other.github} を読めませんでした: ${inLanguage(why, 'ja')}`,
        en: `${other.github} could not be read: ${inLanguage(why, 'en')}`,
      })
    }
  }

  const written = join(folder, 'environment.json')
  rmSync(written, { force: true })
  // By its name: on a model that is not Claude's, Claude Code is not the one at work.
  const agent = agentName(task, factory, 'prepare')
  note(
    task.id,
    'prepare',
    failure
      ? { ja: `手順書を ${agent} が直しています`, en: `${agent} is correcting the recipe` }
      : { ja: `一緒に立ち上げるものを ${agent} が調べています`, en: `${agent} is working out what has to run beside it` },
  )
  const prompt = readFileSync(join(import.meta.dirname, 'environment.md'), 'utf8')
    .replaceAll('{{repository}}', repo.github)
    .replaceAll('{{repositories}}', readable.join('\n') || '(There are no other repositories.)')
    .replaceAll('{{given}}', Object.keys(operatorEnv.get(task.id) ?? {}).join(', ') || '(none yet)')
    // The title of the task it is prepared for says which language the operator writes in.
    .replaceAll('{{request}}', `"${task.title}"`)
    .replaceAll(
      '{{failure}}',
      failure
        ? `## What went wrong with the last recipe\n\nThe last recipe ran into the problem below. Find its cause and correct the recipe. Correct only what the problem concerns: write the rest of the recipe as it was, and do not look into everything again or run the tests and checks again to make sure.\n\n${failure}`
        : '',
    )
  await call(task, factory, 'prepare', prompt, { session: false, minutes: RECIPE_MINUTES })
  if (!existsSync(written)) throw new Problem({ ja: '`.actor/environment.json` が書かれていません。', en: '`.actor/environment.json` was not written.' })
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(written, 'utf8'))
  } catch (error) {
    throw new Problem({
      ja: `\`.actor/environment.json\` を JSON として読めません: ${(error as Error).message}`,
      en: `\`.actor/environment.json\` cannot be read as JSON: ${(error as Error).message}`,
    })
  }
  return saveRecipe({ ...parseRecipe(parsed, repo.github, factory, 'agent'), measured: recipeNow?.measured })
}

/**
 * Start what the repository needs beside its environment and run its setup, from its recipe.
 * Without a recipe Claude Code writes one first; when a start fails, Claude
 * Code gets the failure and corrects the recipe. Safe to repeat.
 */
export async function companions(task: Task, factory: Factory, repo: Repository): Promise<Recipe> {
  const rested = existsSync(restMarker(task))
  rmSync(restMarker(task), { force: true })
  let recipe = recipeNow
  let failure: Localized | undefined
  // As it was created, until the agent works in it to write the recipe or to correct it.
  let untouched = true
  const killsBefore = await memoryKills(task)
  for (let attempt = 0; ; attempt++) {
    try {
      if (!recipe || failure) {
        untouched = false
        recipe = await investigate(
          task,
          factory,
          repo,
          failure &&
            `${recipe ? `${JSON.stringify({ services: recipe.services, env: recipe.env, install: recipe.install, setup: recipe.setup }, null, 2)}\n\n` : ''}${inLanguage(failure, 'en')}`,
        )
      }
      await install(task, repo, recipe, untouched)
      if (recipe.services.length) {
        await run('docker', ['network', 'create', network(task)], { env: containerEnv() })
        const main = await containerId(task)
        await confine(main)
        await attach(task, main)
        for (const service of recipe.services) await startService(task, factory, service, main, rested && attempt === 0)
      }
      await setup(task, recipe)
      if (recipe.services.length || recipe.install.length || recipe.setup.length || recipe.lastStart)
        recipe = saveRecipe({ ...recipe, lastStart: { ok: true, at: new Date().toISOString() } })
      const given = operatorEnv.get(task.id) ?? {}
      const unset = recipe.secrets.filter(secret => !(secret.name in given)).map(secret => secret.name)
      if (unset.length)
        note(task.id, 'prepare', {
          ja: `設定されていない値: ${unset.join('、')}（工場の設定で入れられます）`,
          en: `Values that are not set: ${unset.join(', ')} (they can be entered in the factory's settings)`,
        })
      return recipe
    } catch (error) {
      failure = said(error)
      if (stopped.has(task.id)) throw error
      progress('')
      // Not the recipe's doing, so not held against it and not Claude Code's to correct: actor's own work failed,
      // or Claude Code did not get a recipe written in time.
      if ((error as { own?: boolean }).own) {
        throw new Problem(
          stacked(
            {
              ja: 'リポジトリを取得できませんでした。手順書の問題ではありません。「もう一度実行」してください。',
              en: 'A repository could not be fetched. The recipe is not at fault. "Run again".',
            },
            failure,
          ),
        )
      }
      if ((error as { limit?: boolean }).limit) {
        throw new Problem(stacked({ ja: '手順書を用意できませんでした。', en: 'The recipe could not be prepared.' }, failure))
      }
      if (recipe) recipe = saveRecipe({ ...recipe, lastStart: { ok: false, at: new Date().toISOString(), error: failure } })
      if ((error as { environment?: boolean }).environment) throw error
      // Nor can a recipe answer a limit the operator set.
      const memory = await memoryFailure(task, killsBefore)
      if (memory) throw Object.assign(new Problem(stacked(memory, failure)), { memory: true })
      // A full disk fails everything in ways a recipe cannot answer; Claude Code would only bend the recipe around it.
      if (await diskFull(task))
        throw new Problem(
          stacked(
            {
              ja: 'Docker のディスクの空きがなくなりました。空きを作ってから「もう一度実行」してください。',
              en: 'Docker\'s disk has no room left. Make room, then "Run again".',
            },
            failure,
          ),
        )
      // An operator's recipe is theirs to correct; Claude Code gets two tries at its own.
      if (recipe?.source === 'operator' || attempt === 2)
        throw new Problem(stacked({ ja: '環境を用意できませんでした。', en: 'The environment could not be prepared.' }, failure))
      note(task.id, 'prepare', failure, 'error')
    }
  }
}
