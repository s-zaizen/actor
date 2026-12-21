import { Hono } from 'hono'
import { eventsAfter, getTask, listLogs, listTasks, logsSince, samplesSince } from '../db.ts'
import { analyticsOver } from '../flows.ts'
import { llmMetrics, median } from '../metrics.ts'
import { scores, startScoring, stopScoring } from '../scorers.ts'
import { claudeToken } from '../../core/credentials.ts'
import { stageRuns } from '../runs.ts'
import { sendRun, tracing } from '../traces.ts'
import type { Sample } from '../db.ts'

/** The journal and the figures drawn from it: what happened in the factory, and how it has been running. */
export const routes = new Hono()

/** The journal, newest first; `before` pages back, `level` and `task` narrow it. */
routes.get('/api/journal', c => {
  const before = Number(c.req.query('before'))
  return c.json({
    entries: listLogs({
      before: Number.isFinite(before) && before > 0 ? before : undefined,
      level: c.req.query('level') || undefined,
      task: c.req.query('task') || undefined,
    }),
  })
})

/** Send every run of a task's stages to the trace viewer again: for tasks from before traces were sent. */
routes.post('/api/traces/:id', async c => {
  const task = getTask(c.req.param('id'))
  if (!task) return c.json({ error: 'No such task.' }, 404)
  if (!tracing)
    return c.json(
      { error: { ja: 'トレースの送り先が設定されていません（ACTOR_OTLP_ENDPOINT）。', en: 'No place to send traces is set (ACTOR_OTLP_ENDPOINT).' } },
      400,
    )
  const runs = stageRuns(eventsAfter(task.id, 0))
  const sent = await Promise.all(runs.map(run => sendRun(task, run)))
  return c.json({ runs: runs.length, sent: sent.filter(Boolean).length })
})

const RANGES = {
  '24h': { span: 86_400_000, slot: 600_000 },
  '7d': { span: 7 * 86_400_000, slot: 3_600_000 },
  '14d': { span: 14 * 86_400_000, slot: 2 * 3_600_000 },
} as const

/** The span a request names, or the usual one where it names none there is (a name every object has is none either). */
const rangeOf = (named: string | undefined, usual: keyof typeof RANGES) =>
  RANGES[named !== undefined && Object.hasOwn(RANGES, named) ? (named as keyof typeof RANGES) : usual]

/** What Claude Code did over a span of time, in numbers: tokens, cost, turns and tool calls, by time, by stage, by tool and by task. */
routes.get('/api/llm', c => {
  const range = rangeOf(c.req.query('range'), '24h')
  // An hour a slot over a day, a day a slot over more.
  return c.json(llmMetrics(range.span, range.span <= 86_400_000 ? 3_600_000 : 86_400_000))
})

/** How the factory itself is doing over a span of time: what came of the requests, where the time went, what was done twice, what failed. */
routes.get('/api/factory-analytics', c => {
  const range = rangeOf(c.req.query('range'), '7d')
  return c.json(analyticsOver(range.span))
})

const highest = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b))

/**
 * The figures of a span of time (a day, a week, two weeks): what each node held, in at most 170 points a node;
 * how the stages went; what happened to tasks, by day; and what the tasks cost, by the day they were asked for.
 */
routes.get('/api/telemetry', c => {
  const range = rangeOf(c.req.query('range'), '24h')
  const since = new Date(Date.now() - range.span).toISOString()
  const nodes: Record<string, Sample[]> = {}
  for (const sample of samplesSince(since)) (nodes[sample.node] ??= []).push(sample)
  // One point per slot: the highest of each figure in it, since a peak is what matters.
  const thinned = Object.fromEntries(
    Object.entries(nodes).map(([node, samples]) => {
      const slots = new Map<number, Sample>()
      for (const sample of samples) {
        const slot = Math.floor(Date.parse(sample.at) / range.slot)
        const held = slots.get(slot)
        slots.set(
          slot,
          held
            ? {
                ...sample,
                memory_used: Math.max(held.memory_used, sample.memory_used),
                memory_tasks: Math.max(held.memory_tasks, sample.memory_tasks),
                cpus_tasks: Math.max(held.cpus_tasks, sample.cpus_tasks),
                working: Math.max(held.working, sample.working),
                load: highest(held.load, sample.load),
                disk_free: sample.disk_free,
              }
            : sample,
        )
      }
      return [node, [...slots.values()]]
    }),
  )
  const stages = new Map<string, { id: string; title: unknown; repo: string; seconds: number[]; cost: number }>()
  for (const entry of logsSince('stage', since)) {
    const data = entry.data as { stage: string; title: unknown; seconds: number | null; cost: number | null; repo?: string }
    if (data.seconds === null) continue
    const key = `${data.repo ?? ''}/${data.stage}`
    const held = stages.get(key) ?? { id: data.stage, title: data.title, repo: data.repo ?? '', seconds: [], cost: 0 }
    held.seconds.push(data.seconds)
    held.cost += data.cost ?? 0
    stages.set(key, held)
  }
  // By the server's day; the page shows them as dates.
  const days = new Map<string, { day: string; started: number; review: number; published: number; failed: number; cost: number }>()
  const dayOf = (iso: string) => {
    const day = iso.slice(0, 10)
    if (!days.has(day)) days.set(day, { day, started: 0, review: 0, published: 0, failed: 0, cost: 0 })
    return days.get(day)!
  }
  for (let at = Date.now() - range.span; at <= Date.now(); at += 86_400_000) dayOf(new Date(at).toISOString())
  dayOf(new Date().toISOString())
  const statuses = logsSince('status', since)
  for (const entry of statuses) {
    const to = (entry.data as { to: string }).to
    const day = dayOf(entry.at)
    if (to === 'preparing' && (entry.data as { from: string | null }).from === 'queued') day.started++
    if (to === 'review') day.review++
    if (to === 'done') day.published++
    if (to === 'failed') day.failed++
  }
  for (const task of listTasks()) if (task.created_at >= since) dayOf(task.created_at).cost += task.cost_usd
  const sum = (key: 'started' | 'review' | 'published' | 'failed' | 'cost') => [...days.values()].reduce((all, day) => all + day[key], 0)
  return c.json({
    nodes: thinned,
    stages: [...stages.values()].map(stage => ({
      id: stage.id,
      title: stage.title,
      repo: stage.repo,
      runs: stage.seconds.length,
      median: median(stage.seconds),
      shortest: Math.min(...stage.seconds),
      longest: Math.max(...stage.seconds),
      cost: stage.cost,
    })),
    days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    totals: { started: sum('started'), review: sum('review'), published: sum('published'), failed: sum('failed'), cost: sum('cost') },
  })
})

/** The scorers with what they found, and how the last scoring went. */
routes.get('/api/scores', c => c.json({ ...scores(), signedIn: Boolean(claudeToken()) }))

/** Have Claude Code score the tasks that wait for it. Answers at once; the scores appear when it is done. */
routes.post('/api/scores/run', c => {
  const problem = startScoring()
  return problem ? c.json({ error: problem }, 409) : c.json({ ok: true })
})

routes.post('/api/scores/stop', c => {
  stopScoring()
  return c.json({ ok: true })
})
