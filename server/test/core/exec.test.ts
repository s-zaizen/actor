import assert from 'node:assert/strict'
import type { ChildProcess } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { describe, it } from 'node:test'
import { must, run } from '../../src/core/exec.ts'
import type { RunOptions } from '../../src/core/exec.ts'

/** A short Node.js script as the command: it behaves the same on every machine the tests run on. */
const node = (script: string, options?: RunOptions) => run(process.execPath, ['-e', script], options)

describe('run', () => {
  it('runs a command to its end and answers its exit code and what it printed, also when it fails', async () => {
    const result = await node('console.log("one"); console.log("two"); console.error("careful"); process.exitCode = 3')
    assert.deepEqual(result, { code: 3, stdout: 'one\ntwo', stderr: 'careful\n' })
  })

  it('hands each line of stdout and of stderr to a callback of its own', async () => {
    const lines: string[] = []
    const errors: string[] = []
    await node('console.log("out 1"); console.error("err 1"); console.log("out 2")', {
      onLine: line => lines.push(line),
      onErrorLine: line => errors.push(line),
    })
    assert.deepEqual(lines, ['out 1', 'out 2'])
    assert.deepEqual(errors, ['err 1'])
  })

  it('hands over a line while the command still runs, and the child, to stop it', async () => {
    let child: ChildProcess | undefined
    const result = await node('console.log("ready"); setTimeout(() => {}, 10_000)', {
      onSpawn: spawned => (child = spawned),
      onLine: line => {
        if (line === 'ready') child?.kill()
      },
    })
    // Ended by a signal, the command has no exit code of its own.
    assert.deepEqual(result, { code: 1, stdout: 'ready', stderr: '' })
  })

  it('writes the input it is given to the command, and then closes it', async () => {
    const result = await run('sh', ['-c', 'cat; echo end'], { input: 'first\nsecond\n' })
    assert.equal(result.stdout, 'first\nsecond\nend')
  })

  it('closes the input of a command given none, so that one which reads it ends', async () => {
    assert.deepEqual(await run('sh', ['-c', 'cat; echo end']), { code: 0, stdout: 'end', stderr: '' })
  })

  it('runs in the folder and with the environment it is given', async () => {
    const folder = realpathSync(tmpdir())
    const result = await node('console.log(process.cwd()); console.log(process.env.EXEC_TEST_VALUE)', {
      cwd: folder,
      env: { ...process.env, EXEC_TEST_VALUE: 'given' },
    })
    assert.equal(result.stdout, `${folder}\ngiven`)
  })

  it('keeps the whole of stdout, and only the end of a long stderr', async () => {
    // 300 lines of 100 characters on each: more than the 8,000 characters of stderr it keeps.
    const result = await node(
      'for (let i = 0; i < 300; i++) { const line = `line ${String(i).padStart(3, "0")} ${"x".repeat(90)}`; console.log(line); console.error(line) }',
    )
    assert.equal(result.stdout.split('\n').length, 300)
    assert.ok(result.stderr.length <= 8000, String(result.stderr.length))
    assert.ok(result.stderr.endsWith(`line 299 ${'x'.repeat(90)}\n`))
    assert.ok(!result.stderr.includes('line 000'))
  })

  it('rejects only when the command cannot be started', async () => {
    await assert.rejects(run('actor-test-no-such-command', []), { code: 'ENOENT' })
  })
})

describe('must', () => {
  it('answers what the command printed', async () => {
    assert.equal(await must('sh', ['-c', 'echo done']), 'done')
  })

  it('fails with the command, its exit code and the end of what it said on stderr', async () => {
    await assert.rejects(must('sh', ['-c', 'echo progress; echo "no such file" >&2; exit 3']), { message: 'sh -c exited with 3\nno such file' })
  })

  it('says the end of stdout when stderr says nothing, 15 lines at most', async () => {
    const script = 'i=1; while [ $i -le 20 ]; do echo "line $i"; i=$((i + 1)); done; exit 1'
    const tail = Array.from({ length: 15 }, (_, index) => `line ${index + 6}`).join('\n')
    await assert.rejects(must('sh', ['-c', script]), { message: `sh -c exited with 1\n${tail}` })
  })
})
