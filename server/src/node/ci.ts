import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { labelsOf, reader } from '../core/ci.ts'
import type { Job } from '../core/ci.ts'
import { containerEnv } from '../core/credentials.ts'
import { must, run } from '../core/exec.ts'
import type { Repository, Stage } from '../core/factory.ts'
import { Problem } from '../core/i18n.ts'
import { DATA } from '../core/paths.ts'
import type { Ci } from '../core/recipe.ts'
import type { Task } from '../core/task.ts'
import { confinement, runtime } from './containers.ts'
import { against, alone, git } from './git.ts'
import { children, note, progress, projectName, stopped, track, workDir } from './job.ts'

/**
 * A repository's own CI, run on the node: its GitHub Actions workflows under act (https://github.com/nektos/act,
 * MIT), the way a pull request starts them, on the task's work as it stands and, where something fails, on the
 * commit the task started from. act is not part of actor: the container the run happens in fetches its release
 * when it has none.
 *
 * A workflow is the repository's code and starts containers of its own, so it gets a Docker of its own to do
 * that in: a container under the node's runtime for containers within containers, never the node's Docker. No
 * token and no secret goes in. What a workflow fetches of its own repository it is answered from a copy made of
 * the task's clone.
 */

/**
 * The release of act a run uses, and the checksums GitHub publishes for its archives: a week old or more when it
 * was chosen, as actor's own dependencies are (docs/development.md).
 */
const ACT = {
  version: '0.2.99',
  x86_64: '244abf6b011257ae959be907d618a8243863991020190c9107e151b545e32cdd',
  arm64: 'e7544abd0d74a06fd63a158a45c0f935c54a3f8759bf4c615034b1eb66d3a950',
}

/** The image the run's own Docker is: Docker's, with a daemon in it. */
const DOCKER = 'docker:29.10.1-dind'

/** The image a job runs in where the recipe names none for its runner: the one act itself takes for GitHub's Ubuntu runners. */
const IMAGE = 'catthehacker/ubuntu:act-latest'

/** Where act and what it downloads are kept in the run's container, on a volume that outlives it. */
const KEPT = '/actor-cache'

const PROGRAM = `${KEPT}/act/${ACT.version}/act`

const INSTALL = `set -e
d="${KEPT}/act/${ACT.version}"
if [ ! -x "$d/act" ]; then
  case "$(uname -m)" in
    x86_64 | amd64) r=x86_64 sum=${ACT.x86_64} ;;
    aarch64 | arm64) r=arm64 sum=${ACT.arm64} ;;
    *) echo "act has no release for $(uname -m)." >&2; exit 1 ;;
  esac
  mkdir -p "$d"
  w="$(mktemp -d "$d/.part.XXXXXX")"
  wget -q -O "$w/act.tar.gz" "https://github.com/nektos/act/releases/download/v${ACT.version}/act_Linux_$r.tar.gz"
  echo "$sum  $w/act.tar.gz" | sha256sum -c - >&2
  tar -xzf "$w/act.tar.gz" -C "$w" act
  mv -f "$w/act" "$d/act"
  rm -rf "$w"
fi`

/** Whether this node can run a repository's CI: it needs a runtime under which a container may run a Docker of its own. */
export const runsCi = () => Boolean(runtime)

const env = () => containerEnv()

/** Git outside a task's clone: in a copy of it made for a run. */
const gitIn = (dir: string, args: string[]) => must('git', ['-c', 'safe.directory=*', '-c', 'core.hooksPath=/dev/null', '-C', dir, ...args])

/**
 * The task's work as a commit, without a change to its clone: what is there, new files included, staged into a
 * throwaway index and committed on top of where the clone stands. The clone keeps it under a name of actor's own.
 * A workflow reads what changed from the commits, so the work has to be one.
 */
async function snapshot(task: Task): Promise<string> {
  const index = join(DATA, 'work', task.id, `.index-check-${process.pid}`)
  const options = { cwd: workDir(task), env: { ...process.env, GIT_INDEX_FILE: index } }
  try {
    copyFileSync(join(workDir(task), '.git', 'index'), index)
    await must('git', ['-c', 'safe.directory=*', 'add', '-A'], options)
    const tree = (await must('git', ['-c', 'safe.directory=*', 'write-tree'], options)).trim()
    const head = (await git(task, ['rev-parse', 'HEAD'])).trim()
    if (tree === (await git(task, ['rev-parse', 'HEAD^{tree}'])).trim()) return head
    // A commit has an author even where the node has none set.
    const author = ['-c', 'user.name=actor', '-c', 'user.email=actor@localhost']
    const commit = (await git(task, [...author, 'commit-tree', tree, '-p', head, '-m', 'The work as it stands, for the checks'])).trim()
    await git(task, ['update-ref', 'refs/actor/check', commit])
    return commit
  } finally {
    rmSync(index, { force: true })
  }
}

/** The branch a pull request of the task would go to: the definition's, or the repository's own default. */
async function baseBranch(task: Task, repo: Repository): Promise<string> {
  if (repo.base) return repo.base
  const named = (await git(task, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).catch(() => '')).trim().replace(/^origin\//, '')
  return named || 'main'
}

/** A line of act's as far as the record follows a run by it: which job it is of, what it says, and how a job ended. */
function told(line: string): { job?: string; msg?: string; jobResult?: string } {
  try {
    return line.startsWith('{') ? (JSON.parse(line) as { job?: string; msg?: string; jobResult?: string }) : {}
  } catch {
    return {}
  }
}

/** A value as a line of the file act reads variables from. */
const variable = (name: string, value: string) => `${name}="${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n')}"`

/** What a run on a commit found, kept on the node by the commit and by what it was run with: the same question is not asked twice. */
function keptFile(repo: Repository, commit: string, ci: Ci): string {
  const how = createHash('sha256')
    .update(JSON.stringify([ACT.version, ci]))
    .digest('hex')
    .slice(0, 12)
  return join(DATA, 'checks', repo.github.replace(/[^\w.-]+/g, '-'), `${commit}.${how}.json`)
}

/** The volumes that keep, between runs, what the run's Docker pulled and what act downloaded for a repository. */
async function volumes(repo: Repository): Promise<{ docker: string; kept: string }> {
  const slug = repo.github.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const names = { docker: `actor-check-${slug}-docker`, kept: `actor-check-${slug}-act` }
  for (const [path, volume] of [
    ['checks: Docker', names.docker],
    ['checks: act', names.kept],
  ]) {
    if ((await run('docker', ['volume', 'inspect', volume], { env: env() })).code === 0) continue
    await must(
      'docker',
      ['volume', 'create', '--label', 'actor.cache=1', '--label', `actor.repository=${repo.github}`, '--label', `actor.path=${path}`, volume],
      {
        env: env(),
      },
    )
  }
  return names
}

/** What a run of the CI came to: its jobs on the work, and on the commit the task started from where they were run there. */
export interface CiRun {
  head: Job[]
  base?: Job[]
  /** The run was ended because the stage's time was up. */
  late: boolean
  /** The task has changed nothing: what fails, fails on the commit it started from. */
  unchanged: boolean
}

/** One run of a repository's CI in its turn, as its parts share it: whose it is, with what, until when, where its copies are and what its container is called. */
interface Turn {
  task: Task
  stage: Stage
  repo: Repository
  ci: Ci
  until: number
  /** The folder of the copies made for the run, which its container sees at the same place. */
  scratch: string
  container: string
  /** Set once the stage's time is up: nothing more is started, and what was cut short is told as such. */
  late: boolean
}

/** A copy of the repository, at a commit, as a pull request from `ref` to `target`: what act is told the event is. */
interface Copy {
  dir: string
  sha: string
  ref: string
}

/**
 * Turn the repository's CI on the task's work, and where a job fails, on the commit the task started from too. One
 * run at a time on a node: a run may hold much of what the node has, and what its Docker keeps is one run's at a time.
 */
export async function runCi(task: Task, stage: Stage, repo: Repository, ci: Ci, until: number): Promise<CiRun> {
  const turn: Turn = { task, stage, repo, ci, until, scratch: join(DATA, 'work', task.id, '.check'), container: `${projectName(task)}-check`, late: false }
  return alone(
    join(DATA, 'checks', 'run'),
    () => inTurn(turn),
    () => note(task.id, stage.id, { ja: 'ほかのタスクの検査が終わるのを待っています', en: "Waiting for another task's checks to end" }),
    () => stopped.has(task.id),
  )
}

async function inTurn(turn: Turn): Promise<CiRun> {
  const { task, stage, repo, ci, scratch } = turn
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(scratch, { recursive: true })
  try {
    const commit = await snapshot(task)
    const base = await against(task)
    const target = await baseBranch(task, repo)
    const origin = `https://github.com/${repo.github}.git`
    // Copies of the clone, each whole in itself: the work as a commit, and what a workflow's own fetches are answered from.
    const head: Copy = { dir: join(scratch, 'head'), sha: commit, ref: task.branch ?? 'actor/check' }
    await must('git', ['init', '-q', head.dir])
    const from = commit === (await git(task, ['rev-parse', 'HEAD'])).trim() ? 'HEAD' : 'refs/actor/check'
    await gitIn(head.dir, ['fetch', '-q', '--no-tags', workDir(task), `+${from}:refs/heads/${head.ref}`, '+refs/remotes/origin/*:refs/remotes/origin/*'])
    await gitIn(head.dir, ['checkout', '-q', head.ref])
    await gitIn(head.dir, ['remote', 'add', 'origin', origin])
    await must('git', ['clone', '-q', '--bare', '--no-local', head.dir, mirror(turn)])
    await gitIn(mirror(turn), ['update-ref', `refs/heads/${target}`, base])
    writeFileSync(
      join(scratch, 'vars'),
      Object.entries(ci.vars)
        .map(([key, value]) => `${variable(key, value)}\n`)
        .join(''),
    )
    await start(turn)

    const jobs = await act(turn, head, { ref: target, sha: base })
    const failed = jobs.some(job => job.result === 'failed' || job.result === 'unfinished')
    // Nothing changed, nothing failed, or no time left: there is nothing to hold the failures against.
    if (!failed || commit === base || turn.late) return { head: jobs, late: turn.late, unchanged: commit === base }
    const known = keptFile(repo, base, ci)
    if (existsSync(known)) return { head: jobs, base: JSON.parse(readFileSync(known, 'utf8')) as Job[], late: false, unchanged: false }
    note(task.id, stage.id, {
      ja: `落ちたジョブがあるので、出発点のコミット（${base.slice(0, 7)}）でも走らせて比べます`,
      en: `A job failed: running the commit the task started from (${base.slice(0, 7)}) too, to compare`,
    })
    const there: Copy = { dir: join(scratch, 'base'), sha: base, ref: target }
    await must('git', ['clone', '-q', '--no-local', head.dir, there.dir])
    await gitIn(there.dir, ['fetch', '-q', '--no-tags', head.dir, '+refs/remotes/origin/*:refs/remotes/origin/*'])
    await gitIn(there.dir, ['checkout', '-q', '--detach', base])
    await gitIn(there.dir, ['remote', 'set-url', 'origin', origin])
    const before = await act(turn, there, { ref: target, sha: base })
    // A run that was cut short says nothing lasting of the commit.
    if (!turn.late) {
      mkdirSync(join(known, '..'), { recursive: true })
      writeFileSync(known, JSON.stringify(before))
    }
    return { head: jobs, base: before, late: turn.late, unchanged: false }
  } finally {
    await run('docker', ['rm', '-fv', turn.container], { env: env() })
    rmSync(scratch, { recursive: true, force: true })
  }
}

/** The copy a workflow's fetches of its own repository are answered from, in place of GitHub. */
const mirror = (turn: Turn) => join(turn.scratch, 'origin.git')

/**
 * Start the run's container: a Docker of its own, with the copies to read and what is kept between runs, and act
 * in it. One a run that was cut off left behind goes first.
 */
async function start({ task, stage, repo, scratch, container }: Turn): Promise<void> {
  await run('docker', ['rm', '-fv', container], { env: env() })
  const kept = await volumes(repo)
  note(task.id, stage.id, { ja: '検査用のコンテナを立ち上げています', en: "Starting the checks' container" })
  await must(
    'docker',
    [
      'run',
      '-d',
      ...['--name', container, '--label', `actor.task=${task.id}`, `--runtime=${runtime}`],
      ...confinement(),
      // No certificates to make: the daemon is reached inside the container alone.
      ...['-e', 'DOCKER_TLS_CERTDIR='],
      ...['-v', `${scratch}:${scratch}:ro`, '-v', `${kept.docker}:/var/lib/docker`, '-v', `${kept.kept}:${KEPT}`],
      DOCKER,
    ],
    { env: env() },
  )
  for (let waited = 0; (await run('docker', ['exec', container, 'docker', 'info'], { env: env() })).code !== 0; waited++) {
    if (stopped.has(task.id)) throw new Error('Stopped.')
    if (waited >= 90) throw new Problem({ ja: '検査用のコンテナで Docker が起動しませんでした。', en: "Docker did not start in the checks' container." })
    await new Promise(done => setTimeout(done, 1000))
  }
  await must('docker', ['exec', container, 'sh', '-c', INSTALL], { env: env() })
}

/**
 * One run of act in a copy of the repository, as a pull request to `to`: every workflow the recipe names, one
 * after another, or all a pull request starts.
 */
async function act(turn: Turn, copy: Copy, to: { ref: string; sha: string }): Promise<Job[]> {
  const { task, stage, repo, ci, scratch, container, until } = turn
  const folder = join(copy.dir, '.github', 'workflows')
  const files = (
    ci.workflows.length
      ? ci.workflows.map(workflow => join(copy.dir, workflow))
      : existsSync(folder)
        ? readdirSync(folder).map(entry => join(folder, entry))
        : []
  ).filter(existsSync)
  // A copy with no workflow in it, as a commit from before the repository had any: nothing is run, and nothing found.
  if (!files.length) return []
  const event = join(scratch, `${copy.sha}.json`)
  writeFileSync(
    event,
    JSON.stringify({
      action: 'synchronize',
      number: 1,
      pull_request: {
        number: 1,
        draft: false,
        title: task.title,
        labels: [],
        head: { ref: copy.ref, sha: copy.sha, repo: { full_name: repo.github, fork: false } },
        base: { ...to, repo: { full_name: repo.github } },
      },
      repository: { full_name: repo.github, name: repo.github.split('/')[1], default_branch: to.ref, owner: { login: repo.github.split('/')[0] } },
    }),
  )
  // Every runner a workflow names gets an image, or act passes its jobs over: the recipe's, or the usual one.
  const labels = new Set([...Object.keys(ci.runners), ...files.flatMap(workflow => labelsOf(readFileSync(workflow, 'utf8'), ci.vars))])
  const read = reader()
  const unstarted: Job[] = []
  for (const workflow of ci.workflows.length ? ci.workflows : [undefined]) {
    if (turn.late || Date.now() >= until) {
      turn.late = true
      break
    }
    const [had, began] = [read.jobs().length, Date.now()]
    const timer = setTimeout(() => {
      turn.late = true
      children.get(task.id)?.kill('SIGTERM')
    }, until - began)
    const ran = await run(
      'docker',
      [
        'exec',
        ...['-w', copy.dir, '-e', `XDG_CACHE_HOME=${KEPT}/xdg`],
        container,
        ...[PROGRAM, 'pull_request', '--json', '-e', event, '--var-file', join(scratch, 'vars')],
        ...(workflow ? ['-W', workflow] : []),
        ...[...labels].flatMap(label => ['-P', `${label}=${ci.runners[label] ?? IMAGE}`]),
        ...['--artifact-server-path', '/tmp/actor-artifacts'],
        // A fetch of the repository itself is answered from the copy, with nothing to sign in with.
        ...['--container-options', `-v ${mirror(turn)}:${mirror(turn)}:ro`],
        ...['--env', 'GIT_CONFIG_COUNT=2', '--env', 'GIT_CONFIG_KEY_0=safe.directory', '--env', 'GIT_CONFIG_VALUE_0=*'],
        ...['--env', `GIT_CONFIG_KEY_1=url.${mirror(turn)}.insteadOf`, '--env', `GIT_CONFIG_VALUE_1=https://github.com/${repo.github}`],
      ],
      {
        env: env(),
        onSpawn: track(task.id),
        onLine: line => {
          read.take(line)
          // What is at work now, and each job as it ends.
          const said = told(line)
          if (said.msg?.startsWith('⭐')) progress(`${said.job}: ${said.msg.slice(1).trim()}`)
          if (said.job && said.jobResult)
            note(task.id, stage.id, {
              ja: `${said.job.replace('/', ' / ')}: ${said.jobResult === 'success' ? '通りました' : '失敗しました'}`,
              en: `${said.job.replace('/', ' / ')}: ${said.jobResult === 'success' ? 'passed' : 'failed'}`,
            })
        },
      },
    ).finally(() => clearTimeout(timer))
    progress('')
    if (stopped.has(task.id)) throw new Error('Stopped.')
    // act ends with an error whenever a job fails. With no job to show for it, it did not get as far as running
    // one: a workflow it cannot read, an image it cannot get. That is a failure like a job's, with act's last
    // words for its output, and it is held against the commit before the work as a job is.
    if (ran.code !== 0 && !turn.late && read.jobs().length === had) {
      const output = `${ran.stdout}\n${ran.stderr}`
        .split('\n')
        .filter(line => line.trim() && !line.startsWith('{'))
        .slice(-12)
      unstarted.push({
        name: workflow ?? 'CI',
        result: 'failed',
        seconds: Math.round((Date.now() - began) / 1000),
        steps: [{ name: '', result: 'failure', output }],
      })
    }
  }
  return [...read.jobs(), ...unstarted]
}
