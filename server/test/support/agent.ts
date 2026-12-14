// The test's data folder comes first, here as in a test: this file loads the server's end of the nodes, which
// settles where it keeps them as it is loaded.
import './data.ts'
import { joinNode, nodeOfKey, poll, push } from '../../src/control/nodes.ts'
import type { NodeDef } from '../../src/control/nodes.ts'
import { PROTOCOL } from '../../src/core/protocol.ts'
import type { Command, Job, NodeStatus, Upstream } from '../../src/core/protocol.ts'

/**
 * A stand-in for a node's agent, for tests in the server's own process. It joins under a name and keeps asking
 * for work as `node/agent.ts` does, calling the server's end of the nodes (`control/nodes.ts`) where the real one
 * goes over HTTP. It starts no worker: each job is answered at once with what the test gave it.
 *
 * A question with nothing to answer waits on a 25-second timer, which `poll` leaves running when the question is
 * answered sooner. A test that starts a stand-in therefore fakes `setTimeout` (`mock.timers`); real timers would
 * hold its process open after the last test.
 */

const GIB = 2 ** 30

/** What a node says it is and has: 8 CPUs and 32 GiB, all of it free, a disk that is nearly empty, GitHub in reach, unless the test says otherwise. */
export const status = (has: Partial<NodeStatus> = {}): NodeStatus => ({
  cpus: 8,
  memory: 32 * GIB,
  available: 32 * GIB,
  load: 0.5,
  online: true,
  disk: { free: 900 * GIB, total: 1000 * GIB },
  tools: { docker: 'Docker version 28.0.1', devcontainer: '0.80.0', git: 'git version 2.49.0', gh: 'gh version 2.70.0' },
  caches: [],
  snapshots: [],
  pool: null,
  ...has,
})

/**
 * What the stand-in answers each job with, by the job's op: the messages its worker would send, the last of them
 * `done` or `failed`. For `status` the node's status itself will do. Any other op left out is done at once; a
 * status left out fails, so that no test goes on with a node that says nothing of itself.
 */
export type Answers = { status?: NodeStatus | Upstream[] } & { [Op in Exclude<Job['op'], 'status'>]?: Upstream[] }

export interface Agent {
  node: NodeDef
  /** The test may change them while the stand-in runs: the next job gets the new answer. */
  answers: Answers
  /** Every command the server gave it, in order. */
  commands: Command[]
  /** Stop asking. As with a real agent that stopped, the server counts the node as there until a minute after its last question. */
  stop(): Promise<void>
}

const NO_STATUS: Upstream[] = [{ type: 'failed', message: 'The stand-in was not told what the node has.' }]

const asking = new Set<Agent>()

/** Join a node under `name` and start its stand-in. The node counts as there once this returns: its first question has been asked. */
export function startAgent(name: string, answers: Answers = {}): Agent {
  const { key } = joinNode({ name })
  const node = nodeOfKey(key)!
  const commands: Command[] = []
  let stopped = false
  let end = () => {}
  const ended = new Promise<void>(resolve => (end = resolve))

  function answer(id: string, job: Job): void {
    const given = job.op === 'status' ? (answers.status ?? NO_STATUS) : (answers[job.op] ?? [{ type: 'done' }])
    // A worker says hello first, with the protocol it speaks; then what it has to say.
    const messages: Upstream[] = [{ type: 'hello', protocol: PROTOCOL }, ...(Array.isArray(given) ? given : [{ type: 'done' as const, value: given }])]
    push(
      node,
      messages.map((message, seq) => ({ id, seq, message })),
    )
  }

  const loop = (async () => {
    // Over HTTP the server refuses a node it no longer knows, and the agent gives up.
    while (!stopped && nodeOfKey(key)) {
      for (const command of await poll(node, [], ended)) {
        commands.push(command)
        if (command.type === 'start') answer(command.id, command.job)
      }
    }
  })()

  const agent: Agent = {
    node,
    answers,
    commands,
    async stop() {
      stopped = true
      end()
      asking.delete(agent)
      await loop
    },
  }
  asking.add(agent)
  return agent
}

/** Stop every stand-in that is still asking; for `afterEach`, so that a test that failed halfway leaves none behind. */
export const stopAgents = () => Promise.all([...asking].map(agent => agent.stop()))

/** Let the stand-ins answer what they were just given: it all goes by promises, which run before the next turn of the event loop. */
export const settled = () => new Promise<void>(resolve => setImmediate(resolve))
