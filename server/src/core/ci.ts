/**
 * What a run of a repository's CI under act (https://github.com/nektos/act, MIT) came to: reading what act prints
 * with `--json`, a line an event, into the jobs it ran, and telling the failures the change brought from the ones
 * that are there without it. Nothing here runs anything; `node/ci.ts` does.
 */

/** A step of a job as act said it went. `output` is the end of what it printed. */
export interface Step {
  name: string
  result?: 'success' | 'failure' | 'skipped'
  output: string[]
}

/** A job of a workflow, by the name a pull request's checks show it under: the workflow's name, then the job's. */
export interface Job {
  name: string
  /** `unsupported`: its runner is one act has no image for (macOS, Windows). `unfinished`: the run ended before the job did. */
  result: 'passed' | 'failed' | 'unsupported' | 'unfinished'
  seconds: number
  steps: Step[]
}

/** How many lines of a step's output are kept: the end, where a command says what went wrong. */
const TAIL = 60

const plain = (text: string) => text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')

/** Takes act's lines as they come, and gives the jobs they tell of. A line that is no event of a job is passed over. */
export function reader(): { take: (line: string) => void; jobs: () => Job[] } {
  const jobs = new Map<string, Job & { began: number; ended: number }>()
  const take = (line: string) => {
    let event: Record<string, unknown>
    try {
      event = JSON.parse(line) as Record<string, unknown>
    } catch {
      return
    }
    if (typeof event?.job !== 'string' || !event.job) return
    const at = Date.parse(String(event.time ?? '')) || Date.now()
    // act names a job "Workflow/Job"; a pull request's checks show the two apart.
    const cut = event.job.indexOf('/')
    const name = cut === -1 ? event.job : `${event.job.slice(0, cut)} / ${event.job.slice(cut + 1)}`
    const job = jobs.get(event.job) ?? { name, result: 'unfinished' as const, seconds: 0, steps: [], began: at, ended: at }
    jobs.set(event.job, job)
    job.ended = Math.max(job.ended, at)
    const said = typeof event.msg === 'string' ? event.msg : ''
    if (said.includes('Skipping unsupported platform')) job.result = 'unsupported'
    if (event.jobResult === 'success') job.result = 'passed'
    if (event.jobResult === 'failure') job.result = 'failed'
    if (typeof event.step !== 'string' || !event.step) return
    // A step's set-up and its clean-up are steps of their own, named by which they are.
    const stage = typeof event.stage === 'string' && event.stage !== 'Main' ? `${event.stage} ` : ''
    const title = `${stage}${event.step}`
    const step = job.steps.find(entry => entry.name === title) ?? job.steps[job.steps.push({ name: title, output: [] }) - 1]
    if (event.raw_output === true) {
      for (const text of plain(said).split('\n')) if (text.trim()) step.output.push(text)
      step.output.splice(0, Math.max(0, step.output.length - TAIL))
    }
    if (event.stepResult === 'success' || event.stepResult === 'failure' || event.stepResult === 'skipped') step.result = event.stepResult
  }
  return {
    take,
    jobs: () => [...jobs.values()].map(({ began, ended, ...job }) => ({ ...job, seconds: Math.round((ended - began) / 1000) })),
  }
}

/** A job as the stage reports it, once held against the same job on the commit the task started from. */
export interface Judged {
  name: string
  /** `failed`: it fails because of the change. `known`: it fails, and the change cannot be told to be why. */
  result: 'passed' | 'failed' | 'known'
  seconds: number
  /** Of one that failed: the step it failed at, and the end of what that step printed. */
  step?: string
  output?: string
  /**
   * How the job stood on the commit the task started from, where it was held against it. Of a failure that is the
   * change's: the job passed there, or was not there at all (the change brought it). Of one that is not: the same
   * step fails there, or the job fails earlier, so that nobody saw this step without the change.
   */
  there?: 'passed' | 'absent' | 'same' | 'earlier'
}

/** The steps a job failed at; where act named none (the run ended under it), the last one it was in. */
const failedSteps = (job: Job): Step[] => {
  const failed = job.steps.filter(step => step.result === 'failure')
  return failed.length ? failed : job.steps.slice(-1)
}

/**
 * Hold the jobs of a run on the task's work against the same jobs on the commit it started from. A job fails
 * because of the change when a step of it fails that passed there. `base` is left out where nothing failed, or
 * where the work is that commit. Jobs act could not run are returned apart: nothing is known of them here.
 */
export function judge(head: Job[], base?: Job[]): { rows: Judged[]; unsupported: string[] } {
  const rows: Judged[] = []
  for (const job of head) {
    if (job.result === 'unsupported') continue
    if (job.result === 'passed') {
      rows.push({ name: job.name, result: 'passed', seconds: job.seconds })
      continue
    }
    const failed = failedSteps(job)
    const told = (step: Step | undefined) => ({ ...(step ? { step: step.name } : {}), ...(step?.output.length ? { output: step.output.join('\n') } : {}) })
    const there = base?.find(other => other.name === job.name)
    // Nothing to hold it against, or it passes there: the failure came with the change.
    if (!there || there.result === 'passed') {
      rows.push({
        name: job.name,
        result: 'failed',
        seconds: job.seconds,
        ...told(failed[0]),
        ...(base ? { there: there ? ('passed' as const) : ('absent' as const) } : {}),
      })
      continue
    }
    const before = (step: Step) => there.steps.find(other => other.name === step.name)?.result
    const fresh = failed.find(step => before(step) === 'success')
    if (fresh) rows.push({ name: job.name, result: 'failed', seconds: job.seconds, ...told(fresh), there: 'passed' })
    else
      rows.push({
        name: job.name,
        result: 'known',
        seconds: job.seconds,
        ...told(failed[0]),
        there: failed.some(step => before(step) === 'failure') ? 'same' : 'earlier',
      })
  }
  return { rows, unsupported: head.filter(job => job.result === 'unsupported').map(job => job.name) }
}

/** A runner no image stands in for: its jobs are not run on a node. */
const ELSEWHERE = /^(macos|windows)/i

/**
 * The `runs-on` labels a workflow names, so that each can be given an image: a job whose label has none is passed
 * over by act. A label written outright, each of a list, and every text a `${{ }}` expression could come to: its
 * quoted words, and the values of the variables it reads. Labels of runners no image stands in for are left out.
 */
export function labelsOf(workflow: string, vars: Record<string, string> = {}): string[] {
  const found = new Set<string>()
  for (const [, written] of workflow.matchAll(/^\s*runs-on:\s*(.+?)\s*$/gm)) {
    const value = written.replace(/\s+#.*$/, '')
    if (value.includes('${{')) {
      for (const [, word] of value.matchAll(/'([^']+)'/g)) found.add(word)
      for (const [, name] of value.matchAll(/\bvars\.(\w+)/g)) if (vars[name]) found.add(vars[name])
    } else {
      for (const word of value.replace(/^\[|\]$/g, '').split(',')) found.add(word.trim().replace(/^["']|["']$/g, ''))
    }
  }
  return [...found].filter(label => /^[\w.-]+$/.test(label) && !ELSEWHERE.test(label))
}
