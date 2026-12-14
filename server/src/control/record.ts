import type { TaskEvent } from '../core/task.ts'

/**
 * A task's record as the page gets it. The database keeps Claude Code's stream
 * whole; the page draws a part of it, and only that part is sent: actor's own
 * notes, what Claude Code said and thought, its tool calls with their results,
 * and how each call ended. Long tool input and output is cut here, with how
 * much was left out; the page asks for the whole event when the operator
 * wants to read it.
 */

/** The characters of a tool's input or output that go along with the record. */
const SHOWN = 6000

interface Block {
  type: string
  text?: string
  thinking?: string
  id?: string
  name?: string
  input?: Record<string, unknown>
  tool_use_id?: string
  content?: string | { type: string; text?: string }[]
  is_error?: boolean
}

function cut(text: string): { text: string; omitted: number } {
  return text.length > SHOWN ? { text: text.slice(0, SHOWN), omitted: text.length - SHOWN } : { text, omitted: 0 }
}

/** A block of a message as the page draws it; nothing for what it does not draw. */
function shown(block: Block, from: 'assistant' | 'user'): object | undefined {
  if (from === 'assistant' && block.type === 'text') return { type: 'text', text: block.text }
  // Without the signature, which is for the API alone.
  if (from === 'assistant' && block.type === 'thinking') return { type: 'thinking', thinking: block.thinking }
  if (from === 'assistant' && block.type === 'tool_use') {
    // How a stage hands in its report; the report follows as an event of its own.
    if (block.name === 'StructuredOutput') return undefined
    let omitted = 0
    const input = Object.fromEntries(
      Object.entries(block.input ?? {}).map(([key, value]) => {
        if (typeof value !== 'string') return [key, value]
        const part = cut(value)
        omitted += part.omitted
        return [key, part.text]
      }),
    )
    return { type: 'tool_use', id: block.id, name: block.name, input, ...(omitted ? { omitted } : {}) }
  }
  if (from === 'user' && block.type === 'tool_result') {
    const text = typeof block.content === 'string' ? block.content : (block.content ?? []).map(part => part.text ?? `[${part.type}]`).join('\n')
    const part = cut(text)
    return {
      type: 'tool_result',
      tool_use_id: block.tool_use_id,
      is_error: Boolean(block.is_error),
      content: part.text,
      ...(part.omitted ? { omitted: part.omitted } : {}),
    }
  }
  return undefined
}

/** The event as the page gets it, or nothing when the page has no use for it. */
export function forPage(event: TaskEvent): TaskEvent | undefined {
  const data = event.data as Record<string, unknown> | null
  switch (data?.type) {
    case 'actor':
      return event
    case 'assistant':
    case 'user': {
      const content = (data.message as { content?: unknown } | undefined)?.content
      const blocks = (Array.isArray(content) ? (content as Block[]) : []).map(block => shown(block, data.type as 'assistant' | 'user')).filter(Boolean)
      if (blocks.length === 0) return undefined
      // A subagent's messages name the tool call that started it.
      return { ...event, data: { type: data.type, parent_tool_use_id: data.parent_tool_use_id ?? null, message: { content: blocks } } }
    }
    case 'result': {
      const { is_error, total_cost_usd, duration_ms, num_turns, session_id } = data
      return { ...event, data: { type: 'result', is_error, total_cost_usd, duration_ms, num_turns, session_id } }
    }
    default:
      return undefined
  }
}
