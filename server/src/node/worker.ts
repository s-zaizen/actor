import { createInterface } from 'node:readline'
import { useCredentials } from '../core/credentials.ts'
import { logTo } from '../core/logger.ts'
import { said } from '../core/i18n.ts'
import { PROTOCOL } from '../core/protocol.ts'
import type { Downstream, Job, Upstream } from '../core/protocol.ts'
import { control, work } from './runner.ts'

/**
 * One job on this node, for a server that may be on another machine. The job
 * is the first line of the input; later lines are words to the running job.
 * Every line of the output is a message to the server. When the input closes,
 * the server is gone and the job stops.
 */
// The agent reads the log from standard error and passes it on.
logTo(process.stderr)

const send = (message: Upstream) => process.stdout.write(`${JSON.stringify(message)}\n`)

/** Say the last word, and leave once it is written. */
const end = (message: Upstream) => process.stdout.write(`${JSON.stringify(message)}\n`, () => process.exit(0))

send({ type: 'hello', protocol: PROTOCOL })

let started = false

const input = createInterface({ input: process.stdin })

input.on('line', line => {
  if (started) return control(JSON.parse(line) as Downstream)
  started = true
  const job = JSON.parse(line) as Job
  if (job.protocol !== PROTOCOL)
    return end({
      type: 'failed',
      message: {
        ja: 'このノードの actor は、サーバーと版が合っていません。ノードの actor を更新してください。',
        en: "This node's actor is not the server's version. Update actor on the node.",
      },
    })
  if ('credentials' in job) useCredentials(job.credentials)
  work(job, send).then(
    value => end({ type: 'done', value }),
    error => end({ type: 'failed', message: said(error) }),
  )
})

input.on('close', () => {
  if (!started) process.exit(1)
  control({ type: 'stop' })
})
