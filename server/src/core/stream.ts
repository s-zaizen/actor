/**
 * What a coding agent's run leaves in a task's record: the lines Claude Code prints with
 * `--output-format stream-json`, as far as actor reads them. Claude Code's own lines are kept as they come, and
 * may hold more than is written here. Another agent's stream is turned into these shapes on the node
 * (`node/pi.ts`), so that the record, the figures and the page read every agent the same way.
 */

/** A part of a message: what the model said or thought, a tool it called, or what came back from one. */
export type Block =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id?: string; content: unknown; is_error?: boolean }

/** The tokens of one answer: read anew, written, read from the cache and put into it. */
export interface Usage {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

/** The first line of a run: the conversation it belongs to, and the model it is on. */
export interface Began {
  type: 'system'
  subtype: 'init'
  session_id?: string
  model?: string
}

/** An answer of the model. `parent_tool_use_id` names the call that started the subagent whose answer it is. */
export interface Answer {
  type: 'assistant'
  parent_tool_use_id: string | null
  /** The call failed, and this says so in an answer's place: the model said nothing. */
  failed?: true
  message: { id: string; model: string; role: 'assistant'; usage: Usage; content: Block[] }
}

/** What came back from the tools an answer called. */
export interface Returned {
  type: 'user'
  parent_tool_use_id: string | null
  message: { role: 'user'; content: Block[] }
}

/** The last line of a run that came to an end of its own. */
export interface Result {
  type: 'result'
  is_error?: boolean
  /** The agent's last words, or what went wrong. */
  result?: string
  /** The report form as the run handed it in. */
  structured_output?: Record<string, unknown>
  /** In USD. Claude Code says what the whole conversation has cost so far; an agent that counts by the answer, what this run cost. */
  total_cost_usd?: number
  /** The conversation the run belongs to, from an agent that names one in its result. */
  session_id?: string
  duration_ms?: number
  num_turns?: number
  usage?: Usage
  /** Claude Code's: the tokens and cost of each model the conversation has asked so far. */
  modelUsage?: Record<string, ModelTokens>
}

/** What one model of a conversation has used, as Claude Code counts it: tokens, and in USD what they cost by Anthropic's list. */
export interface ModelTokens {
  inputTokens?: number
  outputTokens?: number
  cacheReadInputTokens?: number
  cacheCreationInputTokens?: number
  costUSD?: number
}

export type AgentEvent = Began | Answer | Returned | Result
