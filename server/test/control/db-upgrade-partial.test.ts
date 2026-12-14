import '../support/data.ts'
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, describe, it } from 'node:test'
import { DATA } from '../../src/core/paths.ts'

/**
 * A database from before the migrations were counted: it has some of the columns of the first migration already,
 * and `user_version` 0. Loading db.ts opens `actor.db`, so the old database is made here first, and db.ts is
 * loaded after it.
 */

/** The schema of the first installations (the `CREATE TABLE` block at the top of db.ts), with two columns added since. */
const SCHEMA = `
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
  ALTER TABLE tasks ADD COLUMN node TEXT;
  ALTER TABLE tasks ADD COLUMN hold TEXT;
`

/** How many migrations db.ts has. A new one, added at the end of its list, makes this one more. */
const MIGRATIONS = 11

const FILE = join(DATA, 'actor.db')

mkdirSync(DATA, { recursive: true })
const old = new DatabaseSync(FILE)
old.exec(SCHEMA)
// Held after its plan on the second node when the server stopped.
old
  .prepare(`INSERT INTO tasks (id, title, prompt, repo, status, stage, node, hold, cost_usd, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  .run(
    't-held',
    'Fix the login',
    'The login fails on Safari.',
    'app',
    'review',
    'plan',
    'second',
    'plan',
    0.8,
    '2025-01-01T09:00:00.000Z',
    '2025-01-01T09:10:00.000Z',
  )
old.close()

const db = await import('../../src/control/db.ts')

/** The upgraded database, to read its schema with. */
const schema = new DatabaseSync(FILE, { readOnly: true })
after(() => schema.close())

const columns = (table: string) => (schema.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(column => column.name)

describe('a database from before the migrations were counted, once db.ts is loaded', () => {
  it('keeps the columns of the first migration that it had, with what they hold, and gets the others', () => {
    const task = db.getTask('t-held')!
    assert.deepEqual([task.status, task.stage, task.node, task.hold], ['review', 'plan', 'second', 'plan'])
    assert.deepEqual([task.attachments, task.pr_title, task.pr_body], [null, null, null])
    const names = columns('tasks')
    assert.equal(new Set(names).size, names.length)
    for (const column of ['node', 'attachments', 'hold', 'pr_title', 'pr_body']) assert.ok(names.includes(column), column)
  })

  it('goes on with the migrations after the first, and counts them all in user_version', () => {
    for (const column of ['pr_state', 'pr_branch', 'model', 'effort', 'repeats', 'start_sha']) assert.ok(columns('tasks').includes(column), column)
    assert.equal(db.listTasks().find(listed => listed.id === 't-held')?.node, 'second')
    db.addLog({ level: 'info', source: 'second', task_id: 't-held', kind: 'status', text: 'Held after the plan', data: undefined })
    assert.equal(db.listLogs({ task: 't-held' }).length, 1)
    assert.equal((schema.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, MIGRATIONS)
  })
})
