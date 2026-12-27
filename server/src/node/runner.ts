import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { containerEnv } from '../core/credentials.ts'
import { must } from '../core/exec.ts'
import { Problem } from '../core/i18n.ts'
import { DATA } from '../core/paths.ts'
import type { Downstream, Job, Upstream } from '../core/protocol.ts'
import { pause, teardown } from './containers.ts'
import { currentDiff } from './git.ts'
import { arrived, begin, children, current, pending, stopped } from './job.ts'
import { pipeline, publish } from './pipeline.ts'
import { preview, stopPreview } from './preview.ts'
import { cacheSizes, status } from './status.ts'

/**
 * The work of one job, on the node that holds the task's checkout and
 * containers: which part does it, by the kind of job.
 */

/** Do one job to its end. What it finds out on the way goes through `send`; what it returns is the job's answer. */
export async function work(job: Job, send: (message: Upstream) => void): Promise<unknown> {
  begin(send)
  mkdirSync(join(DATA, 'home', '.claude'), { recursive: true })
  switch (job.op) {
    case 'status':
      return status()
    case 'cache-sizes':
      return cacheSizes()
    case 'remove-cache': {
      if (!job.volume.startsWith('actor-cache-')) throw new Problem({ ja: 'actor のキャッシュではありません。', en: 'This is not a cache of actor.' })
      await must('docker', ['volume', 'rm', job.volume], { env: containerEnv() })
      return undefined
    }
    case 'remove-snapshot': {
      if (!job.image.startsWith('actor-env-')) throw new Problem({ ja: 'actor が保存した環境ではありません。', en: 'This is not an environment actor saved.' })
      await must('docker', ['rmi', job.image], { env: containerEnv() })
      return undefined
    }
    case 'diff':
      return currentDiff(job.task)
    case 'teardown':
      begin(send, job.task)
      return teardown(job.task)
    case 'pause':
      return pause(job.task)
    case 'publish':
      begin(send, job.task)
      return publish(job.task, job.factory)
    case 'run':
      begin(send, job.task, job)
      return pipeline(job)
    case 'preview':
      return preview(job, send)
  }
}

/** A word from the server while the job runs. */
export function control(message: Downstream): void {
  if (!current) return
  if (message.type === 'say') {
    pending.set(current.id, [...(pending.get(current.id) ?? []), message.text])
    if (message.attachments) arrived.set(current.id, message.attachments)
  }
  if (message.type === 'stop') {
    // A task can be between commands, waiting for a service; the flag stops it there.
    stopped.add(current.id)
    children.get(current.id)?.kill('SIGTERM')
    stopPreview()
  }
}
