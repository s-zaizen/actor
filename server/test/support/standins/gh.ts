import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { notUnderstood, ownGithub, ownState, valuesOf } from './state.ts'

/**
 * Stands in for `gh`. GitHub here is the folder of bare repositories under the test's sandbox that git is pointed
 * at as well (`remotes/owner/repo.git`): what gh is asked about a repository is read from there, and a pull
 * request is an entry in a file.
 */
const state = ownState()
const github = ownGithub()
const args = process.argv.slice(2)
state.called('gh', args, { token: process.env.GH_TOKEN ?? null })

const fail = (text: string): never => {
  console.error(text)
  process.exit(1)
}

const remote = (repo: string) => join(github.dir, 'remotes', `${repo}.git`)

/** git in a repository as GitHub has it. */
function git(repo: string, ...words: string[]): { ok: boolean; text: string } {
  if (!existsSync(remote(repo))) return fail('gh: Not Found (HTTP 404)')
  const ran = spawnSync('git', ['--git-dir', remote(repo), ...words], { encoding: 'utf8', maxBuffer: 64 * 2 ** 20 })
  return { ok: ran.status === 0, text: ran.stdout }
}

if (args[0] === '--version') {
  console.log('gh version 2.60.0 (stand-in)')
} else if (args[0] === 'pr' && args[1] === 'create') {
  const [repo] = valuesOf(args, '--repo')
  const [head] = valuesOf(args, '--head')
  const fault = state.fault('gh pr create')
  if (fault) fail(fault.message ?? 'pull request create failed: GraphQL: was submitted too quickly (createPullRequest)')
  // GitHub opens a pull request only for a branch it has: the push has to have come first.
  if (!git(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${head}`).ok)
    fail(`pull request create failed: GraphQL: Head ref must be a branch (createPullRequest)`)
  const url = github.pulls(pulls => {
    const number = pulls.length + 1
    const pull = {
      number,
      url: `https://github.com/${repo}/pull/${number}`,
      repo,
      base: valuesOf(args, '--base')[0] ?? null,
      head,
      title: valuesOf(args, '--title')[0],
      body: valuesOf(args, '--body')[0],
      draft: args.includes('--draft'),
      state: 'OPEN' as const,
    }
    pulls.push(pull)
    return pull.url
  })
  console.log(url)
} else if (args[0] === 'pr' && args[1] === 'view') {
  const pull = github.pulls(pulls => pulls.find(candidate => candidate.url === args[2]))
  if (!pull) fail('GraphQL: Could not resolve to a PullRequest')
  console.log(pull!.state)
} else if (args[0] === 'api') {
  const raw = valuesOf(args, '-H').some(header => header.includes('vnd.github.raw'))
  const [jq] = valuesOf(args, '--jq')
  const path = args.slice(1).find((arg, index, rest) => !arg.startsWith('-') && !['-H', '--jq'].includes(rest[index - 1])) ?? ''
  const print = (value: unknown) => console.log(jq ? String(value) : JSON.stringify(value))
  const repository = path.match(/^repos\/([\w.-]+\/[\w.-]+)(?:\/(.*))?$/)
  if (path === 'user') print(jq === '.login' ? 'standin' : { login: 'standin' })
  else if (repository) {
    const [, repo, more = ''] = repository
    const [what, query = ''] = more.split('?')
    if (what === '') {
      const branch = git(repo, 'symbolic-ref', '--short', 'HEAD').text.trim()
      const push = !github.read<string[]>('read-only', []).includes(repo)
      print(jq === '.default_branch' ? branch : jq === '.permissions.push' ? push : { default_branch: branch, permissions: { push } })
    } else if (what.startsWith('contents/') && raw) {
      const ref = new URLSearchParams(query).get('ref') ?? 'HEAD'
      const file = git(repo, 'show', `${ref}:${what.slice('contents/'.length)}`)
      if (!file.ok) fail('gh: Not Found (HTTP 404)')
      process.stdout.write(file.text)
    } else if (what.startsWith('commits/')) {
      const commit = git(repo, 'rev-parse', '--verify', '--quiet', `${decodeURIComponent(what.slice('commits/'.length))}^{commit}`)
      if (!commit.ok) fail('gh: No commit found for the ref (HTTP 422)')
      print({ sha: commit.text.trim() })
    } else if (what.startsWith('git/trees/')) {
      const sha = what.slice('git/trees/'.length)
      const listed = git(repo, 'ls-tree', '-r', '-l', sha)
      if (!listed.ok) fail('gh: Not Found (HTTP 404)')
      const tree = listed.text
        .split('\n')
        .filter(Boolean)
        .map(line => {
          const [, type, entry, size, file] = line.match(/^\d+ (\w+) ([0-9a-f]+) +(\S+)\t(.+)$/)!
          return { path: file, type, sha: entry, size: Number(size) || 0 }
        })
      print({ sha, tree })
    } else if (what.startsWith('git/blobs/')) {
      const ran = spawnSync('git', ['--git-dir', remote(repo), 'cat-file', 'blob', what.slice('git/blobs/'.length)], { maxBuffer: 64 * 2 ** 20 })
      if (ran.status !== 0) fail('gh: Not Found (HTTP 404)')
      print({ content: ran.stdout.toString('base64'), encoding: 'base64' })
    } else notUnderstood(state, 'gh', args)
  } else notUnderstood(state, 'gh', args)
} else notUnderstood(state, 'gh', args)
