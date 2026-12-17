import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DATA } from '../core/paths.ts'
import type { Result } from '../core/stream.ts'
import type { Task } from '../core/task.ts'
import type { Agent } from './call.ts'
import { devcontainer } from './devcontainer.ts'
import { TOOLS_PATH } from './equip.ts'
import { emit, getTask, set } from './job.ts'

/**
 * Claude Code as the agent of a call (`call.ts`): `claude -p` in the task's environment, on one of Claude's
 * models, signed in with the operator's Claude account. What it prints is the task's record as it is: the shapes
 * the record is read by are Claude Code's own (`core/stream.ts`).
 */
export const claudeCode: Agent = {
  name: 'Claude Code',

  async run(task, stage, prompt, call, told) {
    // The task's own Claude Code session is continued, and a new one remembered.
    const sessionId = call.session ? getTask(task.id)?.session_id : undefined
    const model = call.source.kind === 'claude' ? call.source.model : undefined
    let result: Result | undefined
    const exit = await devcontainer(
      task,
      'exec',
      [
        ...call.env,
        ...(call.subagents ? ['--remote-env', `CLAUDE_CODE_SUBAGENT_MODEL=${call.subagents}`] : []),
        'bash',
        '-lc',
        `export PATH="$HOME/.local/bin:${TOOLS_PATH}:$PATH"; exec claude "$@"`,
        'claude',
        '-p',
        prompt.trim(),
        '--output-format',
        'stream-json',
        '--verbose',
        // The environment is the sandbox: nobody is there to answer a permission prompt.
        '--dangerously-skip-permissions',
        ...(model ? ['--model', model] : []),
        ...(call.effort ? ['--effort', call.effort] : []),
        ...(call.briefing ? ['--append-system-prompt', call.briefing] : []),
        ...(call.schema ? ['--json-schema', JSON.stringify(call.schema)] : []),
        ...(sessionId ? ['--resume', sessionId] : []),
      ],
      line => {
        let message: {
          type?: string
          subtype?: string
          session_id?: string
          message?: { content?: { type?: string; id?: string; tool_use_id?: string; name?: string; input?: Record<string, unknown> }[] | string }
        }
        try {
          message = JSON.parse(line)
        } catch {
          if (line.trim()) emit(task.id, stage, { type: 'actor', level: 'info', text: line })
          return
        }
        if (call.session && message.type === 'system' && message.subtype === 'init' && message.session_id) {
          set(task.id, { session_id: message.session_id })
        }
        const blocks = Array.isArray(message.message?.content) ? message.message.content : []
        for (const block of message.type === 'assistant' ? blocks : []) {
          if (block.type !== 'tool_use') continue
          const what = String(block.input?.command ?? block.input?.description ?? block.input?.file_path ?? '')
            .replace(/\s+/g, ' ')
            .slice(0, 300)
          // One put in the background is answered at once; the others are underway until their result comes.
          // The tool takes its time limit in milliseconds, and has one of its own where the model names none.
          const limit = typeof block.input?.timeout === 'number' ? block.input.timeout / 1000 : undefined
          told.began(`${block.name}: ${what}`, block.name === 'Bash' && block.id ? { id: block.id, text: what, limit } : undefined)
        }
        for (const block of message.type === 'user' ? blocks : []) {
          if (block.type === 'tool_result' && block.tool_use_id) told.ended(block.tool_use_id)
        }
        // Progress ticks that carry nothing to show.
        if (message.type === 'rate_limit_event' || message.subtype === 'thinking_tokens') return
        if (message.type === 'result') result = message as Result
        emit(task.id, stage, message)
      },
    )
    return { exit, result }
  },

  /**
   * A continued session reports the cost of all its calls so far, so what the session had reported before is
   * taken off; that figure is kept with the task's checkout.
   */
  spent(task: Task, result: Result): number {
    const total = result.total_cost_usd ?? 0
    if (!result.session_id) return total
    const file = join(DATA, 'work', task.id, '.cost')
    let before = 0
    try {
      const kept = JSON.parse(readFileSync(file, 'utf8')) as { session: string; total: number }
      if (kept.session === result.session_id && kept.total <= total) before = kept.total
    } catch {
      // The session's first call.
    }
    writeFileSync(file, JSON.stringify({ session: result.session_id, total }))
    return total - before
  },
}
