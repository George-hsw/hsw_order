// Shared types for the AI layer. No Deno or Node imports, so the same code runs in an edge function and in Vitest.

export type Alias = 'chat-primary' | 'router-small' | 'judge' | 'embed' | 'vision' | 'think' | 'spatial' | 'transcribe' | 'speak'
export type DataClass = 'synthetic' | 'real'
export type Role = 'store' | 'manager' | 'area' | 'ops' | 'admin'
export type AgentName = 'sales' | 'orders' | 'ops' | 'quotes' | 'analytics' | 'space' | 'planner' | 'labels'

/** Who is asking. Built from the database by the edge function, never from the request body. */
export interface Session {
  userId: string
  email: string
  roles: Role[]
  storeIds: string[] // every store this person may see (RLS enforces the same set)
  storeId: string | null // the store this question is about; null: the whole business, or no store named yet
  admin: boolean
  ownStoreId?: string // for a person who sees many stores: the first store they belong to
  stores?: { id: string; name: string }[] // set only for people who see every store: the names their words are matched against
  whole?: 'all' | 'sales' // storeId is null and the whole business may be totalled: everything (admin), or sales only (area manager)
  compare?: string[] // the stores a question puts side by side (their ids)
  scopeLabel?: string // said in front of an answer, so the person knows which store (or the whole business) it is about
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_call_id?: string
  name?: string
  /** On an assistant message: the tools the model asked for. A later tool message must answer one of these by id, or a hosted API refuses the request. */
  toolCalls?: ToolCall[]
}
export interface ToolCall { id: string; name: string; args: Record<string, unknown> }
export interface ToolSpec { name: string; description: string; parameters: Record<string, unknown> }

/** images: data URLs sent with the LAST user message (vision models only). Never stored. */
export interface ModelRequest { messages: ChatMessage[]; tools?: ToolSpec[]; maxTokens?: number; images?: string[]; /** a recording to turn into text (the transcribe alias); never stored */ audio?: { data: string; format: string; /** what the talk is likely about, to steer the spelling of the words heard */ hint?: string }; /** words to be spoken (the speak alias); the reply's content is the recording in base64 */ speech?: { text: string; voice: string } }
export interface ModelReply { content: string; toolCalls: ToolCall[]; tokensIn: number; tokensOut: number; /** set when the provider reports the cost itself (speech is priced by the second) */ costUsd?: number }

/** One row of ai_models. */
export interface ModelRow {
  alias: Alias
  fallback_rank: number
  provider: string
  model_id: string
  data_class: DataClass
  supports_tools: boolean
  cost_in_per_m: number
  cost_out_per_m: number
  status: 'draft' | 'active' | 'retired'
  /** Set by the eval gate: the fallback may only be in the chain once it has passed the golden set. */
  approved?: boolean
}

/** One row of ai_agents. */
export interface AgentRow {
  agent: AgentName
  version: number
  status: 'draft' | 'active' | 'retired'
  allowed_roles: Role[]
  allowed_tools: string[]
  model_alias: Alias
  prompt_version: string
  limits: { max_tool_calls: number; deadline_s: number; tool_timeout_s: number; /** answers scoring below this are held back (default 0.55) */ min_confidence?: number }
}

export type ProviderErrorKind = 'timeout' | 'rate_limit' | 'server' | 'bad_output' | 'client'
export class ProviderError extends Error {
  constructor(public kind: ProviderErrorKind, message: string = kind) { super(message) }
}

export type Provider = (model: ModelRow, req: ModelRequest, signal: AbortSignal) => Promise<ModelReply>

/** What a tool hands back: structured rows plus the time the data was true as of. */
/** What a sales report is called and what can be asked next. Written by code; the figures in it are checked like any other. */
export interface SalesReport { title: string; by: 'store' | 'vendor' | 'category' | 'division' | 'status' | 'item'; insights: string[]; context: { by: string; filters: string[]; period: string }; lowest: boolean; comparable: boolean; direction?: 'up' | 'down'; rise?: { label: string; change: number }; fall?: { label: string; change: number }; follow: { label: string; question: string }[] }
export interface ToolResult { report?: SalesReport; /** the words are written by code and said as they are, whoever planned the lookup */ exact?: boolean; rows: unknown[]; as_of: string | null; row_count: number; /** set by a tool that prepared a draft for the person to confirm; only the screen sees it, never the model */ draft?: { id: string; kind: 'order'; store_id: string; vendor_no: string; skipped: number; tags: string[]; /** the recorded proposal that only the person's own confirmation can carry out (actions.ts) */ action?: { id: string; hash: string; version: number; expires_at: string } }; /** set by a tool that prepared several drafts at once (one per supplier, each with its own recorded proposal); `draft` is the first of them */ drafts?: NonNullable<ToolResult['draft']>[]; /** set by the Planner when it prepared a reminder for the person to check and save: the words, the moment (ISO) and how it reads; only the screen sees it */ reminder?: { text: string; due_at: string; label: string; /** the recorded proposal that only the person's own confirmation can carry out (actions.ts) */ action?: { id: string; hash: string; version: number; expires_at: string } }; /** totals computed by code, never by the model */ summary?: Record<string, number>; /** a sentence worked out by code that the template adds (promo_buys: the other vendors) */ note?: string; /** what the lookup actually did, read back from the executed query and its result, never from the plan: the filters applied, the weeks, the coverage and the counts */ evidence?: Evidence }

/** Typed evidence of one lookup. Compared with the question's own restrictions before any answer, chart or card is released (constraints.ts). */
export interface Evidence { tool: string; filters: { field: string; op: string; value: string }[]; weeks: { asked: number; covered: number; keys: number[]; from: string | null; to: string | null; missing: { wk: number; from: string | null; to: string | null }[] }; matched: number; shown: number; totals: Record<string, number> }

/** The events streamed to the UI (server-sent events). */
export type ChatEvent =
  | { type: 'no_answer' } // nothing fetched for this question belongs on the screen
  | { type: 'start'; traceId: string; agent?: string }
  | { type: 'token'; text: string }
  | { type: 'tool_start'; tool: string }
  | { type: 'tool_end'; tool: string; result: ToolResult }
  | { type: 'sources'; items: { n: number; label: string; as_of: string | null; rows: number; detail: string[] }[] }
  | { type: 'guardrail_block'; layer: 'input' | 'policy' | 'tool' | 'output' | 'rate'; reason: string }
  | { type: 'breakpoint'; reason: string }
  | { type: 'confidence'; value: number; level: 'high' | 'medium' | 'low'; reasons: string[] }
  | { type: 'end'; traceId: string; tokensIn: number; tokensOut: number; costUsd: number; latencyMs: number; model: string; degraded: boolean }
  | { type: 'chat'; chatId: string }
  | { type: 'cancelled'; state: string } // the server stopped this request because the person cancelled or replaced it: nothing of it was saved, shown or spoken after this
  // Talk mode only (the request asked for it): the answer said aloud, one event per piece, after `end`. line: what is said, as the screen shows it.
  // audio: an mp3 in base64, left out when that piece could not be made (the app then asks for it itself, or uses the phone's own voice).
  | { type: 'speech'; index: number; of: number; line: string; piece: string; check: boolean; audio?: string }
  | { type: 'error'; message: string; category: 'input' | 'permission' | 'tool' | 'provider' | 'config' | 'timeout' | 'internal'; code: string; retryable: boolean } // see errors.ts
