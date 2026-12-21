/**
 * actor's own log: what the server, an agent or a worker did or met, one line of JSON each, for whoever runs actor
 * to read when actor itself went wrong (`docker logs`). It is not the journal (`control/journal.ts`), which the
 * operator reads on the page, though every line of the journal is a line here too; and it is not a stage's
 * running record (`log.ts`).
 *
 * A line has `time`, `level`, `event` (what happened, as a short dotted name) and what else is known of it: a
 * node, a task, a status, how long it took, an error with its stack. It never has a credential, the value of a
 * variable, a prompt or what a model said. Callers give it names, counts and the errors they met; what an error
 * or a command's output may carry of a secret is hidden here, in `shown`.
 */

export type Level = 'debug' | 'info' | 'warn' | 'error'

const RANK: Record<string, number> = { debug: 10, info: 20, warn: 30, error: 40, off: 50 }

/**
 * From which level on lines are written: `ACTOR_LOG_LEVEL` (`debug`, `info`, `warn`, `error` or `off`), `info`
 * unless set. Read for each line, so that it holds wherever it was set before the line is written.
 */
const threshold = () => RANK[process.env.ACTOR_LOG_LEVEL?.trim().toLowerCase() ?? ''] ?? RANK.info

interface Sink {
  write(text: string): unknown
}

let out: Sink = process.stdout

/** Send the lines elsewhere than to standard output: a worker's standard output is its messages to the server. */
export function logTo(sink: Sink): void {
  out = sink
}

/** The longest text a line carries in one place: the end of a build's output is enough to see why it failed. */
const LONGEST = 4000

/**
 * A text as the log may carry it: without what looks like a secret. A URL loses who it signs in as, a header its
 * bearer, a setting named like a key or a token its value, and tokens of the shapes GitHub, Anthropic, OpenRouter
 * and Slack give out are taken out wherever they stand.
 */
export function shown(text: string): string {
  return text
    .slice(-LONGEST)
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1***@')
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***')
    .replace(/\b([A-Za-z0-9_.-]*(?:token|secret|password|passwd|credential|api[_-]?key|_key)[A-Za-z0-9_.-]*["']?\s*[=:]\s*["']?)[^\s"',;]+/gi, '$1***')
    .replace(/\b(?:sk-[a-z]+-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[abprs]-[A-Za-z0-9-]{10,})/g, '***')
}

/** A value as a line holds it: an error as its message and the top of its stack, a text without its secrets. */
function plain(value: unknown): unknown {
  if (value instanceof Error) {
    // The frames only: a message of several lines (a command's output) stands at the head of the stack as well,
    // and would go into the log there as it is.
    const stack = value.stack
      ?.split('\n')
      .map(line => line.trim())
      .filter(line => line.startsWith('at '))
      .slice(0, 8)
      .map(shown)
    return { message: shown(value.message), ...(stack?.length ? { stack } : {}) }
  }
  return typeof value === 'string' ? shown(value) : value
}

function write(level: Level, event: string, fields: Record<string, unknown>): void {
  if (RANK[level] < threshold()) return
  try {
    const line: Record<string, unknown> = { time: new Date().toISOString(), level, event }
    for (const [name, value] of Object.entries(fields)) if (value !== undefined) line[name] = plain(value)
    out.write(`${JSON.stringify(line)}\n`)
  } catch {
    // The log is told about work; it never stops it.
  }
}

type Fields = Record<string, unknown>

export const log = {
  /** What happens all the time when all is well: every request, every command. */
  debug: (event: string, fields: Fields = {}) => write('debug', event, fields),
  /** What happened that someone following along wants to know: a start, a task's turn, a node that came or went. */
  info: (event: string, fields: Fields = {}) => write('info', event, fields),
  /** What went wrong and was dealt with, or may need a look: a refused request, a failed command, a server out of reach. */
  warn: (event: string, fields: Fields = {}) => write('warn', event, fields),
  /** What went wrong and was not dealt with: an error nobody expected, a task that failed, a process that ends. */
  error: (event: string, fields: Fields = {}) => write('error', event, fields),
}

/** Whether a line a child process wrote is one of these: an agent passes its workers' lines on as they are. */
export const isLogLine = (line: string) => /^\{"time":"[^"]+","level":"(?:debug|info|warn|error)","event":"/.test(line)

/** Pass on a line another process wrote. */
export function relay(line: string): void {
  try {
    out.write(`${line}\n`)
  } catch {
    // As above.
  }
}

/**
 * A command as the log names it: the program and the first words that say what it is asked to do. Its other
 * arguments (paths, names, `NAME=value` pairs, URLs) are left out: some of them are secrets.
 */
export const commandName = (command: string, args: string[]) => [command, ...args.filter(arg => /^[a-z][a-z-]*$/.test(arg)).slice(0, 2)].join(' ')
