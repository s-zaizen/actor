import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DATA } from '../core/paths.ts'
import type { Goal, Task, TaskEvent, TaskPatch } from '../core/task.ts'

mkdirSync(DATA, { recursive: true })

const db = new DatabaseSync(join(DATA, 'actor.db'))

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS tasks (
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
  CREATE TABLE IF NOT EXISTS events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id TEXT NOT NULL,
    at TEXT NOT NULL,
    stage TEXT,
    data TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS events_task ON events (task_id, seq);
`)

const columns = (table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map(column => column.name)

/**
 * The changes to the schema since the first installations, in order. The database counts the ones it
 * has had in `user_version`; a new change goes at the end and is never edited afterwards.
 */
const MIGRATIONS: (() => void)[] = [
  // Databases from before the count have some of these columns already.
  () => {
    const have = columns('tasks')
    for (const column of ['node', 'attachments', 'hold', 'pr_title', 'pr_body']) {
      if (!have.includes(column)) db.exec(`ALTER TABLE tasks ADD COLUMN ${column} TEXT`)
    }
  },
  // `lastAgentSuccess` asks for the last result; without this it reads every event there is.
  () => db.exec(`CREATE INDEX events_result ON events (seq) WHERE json_extract(data, '$.type') = 'result'`),
  // What became of a task's pull request.
  () => db.exec('ALTER TABLE tasks ADD COLUMN pr_state TEXT'),
  // The journal: what happened in the factory, across tasks and outside any.
  () =>
    db.exec(`
      CREATE TABLE logs (seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, level TEXT NOT NULL, source TEXT NOT NULL, task_id TEXT, kind TEXT NOT NULL, text TEXT NOT NULL, data TEXT);
      CREATE INDEX logs_at ON logs (at);
    `),
  // What each node held, a minute apart.
  () =>
    db.exec(`
      CREATE TABLE samples (at TEXT NOT NULL, node TEXT NOT NULL, memory_total REAL NOT NULL, memory_used REAL NOT NULL, memory_tasks REAL NOT NULL, cpus_total REAL NOT NULL, cpus_tasks REAL NOT NULL, working INTEGER NOT NULL);
      CREATE INDEX samples_at ON samples (at);
    `),
  // The name the pull request's branch is to get.
  () => db.exec('ALTER TABLE tasks ADD COLUMN pr_branch TEXT'),
  // The load and the free disk of each node, with the rest of what it held.
  () => db.exec('ALTER TABLE samples ADD COLUMN load REAL; ALTER TABLE samples ADD COLUMN disk_free REAL'),
  // Changes to the definition that Claude Code proposed from the tasks' records, and what the operator answered.
  () =>
    db.exec('CREATE TABLE improvements (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, status TEXT NOT NULL, decided_at TEXT, note TEXT, data TEXT NOT NULL)'),
  // What a scorer found in a task's result: one label per task and scorer, the latest.
  () =>
    db.exec(
      'CREATE TABLE scores (task_id TEXT NOT NULL, scorer TEXT NOT NULL, label TEXT NOT NULL, reason TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (task_id, scorer))',
    ),
  // The model and the effort chosen for one task.
  () => db.exec('ALTER TABLE tasks ADD COLUMN model TEXT; ALTER TABLE tasks ADD COLUMN effort TEXT'),
  // The task a task repeats, and the commit it has to start from.
  () => db.exec('ALTER TABLE tasks ADD COLUMN repeats TEXT; ALTER TABLE tasks ADD COLUMN start_sha TEXT'),
  // Whether one task's stages judge their gates, where the operator chose it for that task.
  () => db.exec('ALTER TABLE tasks ADD COLUMN gates TEXT'),
  // Goals, and the goal a task is a part of.
  () =>
    db.exec(
      'CREATE TABLE goals (id TEXT PRIMARY KEY, title TEXT NOT NULL, prompt TEXT NOT NULL, repo TEXT NOT NULL, created_at TEXT NOT NULL); ALTER TABLE tasks ADD COLUMN goal TEXT',
    ),
  // How a goal stands, what it is measured by and what was planned for it; and the task that is a goal's own run.
  () =>
    db.exec(
      `ALTER TABLE goals ADD COLUMN status TEXT NOT NULL DEFAULT 'waiting'; ALTER TABLE goals ADD COLUMN reason TEXT; ALTER TABLE goals ADD COLUMN model TEXT;
       ALTER TABLE goals ADD COLUMN effort TEXT; ALTER TABLE goals ADD COLUMN conditions TEXT NOT NULL DEFAULT '[]'; ALTER TABLE goals ADD COLUMN rounds TEXT NOT NULL DEFAULT '[]';
       ALTER TABLE goals ADD COLUMN plan TEXT NOT NULL DEFAULT '[]'; ALTER TABLE goals ADD COLUMN updated_at TEXT; ALTER TABLE tasks ADD COLUMN role TEXT`,
    ),
]

const applied = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
MIGRATIONS.slice(applied).forEach((migrate, index) => {
  db.exec('BEGIN')
  try {
    migrate()
    db.exec(`PRAGMA user_version = ${applied + index + 1}`)
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
})

/** A task's columns but its diff, which can be megabytes and is read on its own. */
const TASK = columns('tasks')
  .filter(column => column !== 'diff')
  .join(', ')

const now = () => new Date().toISOString()

export function createTask(
  input: Pick<Task, 'id' | 'title' | 'prompt' | 'repo' | 'hold' | 'model' | 'effort'> &
    Partial<Pick<Task, 'gates' | 'repeats' | 'start_sha' | 'goal' | 'role'>>,
): Task {
  db.prepare(
    `INSERT INTO tasks (id, title, prompt, repo, hold, model, effort, gates, repeats, start_sha, goal, role, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
  ).run(
    input.id,
    input.title,
    input.prompt,
    input.repo,
    input.hold,
    input.model,
    input.effort,
    input.gates ?? null,
    input.repeats ?? null,
    input.start_sha ?? null,
    input.goal ?? null,
    input.role ?? null,
    now(),
    now(),
  )
  return getTask(input.id)!
}

let lastId = 0

/**
 * A new task's ID: the time in base 36 behind a `t`, so that tasks sort by when they were made. Two made in the
 * same millisecond, as a goal's are, get two IDs.
 */
export function newId(): string {
  lastId = Math.max(Date.now(), lastId + 1)
  return `t${lastId.toString(36)}`
}

type GoalRow = Omit<Goal, 'conditions' | 'rounds' | 'plan'> & { conditions: string; rounds: string; plan: string }

const GOAL = 'id, title, prompt, repo, status, reason, model, effort, conditions, rounds, plan, created_at, COALESCE(updated_at, created_at) AS updated_at'

const goalOf = (row: GoalRow | undefined): Goal | undefined =>
  row && { ...row, conditions: JSON.parse(row.conditions), rounds: JSON.parse(row.rounds), plan: JSON.parse(row.plan) }

export function createGoal(input: Pick<Goal, 'id' | 'title' | 'prompt' | 'repo'> & Partial<Pick<Goal, 'model' | 'effort'>>): Goal {
  db.prepare(`INSERT INTO goals (id, title, prompt, repo, status, model, effort, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`).run(
    input.id,
    input.title,
    input.prompt,
    input.repo,
    input.model ?? null,
    input.effort ?? null,
    now(),
    now(),
  )
  return getGoal(input.id)!
}

export function getGoal(id: string): Goal | undefined {
  return goalOf(db.prepare(`SELECT ${GOAL} FROM goals WHERE id = ?`).get(id) as GoalRow | undefined)
}

/** The goals, newest first. */
export function listGoals(): Goal[] {
  return (db.prepare(`SELECT ${GOAL} FROM goals ORDER BY created_at DESC`).all() as unknown as GoalRow[]).map(row => goalOf(row)!)
}

/** Change how a goal stands, or what it knows of itself. */
export function updateGoal(id: string, patch: Partial<Pick<Goal, 'status' | 'reason' | 'conditions' | 'rounds' | 'plan'>>): Goal {
  const entries = Object.entries({ ...patch, updated_at: now() }).map(([key, value]) => [
    key,
    typeof value === 'object' && value !== null ? JSON.stringify(value) : value,
  ])
  db.prepare(`UPDATE goals SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE id = ?`).run(...entries.map(([, value]) => value as string | null), id)
  return getGoal(id)!
}

/** A goal's tasks, its own runs among them, oldest first. */
export function tasksOfGoal(id: string): Task[] {
  return db.prepare(`SELECT ${TASK} FROM tasks WHERE goal = ? ORDER BY created_at, rowid`).all(id) as unknown as Task[]
}

/** Forget a goal that got no task: the one it was made with could not be started. */
export function removeGoal(id: string): void {
  db.prepare('DELETE FROM goals WHERE id = ? AND NOT EXISTS (SELECT 1 FROM tasks WHERE goal = ?)').run(id, id)
}

export function getTask(id: string): Task | undefined {
  return db.prepare(`SELECT ${TASK} FROM tasks WHERE id = ?`).get(id) as Task | undefined
}

/** The task's changes as they were when it last reached the review. */
export function getDiff(id: string): string | null {
  return (db.prepare('SELECT diff FROM tasks WHERE id = ?').get(id) as { diff: string | null } | undefined)?.diff ?? null
}

/** Without the pull request's body. */
export function listTasks(): Omit<Task, 'pr_body'>[] {
  return db
    .prepare(
      `SELECT id, title, prompt, repo, status, stage, branch, base_sha, session_id, summary, pr_url, pr_state, pr_title, pr_branch, error, cost_usd, node, attachments, hold, model, effort, gates, repeats, start_sha, goal, role,
              created_at, updated_at
       FROM tasks ORDER BY created_at DESC`,
    )
    .all() as Omit<Task, 'pr_body'>[]
}

/** The repeats of a task, oldest first. */
export function repeatsOf(id: string): Task[] {
  return db.prepare(`SELECT ${TASK} FROM tasks WHERE repeats = ? ORDER BY created_at`).all(id) as unknown as Task[]
}

/** `quiet` leaves the time of the last change as it is: for a fact learned late that is no event in the task's life. */
export function updateTask(id: string, patch: TaskPatch, quiet = false): Task {
  const entries = Object.entries(quiet ? patch : { ...patch, updated_at: now() })
  db.prepare(`UPDATE tasks SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE id = ?`).run(
    ...entries.map(([, value]) => value as string | number | null),
    id,
  )
  return getTask(id)!
}

export function addEvent(taskId: string, stage: string | null, data: unknown): TaskEvent {
  const at = now()
  const { lastInsertRowid } = db.prepare('INSERT INTO events (task_id, at, stage, data) VALUES (?, ?, ?, ?)').run(taskId, at, stage, JSON.stringify(data))
  return { seq: Number(lastInsertRowid), task_id: taskId, at, stage, data }
}

export function eventsAfter(taskId: string, after: number): TaskEvent[] {
  const rows = db.prepare('SELECT * FROM events WHERE task_id = ? AND seq > ? ORDER BY seq').all(taskId, after) as unknown as (Omit<TaskEvent, 'data'> & {
    data: string
  })[]
  return rows.map(row => ({ ...row, data: JSON.parse(row.data) }))
}

/** One event of a task, whole. */
export function getEvent(taskId: string, seq: number): TaskEvent | undefined {
  const row = db.prepare('SELECT * FROM events WHERE task_id = ? AND seq = ?').get(taskId, seq) as unknown as
    (Omit<TaskEvent, 'data'> & { data: string }) | undefined
  return row && { ...row, data: JSON.parse(row.data) }
}

/** When a Claude Code call last ended well: the only proof actor has that the Claude login works. */
export function lastAgentSuccess(): string | undefined {
  const row = db
    .prepare(
      `SELECT at FROM events
       WHERE json_extract(data, '$.type') = 'result' AND NOT coalesce(json_extract(data, '$.is_error'), 0)
       ORDER BY seq DESC LIMIT 1`,
    )
    .get() as { at: string } | undefined
  return row?.at
}

/** One line of the journal. `text` is for a person, in the languages of the pages; `data` is the same fact in numbers and names. */
export interface LogEntry {
  seq: number
  at: string
  level: 'info' | 'warn' | 'error'
  /** Who says it: `server`, or the node's name. */
  source: string
  task_id: string | null
  kind: string
  text: unknown
  data: unknown
}

export function addLog(entry: Omit<LogEntry, 'seq' | 'at'>): void {
  db.prepare('INSERT INTO logs (at, level, source, task_id, kind, text, data) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    now(),
    entry.level,
    entry.source,
    entry.task_id,
    entry.kind,
    JSON.stringify(entry.text),
    entry.data === undefined ? null : JSON.stringify(entry.data),
  )
}

type LogRow = Omit<LogEntry, 'text' | 'data'> & { text: string; data: string | null }

const readLog = (row: LogRow): LogEntry => ({ ...row, text: JSON.parse(row.text), data: row.data === null ? null : JSON.parse(row.data) })

/** The journal, newest first: the lines before `before`, of one level or one task when asked. */
export function listLogs(filter: { before?: number; level?: string; task?: string; limit?: number } = {}): LogEntry[] {
  const where = ['seq < ?', ...(filter.level ? ['level = ?'] : []), ...(filter.task ? ['task_id = ?'] : [])]
  const rows = db
    .prepare(`SELECT * FROM logs WHERE ${where.join(' AND ')} ORDER BY seq DESC LIMIT ?`)
    .all(
      filter.before ?? Number.MAX_SAFE_INTEGER,
      ...(filter.level ? [filter.level] : []),
      ...(filter.task ? [filter.task] : []),
      Math.min(filter.limit ?? 200, 1000),
    ) as unknown as LogRow[]
  return rows.map(readLog)
}

/** The journal's lines of one kind since a time, oldest first. */
export function logsSince(kind: string, since: string): LogEntry[] {
  return (db.prepare('SELECT * FROM logs WHERE kind = ? AND at >= ? ORDER BY seq').all(kind, since) as unknown as LogRow[]).map(readLog)
}

/** What a node held at a moment: memory in GiB, CPUs as counts. */
export interface Sample {
  at: string
  node: string
  memory_total: number
  memory_used: number
  memory_tasks: number
  cpus_total: number
  cpus_tasks: number
  working: number
  /** The load average over a minute, and the free disk in GiB; null where the node did not say. */
  load: number | null
  disk_free: number | null
}

export function addSample(sample: Omit<Sample, 'at'>): void {
  db.prepare(
    'INSERT INTO samples (at, node, memory_total, memory_used, memory_tasks, cpus_total, cpus_tasks, working, load, disk_free) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    now(),
    sample.node,
    sample.memory_total,
    sample.memory_used,
    sample.memory_tasks,
    sample.cpus_total,
    sample.cpus_tasks,
    sample.working,
    sample.load,
    sample.disk_free,
  )
}

export function samplesSince(since: string): Sample[] {
  return db.prepare('SELECT * FROM samples WHERE at >= ? ORDER BY at').all(since) as unknown as Sample[]
}

/** The journal keeps ninety days, the samples two weeks. */
export function prune(): void {
  db.prepare('DELETE FROM logs WHERE at < ?').run(new Date(Date.now() - 90 * 86_400_000).toISOString())
  db.prepare('DELETE FROM samples WHERE at < ?').run(new Date(Date.now() - 14 * 86_400_000).toISOString())
}

/** A proposed change to the definition as it is kept: `data` is the proposal itself, as JSON. */
export interface ImprovementRow {
  id: string
  created_at: string
  status: 'proposed' | 'approved' | 'rejected' | 'reverted'
  decided_at: string | null
  /** What the operator said when rejecting it. */
  note: string | null
  data: string
}

export function addImprovement(id: string, data: unknown): void {
  db.prepare(`INSERT INTO improvements (id, created_at, status, data) VALUES (?, ?, 'proposed', ?)`).run(id, now(), JSON.stringify(data))
}

/** Newest first. */
export function listImprovements(): ImprovementRow[] {
  return db.prepare('SELECT * FROM improvements ORDER BY created_at DESC, id DESC LIMIT 200').all() as unknown as ImprovementRow[]
}

export function getImprovement(id: string): ImprovementRow | undefined {
  return db.prepare('SELECT * FROM improvements WHERE id = ?').get(id) as unknown as ImprovementRow | undefined
}

/** Keep more with a proposal than it came with: once it is approved, how it is taken out again. */
export function keepImprovement(id: string, data: unknown): void {
  db.prepare('UPDATE improvements SET data = ? WHERE id = ?').run(JSON.stringify(data), id)
}

export function decideImprovement(id: string, status: ImprovementRow['status'], note: string | null = null): void {
  db.prepare('UPDATE improvements SET status = ?, decided_at = ?, note = ? WHERE id = ?').run(status, now(), note, id)
}

/** A scorer's finding about one task: `reason` is one sentence in each language, as JSON. */
export interface ScoreRow {
  task_id: string
  scorer: string
  label: 'pass' | 'fail' | 'unclear'
  reason: string
  at: string
}

export function saveScore(taskId: string, scorer: string, label: ScoreRow['label'], reason: unknown): void {
  db.prepare('INSERT OR REPLACE INTO scores (task_id, scorer, label, reason, at) VALUES (?, ?, ?, ?, ?)').run(
    taskId,
    scorer,
    label,
    JSON.stringify(reason),
    now(),
  )
}

/** The scores of some tasks, the newest first. */
export function scoresOf(taskIds: string[]): ScoreRow[] {
  return db.prepare(`SELECT * FROM scores WHERE task_id IN (${taskIds.map(() => '?').join(', ')}) ORDER BY at DESC`).all(...taskIds) as unknown as ScoreRow[]
}

export function listScores(): ScoreRow[] {
  return db.prepare('SELECT * FROM scores ORDER BY at DESC').all() as unknown as ScoreRow[]
}
