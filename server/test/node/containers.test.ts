import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Resources } from '../../src/core/protocol.ts'
import type { Task } from '../../src/core/task.ts'
import { confinement, megabytes, shares } from '../../src/node/containers.ts'
import { begin } from '../../src/node/job.ts'

const task: Task = {
  id: 't1',
  title: 'Fix the total',
  prompt: 'The total on the invoice is wrong.',
  repo: 'app',
  status: 'running',
  stage: 'plan',
  branch: 'actor/t1',
  base_sha: null,
  session_id: null,
  summary: null,
  pr_url: null,
  pr_state: null,
  pr_title: null,
  pr_body: null,
  pr_branch: null,
  error: null,
  cost_usd: 0,
  node: 'first',
  attachments: null,
  hold: null,
  model: null,
  effort: null,
  gates: null,
  repeats: null,
  start_sha: null,
  goal: null,
  role: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_at: '2026-01-01T00:00:00.000Z',
}

/** Takes up a run of the task that may use these resources, on a node with a pool or without one. */
const runWith = (resources: Resources, pool?: { pool: string; ceiling: number }) => begin(() => {}, task, { resources, env: {}, ...pool })

describe('confinement', () => {
  // What a run may use stays set for the rest of the process, as in a worker, which does one job; so this test comes first.
  it('holds a container to nothing before a run has said what the task may use', () => {
    assert.deepEqual(confinement(), [])
  })

  it('holds a new container to the memory the task may use, with its CPUs as a weight', () => {
    runWith({ cpus: 2, memory: 8 })
    assert.deepEqual(confinement(), ['--memory=8192m', '--cpu-shares=2048'])
  })

  it("puts it in the node's pool, held there only to the most one container may hold", () => {
    runWith({ cpus: 2, memory: 8 }, { pool: 'actor.slice', ceiling: 12 })
    assert.deepEqual(confinement(), ['--memory=12288m', '--cpu-shares=2048', '--cgroup-parent=actor.slice'])
  })
})

describe('megabytes', () => {
  it('is the memory the task may use, in whole megabytes', () => {
    runWith({ cpus: 1, memory: 1.5 })
    assert.equal(megabytes(), 1536)
    runWith({ cpus: 1, memory: 0.3 })
    assert.equal(megabytes(), 307)
  })

  it("is the pool's most for one container on a node with a pool, whatever the task asked for", () => {
    runWith({ cpus: 1, memory: 4 }, { pool: 'actor.slice', ceiling: 20 })
    assert.equal(megabytes(), 20_480)
  })
})

describe('shares', () => {
  it('weighs a task by its CPUs, 1024 to each', () => {
    assert.equal(shares({ cpus: 4, memory: 8 }), 4096)
    assert.equal(shares({ cpus: 0.5, memory: 8 }), 512)
  })

  it('never weighs a task at less than 2, the least a container can have', () => {
    assert.equal(shares({ cpus: 0, memory: 8 }), 2)
    assert.equal(shares({ cpus: 0.001, memory: 8 }), 2)
  })
})
