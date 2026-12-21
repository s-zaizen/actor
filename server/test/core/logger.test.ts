import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import { commandName, isLogLine, log, logTo, relay, shown } from '../../src/core/logger.ts'

/** What was written, line by line, read back. */
let written: string[] = []
const lines = () => written.map(line => JSON.parse(line) as Record<string, unknown>)

beforeEach(() => {
  written = []
  logTo({ write: text => written.push(text) })
  delete process.env.ACTOR_LOG_LEVEL
})

afterEach(() => logTo(process.stdout))

describe('log', () => {
  it('writes one line of JSON for each thing: when, how loud, what, and what is known of it', () => {
    log.info('job.done', { node: 'large', task: 't1', ms: 1200, nothing: undefined })
    assert.equal(written.length, 1)
    assert.ok(written[0].endsWith('}\n'))
    const [line] = lines()
    assert.deepEqual(Object.keys(line), ['time', 'level', 'event', 'node', 'task', 'ms'])
    assert.deepEqual([line.level, line.event, line.node, line.task, line.ms], ['info', 'job.done', 'large', 't1', 1200])
    assert.ok(Math.abs(Date.parse(line.time as string) - Date.now()) < 5000)
  })

  it('leaves out what is quieter than `ACTOR_LOG_LEVEL`, which is `info` unless set, also when set to something unknown', () => {
    const heard = (level?: string) => {
      written = []
      if (level === undefined) delete process.env.ACTOR_LOG_LEVEL
      else process.env.ACTOR_LOG_LEVEL = level
      for (const each of ['debug', 'info', 'warn', 'error'] as const) log[each]('x')
      return lines().map(line => line.level)
    }
    assert.deepEqual(heard(), ['info', 'warn', 'error'])
    assert.deepEqual(heard('debug'), ['debug', 'info', 'warn', 'error'])
    assert.deepEqual(heard(' WARN '), ['warn', 'error'])
    assert.deepEqual(heard('error'), ['error'])
    assert.deepEqual(heard('off'), [])
    assert.deepEqual(heard('loud'), ['info', 'warn', 'error'])
  })

  it('tells an error by its message and the top of its stack', () => {
    log.error('server.crashed', { error: new TypeError('nothing to read') })
    const error = lines()[0].error as { message: string; stack: string[] }
    assert.equal(error.message, 'nothing to read')
    assert.ok(error.stack.length > 0 && error.stack.length <= 8)
    assert.match(error.stack[0], /^at /)
  })

  it("keeps an error's message out of its stack, where a message of several lines would stand unhidden", () => {
    log.error('http.failed', {
      error: new Error(
        "git clone exited with 128\nfatal: unable to access 'https://x-access-token:ghp_abcdefghijklmnop1234@github.com/o/r/'\nGH_TOKEN=ghp_abcdefghijklmnop1234",
      ),
    })
    const error = lines()[0].error as { message: string; stack: string[] }
    assert.ok(error.stack.length > 0 && error.stack.every(line => line.startsWith('at ')))
    assert.doesNotMatch(JSON.stringify(error), /ghp_abcdefghijklmnop1234/)
  })

  it('hides what looks like a secret in a text and in an error it is given', () => {
    log.warn('command.failed', {
      output: 'fatal: unable to access https://x-access-token:ghs_abcdefghijklmnop1234@github.com/acme/app.git',
      error: new Error('HTTP 401 with authorization: Bearer abcdefgh12345678'),
    })
    const [line] = lines()
    assert.equal(line.output, 'fatal: unable to access https://***@github.com/acme/app.git')
    assert.equal((line.error as { message: string }).message, 'HTTP 401 with authorization: Bearer ***')
  })

  it('never stops the work it is told about: not when a value cannot be written, not when nothing takes the line', () => {
    const round: Record<string, unknown> = {}
    round.itself = round
    assert.doesNotThrow(() => log.info('x', { round }))
    logTo({
      write: () => {
        throw new Error('closed')
      },
    })
    assert.doesNotThrow(() => log.error('x'))
  })
})

describe('shown', () => {
  it('takes out who a URL signs in as, a bearer, the value of a setting named like a secret, and tokens by their shape', () => {
    assert.equal(shown('clone https://user:pass@example.com/a.git'), 'clone https://***@example.com/a.git')
    assert.equal(shown('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.e30'), 'Authorization: Bearer ***')
    assert.equal(shown('ACTOR_OPENROUTER_KEY=abc123 REGION=tokyo'), 'ACTOR_OPENROUTER_KEY=*** REGION=tokyo')
    assert.equal(shown('"api_key": "abc123", "name": "app"'), '"api_key": "***", "name": "app"')
    assert.equal(shown('password: hunter2'), 'password: ***')
    assert.equal(shown('used sk-ant-oat01-abcdefgh1234 and ghp_abcdefghijklmnop1234 here'), 'used *** and *** here')
  })

  it('leaves what is no secret as it is, and keeps the end of a text that is too long', () => {
    const plain = 'npm test exited with 1\n3 of 12 tests failed in src/total.test.ts'
    assert.equal(shown(plain), plain)
    assert.equal(shown(`${'a'.repeat(5000)} the end`).length, 4000)
    assert.ok(shown(`${'a'.repeat(5000)} the end`).endsWith(' the end'))
  })
})

describe('commandName', () => {
  it('names a command by its program and its first plain words, and nothing of its other arguments', () => {
    assert.equal(commandName('git', ['-C', '/work/t1', 'fetch', 'origin', 'main']), 'git fetch origin')
    assert.equal(commandName('docker', ['compose', '-p', 'actor-t1', 'up', '-d']), 'docker compose up')
    assert.equal(commandName('devcontainer', ['exec', '--remote-env', 'API_KEY=the-secret-value', 'bash', '-lc', 'npm test']), 'devcontainer exec bash')
    assert.equal(commandName('gh', ['pr', 'view', 'https://github.com/acme/app/pull/7']), 'gh pr view')
  })
})

describe('a line another process wrote', () => {
  it('is known by how it starts, and passed on as it is', () => {
    log.debug('quiet')
    log.info('command', { code: 0 })
    const [line] = written
    assert.ok(isLogLine(line.trim()))
    assert.ok(!isLogLine('(node:1) ExperimentalWarning: SQLite is an experimental feature'))
    assert.ok(!isLogLine('{"type":"done"}'))
    relay(line.trim())
    assert.equal(written[1], line)
  })
})
