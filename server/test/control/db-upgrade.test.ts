import '../support/data.ts'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, describe, it } from 'node:test'
import { DATA } from '../../src/core/paths.ts'

/**
 * A database of the first installations, before any migration, is brought up to date when db.ts is loaded. Loading
 * db.ts opens `actor.db`, so the old database is made here first, and db.ts is loaded after it.
 */

/** The schema of the first installations: the `CREATE TABLE` block at the top of db.ts. */
const FIRST_SCHEMA = `
  PRAGMA journal_mode = WAL;
  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    prompt TEXT NOT NULL,
    repo TEXT NOT NULL,
    status TEXT NOT NULL,
    stage TEXT,
    branch TEXT,
    base_sha TEXT,
    session_id TEXT,
    summary TEXT,
    diff TEXT,
    pr_url TEXT,
    error TEXT,
    cost_usd REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL,
    at TEXT NOT NULL,
    stage TEXT,
    data TEXT NOT NULL
  );
  CREATE INDEX events_task ON events (task_id, seq);
`

/** How many migrations db.ts has. A new one, added at the end of its list, makes this one more. */
const MIGRATIONS = 14

/** The columns of a task that the migrations add. */
const ADDED_TO_TASKS = [
  'node',
  'attachments',
  'hold',
  'pr_title',
  'pr_body',
  'pr_state',
  'pr_branch',
  'model',
  'effort',
  'repeats',
  'start_sha',
  'gates',
  'goal',
]

/** A task of the first installations, published, without its diff. */
const OLD_TASK = {
  id: 't-old',
  title: 'Fix the login',
  prompt: 'The login fails on Safari.',
  repo: 'app',
  status: 'done',
  stage: null,
  branch: 'actor/t-old',
  base_sha: '4b825dc',
  session_id: 'session-1',
  summary: 'The cookie is set for the right domain now.',
  pr_url: 'https://github.com/owner/app/pull/1',
  error: null,
  cost_usd: 1.5,
  created_at: '2025-01-01T09:00:00.000Z',
  updated_at: '2025-01-01T09:30:00.000Z',
}

const OLD_DIFF = 'diff --git a/login.ts b/login.ts'

/** The end of the task's last Claude Code call. */
const OLD_EVENT = { at: '2025-01-01T09:20:00.000Z', stage: 'implement', data: { type: 'result', is_error: false, total_cost_usd: 1.5 } }

const FILE = join(DATA, 'actor.db')

mkdirSync(DATA, { recursive: true })
const old = new DatabaseSync(FILE)
old.exec(FIRST_SCHEMA)
old
  .prepare(
    `INSERT INTO tasks (${Object.keys(OLD_TASK).join(', ')}, diff) VALUES (${Object.keys(OLD_TASK)
      .map(() => '?')
      .join(', ')}, ?)`,
  )
  .run(...Object.values(OLD_TASK), OLD_DIFF)
old.prepare('INSERT INTO events (task_id, at, stage, data) VALUES (?, ?, ?, ?)').run(OLD_TASK.id, OLD_EVENT.at, OLD_EVENT.stage, JSON.stringify(OLD_EVENT.data))
old.close()

const db = await import('../../src/control/db.ts')

/** The upgraded database, to read its schema with. */
const schema = new DatabaseSync(FILE, { readOnly: true })
after(() => schema.close())

const columns = (table: string) => (schema.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(column => column.name)
const named = (type: 'table' | 'index') =>
  (schema.prepare('SELECT name FROM sqlite_master WHERE type = ?').all(type) as { name: string }[]).map(row => row.name)

describe('a database of the first installations, once db.ts is loaded', () => {
  it('still has its tasks and their records', () => {
    const task = db.getTask(OLD_TASK.id)!
    assert.deepEqual(Object.fromEntries(Object.keys(OLD_TASK).map(key => [key, task[key as keyof typeof task]])), OLD_TASK)
    assert.equal(db.getDiff(OLD_TASK.id), OLD_DIFF)
    assert.deepEqual(db.eventsAfter(OLD_TASK.id, 0), [{ seq: 1, task_id: OLD_TASK.id, ...OLD_EVENT }])
    // The list names every column it reads, so it reads only from a table that has them all.
    assert.equal(db.listTasks().find(listed => listed.id === OLD_TASK.id)?.title, OLD_TASK.title)
  })

  it('reads what its tasks never had as nothing', () => {
    const task = db.getTask(OLD_TASK.id)!
    for (const column of ADDED_TO_TASKS) assert.equal(task[column as keyof typeof task], null, column)
  })

  it('has the columns, tables and indexes of every migration, and counts the migrations in user_version', () => {
    for (const column of ADDED_TO_TASKS) assert.ok(columns('tasks').includes(column), column)
    for (const table of ['logs', 'samples', 'improvements', 'scores', 'goals']) assert.ok(named('table').includes(table), table)
    for (const column of ['load', 'disk_free']) assert.ok(columns('samples').includes(column), column)
    for (const index of ['events_result', 'logs_at', 'samples_at']) assert.ok(named('index').includes(index), index)
    assert.equal((schema.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, MIGRATIONS)
  })

  it('keeps what a new database keeps', () => {
    assert.equal(db.lastAgentSuccess(), OLD_EVENT.at)
    db.createTask({
      id: 't-again',
      title: OLD_TASK.title,
      prompt: OLD_TASK.prompt,
      repo: 'app',
      hold: null,
      model: 'sonnet',
      effort: 'high',
      repeats: OLD_TASK.id,
      start_sha: '4b825dc',
    })
    assert.deepEqual(
      db.repeatsOf(OLD_TASK.id).map(task => [task.id, task.model, task.start_sha]),
      [['t-again', 'sonnet', '4b825dc']],
    )
    db.addLog({ level: 'info', source: 'server', task_id: 't-again', kind: 'status', text: { ja: '待機中', en: 'queued' }, data: { to: 'queued' } })
    assert.deepEqual(
      db.listLogs({ task: 't-again' }).map(line => line.data),
      [{ to: 'queued' }],
    )
    db.addSample({ node: 'first', memory_total: 64, memory_used: 20, memory_tasks: 16, cpus_total: 16, cpus_tasks: 8, working: 1, load: 2, disk_free: 50 })
    assert.deepEqual(
      db.samplesSince(OLD_TASK.created_at).map(sample => [sample.node, sample.disk_free]),
      [['first', 50]],
    )
    db.addImprovement('i-new', { title: { ja: '計画を短く', en: 'Shorter plans' } })
    assert.equal(db.getImprovement('i-new')?.status, 'proposed')
    db.saveScore(OLD_TASK.id, 'evidence', 'pass', { ja: 'テスト済み', en: 'The tests ran.' })
    assert.deepEqual(
      db.scoresOf([OLD_TASK.id]).map(row => row.label),
      ['pass'],
    )
  })
})
