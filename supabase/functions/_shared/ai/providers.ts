// Provider adapters. NVIDIA's hosted API (build.nvidia.com), OpenRouter and Ollama all speak the OpenAI chat format.
// Keys come from the caller (edge secrets or .env.ai), never from code. NVIDIA's free tier is for synthetic data only.
import { ProviderError } from './types.ts'
import type { ModelReply, ModelRequest, ModelRow, Provider } from './types.ts'

/** Images go with the last user message as OpenAI-style content parts. A request with no images is sent unchanged. */
function withImages(req: ModelRequest): unknown[] {
  // Messages go out in the OpenAI shape. An assistant turn that asked for tools carries them as tool_calls, so the tool results that follow match an id.
  const plain = req.messages.map((m) => {
    const { toolCalls, ...rest } = m
    return toolCalls?.length ? { ...rest, tool_calls: toolCalls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })) } : rest
  })
  if (!req.images?.length) return plain
  const msgs = [...plain] as unknown[]
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i] as { role: string; content: string }
    if (m.role === 'user') { msgs[i] = { role: 'user', content: [{ type: 'text', text: m.content }, ...req.images.map((url) => ({ type: 'image_url', image_url: { url } }))] }; break }
  }
  return msgs
}

/** Local reasoning models (qwen3, deepseek-r1, gpt-oss) spend a small token budget on hidden thinking and return an EMPTY answer. For the short, structured
 *  jobs here (pick a tool, return JSON, narrate a few figures) thinking is switched off. Ollama's OpenAI endpoint takes reasoning_effort: "none". */
export const isReasoningFamily = (modelId: string) => /^(qwen3|deepseek-r1|gpt-oss|magistral)/i.test(modelId)

/** Some servers put the model's thinking in the answer text itself. Remove it so it can never reach a person or the number check. */
export const stripThinking = (text: string) => text.replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^[\s\S]*<\/think>/i, '').trim()

function openAiCompatible(baseUrl: string, apiKey?: string, fetchImpl: typeof fetch = fetch, extra: (m: ModelRow) => Record<string, unknown> = () => ({})): Provider {
  return async (m: ModelRow, req: ModelRequest, signal: AbortSignal): Promise<ModelReply> => {
    let res: Response
    try {
      res = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: 'POST',
        signal,
        headers: { 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
        body: JSON.stringify({
          model: m.model_id,
          messages: withImages(req),
          max_tokens: req.maxTokens ?? 800,
          temperature: 0,
          ...extra(m),
          ...(req.tools?.length ? { tools: req.tools.map((t) => ({ type: 'function', function: t })) } : {}),
        }),
      })
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw new ProviderError('timeout')
      throw new ProviderError('server', 'network')
    }
    if (res.status === 429) throw new ProviderError('rate_limit')
    if (res.status >= 500) throw new ProviderError('server', String(res.status))
    if (!res.ok) { // say why, in the provider's own words (a policy or model problem, never our data), so a refused request can be fixed rather than guessed at
      const why = await res.json().then((b: { error?: { message?: unknown } }) => (typeof b?.error?.message === 'string' ? b.error.message : '')).catch(() => '')
      throw new ProviderError('client', `${res.status}${why ? ` ${why.replace(/\s+/g, ' ').slice(0, 200)}` : ''}`)
    }
    const j = await res.json().catch(() => null) as { choices?: { message?: { content?: string; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } } | null
    const msg = j?.choices?.[0]?.message
    if (!msg) throw new ProviderError('bad_output', 'no message')
    const toolCalls = (msg.tool_calls ?? []).map((c) => {
      try { return { id: c.id, name: c.function.name, args: JSON.parse(c.function.arguments || '{}') as Record<string, unknown> } }
      catch { throw new ProviderError('bad_output', 'tool arguments are not JSON') }
    })
    return { content: stripThinking(msg.content ?? ''), toolCalls, tokensIn: j?.usage?.prompt_tokens ?? 0, tokensOut: j?.usage?.completion_tokens ?? 0 }
  }
}

/** NVIDIA's Nemotron models think before answering and can run out of tokens doing it, returning an empty answer. Their template takes enable_thinking: false. Only the 'think' alias, which exists to reason, leaves it on. */
export const nvidiaProvider = (apiKey: string, fetchImpl?: typeof fetch) => openAiCompatible('https://integrate.api.nvidia.com/v1', apiKey, fetchImpl, (m) => (/^nvidia\/nemotron/i.test(m.model_id) ? { chat_template_kwargs: { enable_thinking: m.alias === 'think' } } : {}))
/** OLLAMA_URL may be given with or without /v1: the chat API lives under /v1, the embedding API does not. */
export const ollamaBase = (u = 'http://localhost:11434') => u.replace(/\/+$/, '').replace(/\/v1$/, '')
export const ollamaProvider = (baseUrl?: string, fetchImpl?: typeof fetch) => openAiCompatible(`${ollamaBase(baseUrl)}/v1`, undefined, fetchImpl, (m) => (isReasoningFamily(m.model_id) ? { reasoning_effort: 'none' } : {}))

/**
 * OpenRouter: one key, many models, each named in the ai_models row. A row marked real data is sent with data_collection: "deny" (no storing or training on prompts) and
 * zdr: true (only endpoints that do not retain prompts at all), so OpenRouter only routes it to providers that meet both; if none serves that model the call fails and the next row in the chain is tried (the answer is never
 * sent somewhere less private). Free (:free) models are synthetic-data only and carry no such promise. Thinking is switched off for every alias except `think`,
 * so a short answer is not swallowed by hidden reasoning.
 */
export const openrouterProvider = (apiKey: string, fetchImpl?: typeof fetch): Provider => {
  const chat = openAiCompatible('https://openrouter.ai/api/v1', apiKey, fetchImpl, (m) => ({
    ...(m.data_class === 'real' ? { provider: { data_collection: 'deny', zdr: true } } : {}),
    ...(m.alias === 'think' ? {} : { reasoning: { enabled: false } }),
  }))
  return (m, req, signal) => (req.audio ? openrouterTranscribe(apiKey, fetchImpl ?? fetch, m, req.audio, signal) : req.speech ? openrouterSpeak(apiKey, fetchImpl ?? fetch, m, req.speech, signal) : chat(m, req, signal))
}

/** Text to speech on OpenRouter. An answer holds a store's figures, so it ALWAYS goes only to providers that neither keep nor train on it, whatever the data class. */
async function openrouterSpeak(apiKey: string, fetchImpl: typeof fetch, m: ModelRow, speech: { text: string; voice: string }, signal: AbortSignal): Promise<ModelReply> {
  let res: Response
  try {
    res = await fetchImpl('https://openrouter.ai/api/v1/audio/speech', {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model: m.model_id, input: speech.text, voice: speech.voice, response_format: 'mp3', provider: { data_collection: 'deny', zdr: true } }),
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new ProviderError('timeout')
    throw new ProviderError('server', 'network')
  }
  if (res.status === 429) throw new ProviderError('rate_limit')
  if (res.status >= 500) throw new ProviderError('server', String(res.status))
  if (!res.ok) {
    const why = await res.json().then((b: { error?: { message?: unknown } }) => (typeof b?.error?.message === 'string' ? b.error.message : '')).catch(() => '')
    throw new ProviderError('client', `${res.status}${why ? ` ${why.replace(/\s+/g, ' ').slice(0, 200)}` : ''}`)
  }
  if (!/^audio\//i.test(res.headers.get('content-type') ?? '')) throw new ProviderError('bad_output', 'no audio')
  const bytes = new Uint8Array(await res.arrayBuffer())
  if (!bytes.length) throw new ProviderError('bad_output', 'no audio')
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return { content: btoa(s), toolCalls: [], tokensIn: Math.ceil(speech.text.length / 4), tokensOut: 0, costUsd: (speech.text.length * m.cost_in_per_m) / 1e6 }
}

/** Speech to text on OpenRouter. A recording can hold anything a person says, so it ALWAYS goes only to providers that neither keep nor train on it, whatever the data class. */
async function openrouterTranscribe(apiKey: string, fetchImpl: typeof fetch, m: ModelRow, audio: { data: string; format: string; hint?: string }, signal: AbortSignal): Promise<ModelReply> {
  let res: Response
  try {
    res = await fetchImpl('https://openrouter.ai/api/v1/audio/transcriptions', {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      // Not every provider reads the hint, so the ones that do are asked first; any other zero-retention provider still works without it.
      body: JSON.stringify({ model: m.model_id, input_audio: { data: audio.data, format: audio.format }, language: 'en', ...(audio.hint ? { prompt: audio.hint, temperature: 0 } : {}), provider: { data_collection: 'deny', zdr: true, order: ['groq', 'together'] } }),
    })
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new ProviderError('timeout')
    throw new ProviderError('server', 'network')
  }
  if (res.status === 429) throw new ProviderError('rate_limit')
  if (res.status >= 500) throw new ProviderError('server', String(res.status))
  if (!res.ok) {
    const why = await res.json().then((b: { error?: { message?: unknown } }) => (typeof b?.error?.message === 'string' ? b.error.message : '')).catch(() => '')
    throw new ProviderError('client', `${res.status}${why ? ` ${why.replace(/\s+/g, ' ').slice(0, 200)}` : ''}`)
  }
  const j = await res.json().catch(() => null) as { text?: unknown; usage?: { seconds?: number; total_tokens?: number; cost?: number } } | null
  if (typeof j?.text !== 'string') throw new ProviderError('bad_output', 'no text')
  const tokensIn = Math.round(Math.max(Number(j.usage?.total_tokens) || 0, (Number(j.usage?.seconds) || 0) * 25))
  return { content: j.text, toolCalls: [], tokensIn, tokensOut: 0, costUsd: Number(j.usage?.cost) || 0 }
}
