import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { gitIdentity, githubToken } from '../core/credentials.ts'
import { must, run } from '../core/exec.ts'
import type { Repository } from '../core/factory.ts'
import { Problem } from '../core/i18n.ts'
import { DATA } from '../core/paths.ts'
import type { Task } from '../core/task.ts'
import { note, set, workDir } from './job.ts'

/**
 * Git on the node: actor's own copy of each repository, a task's clone, and
 * what the task has changed in it.
 */

/** With a GitHub token set (a container has no credential helper), git sends it as a header. */
export function gitAuth(): string[] {
  const token = githubToken()
  if (!token) return []
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64')
  return ['-c', `http.https://github.com/.extraheader=AUTHORIZATION: basic ${basic}`]
}

/** Host-side git in a task's clone. The container's user may own the files. */
export function git(task: Task, args: string[]): Promise<string> {
  // No hook of the clone runs here: hooks are the repository's code (or the task's), and this is the node, outside
  // the task's environment and without its tools.
  return must('git', ['-c', 'safe.directory=*', '-c', 'core.hooksPath=/dev/null', ...gitAuthor(), ...args], { cwd: workDir(task) })
}

/** The committer of a task's commit, for a host that has no global git config (a container). */
function gitAuthor(): string[] {
  const identity = gitIdentity()
  return identity ? ['-c', `user.name=${identity.name}`, '-c', `user.email=${identity.email}`] : []
}

/** How long a lock without an owner's ID in it is taken for one that is just being written. */
const UNWRITTEN = 5000

/**
 * One worker at a time in `path`'s place: each task has a worker process of its own, and two tasks of a
 * repository that start together would otherwise clone or fetch into the same copy. The lock is a file
 * holding its owner's process ID; one whose owner is gone is taken over. `waiting` is called once, when the
 * place is taken and there is something to wait for; a wait ends with an error once `given` says it is given up.
 */
export async function alone<T>(path: string, work: () => Promise<T>, waiting?: () => void, given?: () => boolean): Promise<T> {
  const lock = `${path}.lock`
  const mine = String(process.pid)
  mkdirSync(dirname(lock), { recursive: true })
  let said = false
  for (;;) {
    try {
      writeFileSync(lock, mine, { flag: 'wx' })
      break
    } catch {
      let held = ''
      let young = false
      try {
        held = readFileSync(lock, 'utf8')
        // A lock is made and then written: read in between, it names nobody yet. It is its owner's all the same
        // while it is that new; only one that stays empty was left by a worker that died before it wrote.
        young = Date.now() - statSync(lock).mtimeMs < UNWRITTEN
      } catch {
        // Released between the two looks: try again at once.
        continue
      }
      const owner = Number(held)
      let there = owner > 0 || young
      try {
        if (owner > 0) process.kill(owner, 0)
      } catch (error) {
        // EPERM: it runs, as another user.
        there = (error as NodeJS.ErrnoException).code === 'EPERM'
      }
      if (!there) {
        // Taken away only as it was read: another worker that found the same owner gone may have it by now.
        try {
          if (readFileSync(lock, 'utf8') === held) rmSync(lock, { force: true })
        } catch {
          // Gone already.
        }
      } else {
        if (given?.()) throw new Error('Stopped.')
        if (!said) waiting?.()
        said = true
        await new Promise(resolve => setTimeout(resolve, 500))
      }
    }
  }
  try {
    return await work()
  } finally {
    // Its own lock only: one that another worker holds by now is not this one's to take away.
    try {
      if (readFileSync(lock, 'utf8') === mine) rmSync(lock, { force: true })
    } catch {
      // Gone already.
    }
  }
}

/**
 * Bring actor's own copy of a repository up to date and return its path. Each
 * task clones from this copy on disk, so only new commits cross the network.
 */
function mirror(repo: Repository): Promise<string> {
  const path = join(DATA, 'cache', `${repo.github}.git`)
  const url = `https://github.com/${repo.github}.git`
  return alone(path, async () => {
    if (existsSync(path)) {
      await must('git', [...gitAuth(), '-C', path, 'fetch', '-q', '--prune', url, '+refs/heads/*:refs/heads/*'])
      // The fetch brings the branches and not which of them is the default one. Renamed on GitHub, the copy's HEAD
      // would name a branch that is gone, and a task of a repository without `base` would clone nothing.
      if (!repo.base) {
        const head = await run('git', [...gitAuth(), 'ls-remote', '--symref', url, 'HEAD'])
        const named = /^ref: (refs\/heads\/\S+)\tHEAD$/m.exec(head.stdout)?.[1]
        if (head.code === 0 && named) await run('git', ['-C', path, 'symbolic-ref', 'HEAD', named])
      }
    } else {
      // Cloned beside its place and moved in, so an interrupted clone leaves no half copy behind.
      const partial = `${path}.partial`
      rmSync(partial, { recursive: true, force: true })
      await must('git', [...gitAuth(), 'clone', '-q', '--bare', url, partial])
      renameSync(partial, path)
    }
    return path
  })
}

/**
 * A working copy of a repository at `dir`, cloned from actor's own copy and
 * pointed at GitHub. Files kept in Git LFS are not in actor's copy; `large`
 * fetches them from GitHub, for a copy that is built or run and not just read.
 * With `at` the copy stands on that commit instead of the head of the base branch.
 */
export async function checkout(repo: Repository, dir: string, large: boolean, at?: string): Promise<void> {
  const source = await mirror(repo)
  try {
    // Without a base branch the copy's HEAD decides: the repository's default branch.
    // That branch alone, and only the commits it holds: actor's copy has every branch, the ones other tasks pushed among
    // them, and a task that finds an earlier attempt at its own request copies it instead of doing the work.
    await must('git', ['clone', '-q', '--single-branch', '--no-local', ...(repo.base ? ['--branch', repo.base] : []), source, dir], {
      env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' },
    })
    await must('git', ['-C', dir, 'remote', 'set-url', 'origin', `https://github.com/${repo.github}.git`])
    if (at) {
      const there = async () => (await run('git', ['-C', dir, 'cat-file', '-e', `${at}^{commit}`])).code === 0
      // The base branch may have left the commit behind: actor's copy has what every branch holds, and a commit that
      // is on no branch any more GitHub may still hand out by its name.
      if (!(await there())) await run('git', ['-C', dir, 'fetch', '-q', source, at])
      if (!(await there())) await run('git', [...gitAuth(), '-C', dir, 'fetch', '-q', 'origin', at])
      if (!(await there())) {
        throw new Problem({
          ja: `${repo.github} にコミット ${at.slice(0, 7)} がもうありません。元のタスクが始まったコミットから始められないので、やり直せません。`,
          en: `${repo.github} no longer has the commit ${at.slice(0, 7)}. The task cannot start from the commit the original started from, so it cannot be repeated.`,
        })
      }
      await must('git', ['-C', dir, 'checkout', '-q', '--detach', at], { env: { ...process.env, GIT_LFS_SKIP_SMUDGE: '1' } })
    }
    if (!large) return
    const tracked = await run('git', ['-C', dir, 'lfs', 'ls-files'])
    if (tracked.code === 0 && tracked.stdout.trim()) await must('git', [...gitAuth(), '-C', dir, 'lfs', 'pull'])
    // Without git-lfs here the large files stay pointers, and the environment, which has no credentials, cannot fetch them either.
    const uses = await run('git', ['-C', dir, 'grep', '-qI', 'filter=lfs', '--', '.gitattributes', '**/.gitattributes'])
    if (tracked.code !== 0 && uses.code === 0)
      throw new Problem({
        ja: `${repo.github} は Git LFS を使っていますが、このノードに git-lfs がありません。`,
        en: `${repo.github} uses Git LFS, but this node has no git-lfs.`,
      })
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
}

export async function clone(task: Task, repo: Repository): Promise<Task> {
  const dir = workDir(task)
  const branch = `actor/${task.id}`
  set(task.id, { branch })
  mkdirSync(dirname(dir), { recursive: true })
  // A repeat starts where the task it repeats started, whatever the base branch has had since.
  const from = task.start_sha ? task.start_sha.slice(0, 7) : repo.base
  note(task.id, 'prepare', { ja: `${repo.github}${from ? `（${from}）` : ''}を取得しています`, en: `Fetching ${repo.github}${from ? ` (${from})` : ''}` })
  await checkout(repo, dir, true, task.start_sha ?? undefined)
  const baseSha = (await git(task, ['rev-parse', 'HEAD'])).trim()
  await git(task, ['checkout', '-q', '-b', branch])
  return set(task.id, { base_sha: baseSha })
}

/**
 * The commit a task's changes are shown against: the one it started from. A goal's task may have had the base
 * branch merged into it since (other tasks of the goal landed first): then that is the commit, or what came
 * with the merge would be shown as the task's own.
 */
export async function against(task: Task): Promise<string> {
  if (!task.goal) return task.base_sha!
  const shared = await run('git', ['-c', 'safe.directory=*', 'merge-base', 'HEAD', 'refs/remotes/origin/HEAD'], { cwd: workDir(task) })
  return shared.code === 0 && shared.stdout.trim() ? shared.stdout.trim() : task.base_sha!
}

/**
 * Everything the task changed against the base, new files included. It stages
 * into a throwaway index, so it can run while the agent works without touching
 * the checkout's own index.
 */
export async function currentDiff(task: Task): Promise<string | null> {
  if (!task.base_sha || !existsSync(join(workDir(task), '.git'))) return null
  const index = join(DATA, 'work', task.id, `.index-${process.pid}-${Date.now()}`)
  const options = { cwd: workDir(task), env: { ...process.env, GIT_INDEX_FILE: index } }
  try {
    // Start from the checkout's own index: its stat cache spares hashing every file.
    copyFileSync(join(workDir(task), '.git', 'index'), index)
    await must('git', ['-c', 'safe.directory=*', 'add', '-A'], options)
    return await must('git', ['-c', 'safe.directory=*', 'diff', '--cached', await against(task)], options)
  } finally {
    rmSync(index, { force: true })
  }
}
