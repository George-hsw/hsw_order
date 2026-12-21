# V10.1 — Model configuration, as the repository defines it

**Read this first:** everything below is the **repository default** (the migrations and code that would be deployed). It is **not** a verified description of the live system. The Supabase project reachable from this machine is not the live project (it stops at an old migration and holds test items), and no key or live registry was read. Whatever the live `ai_models`, `ai_agents` and `ai_settings` rows say right now is **UNVERIFIED**. To verify: read those three tables on the live project (Supabase dashboard SQL editor, as a person) and compare with the table below.

The rows below were read from the disposable scratch database, which is built from the migrations (so it equals the repository default).

## Model aliases, in fallback order

| Alias | Rank | Provider | Exact model id | Data class | Approved | $/M tokens in / out | Tools |
|---|---|---|---|---|---|---|---|
| chat-primary | 1 | openrouter | nvidia/nemotron-3-ultra-550b-a55b:free | synthetic | yes | 0 / 0 | yes |
| chat-primary | 2 | openrouter | openai/gpt-6-luna | real | yes | 0.10 / 0.50 | yes |
| chat-primary | 3 | nvidia | nvidia/nemotron-3.5-lightning-30b-a3b | synthetic | yes | 0 / 0 | yes |
| chat-primary | 4 | ollama | qwen3:8b | synthetic | yes | 0 / 0 | yes |
| router-small | 1–4 | openrouter / nvidia / ollama | nvidia/nemotron-3.5-lightning:free, nvidia/nemotron-3.5-lightning (real, 0.05 / 0.20), nvidia/nemotron-3.5-bolt-e4b, qwen3:8b | mixed | yes | | no |
| think | 1–4 | openrouter / nvidia / ollama | deepseek/deepseek-v4.1-flash (0.14 / 0.42), anthropic/claude-sonnet-5.5 (real, 2.00 / 10.00), nvidia/nemotron-3-nano-omni-30b-a3b-reasoning, qwen3:8b | mixed | yes | | no |
| judge | 1, 3 | openrouter / nvidia | anthropic/claude-haiku-5.5 (real, 0.10 / 0.50), minimaxai/minimax-m3.1-flash | mixed | yes | | no |
| embed | 1–2 | ollama / supabase | nomic-embed-text, gte-small | mixed | yes | 0 / 0 | no |
| vision | 1–3 | openrouter / nvidia | nvidia/nemotron-3.5-super-vl (:free, paid), nvidia/nemotron-3.5-super-vl-120b-a12b | mixed | the paid row is **not** approved | | no |
| spatial | 1–2 | openrouter | google/gemini-3.5-flash, google/gemini-3.1-pro-preview | real | **not approved** | | no |
| transcribe | 1–2 | openrouter | openai/whisper-large-v3-turbo, openai/whisper-large-v3 | mixed | yes | | no |
| speak | 1–3 | openrouter | elevenlabs/eleven-flash-v2.5, microsoft/mai-voice-2.1-flash, deepgram/aura-2 | real | yes | | no |

Selection (`gateway.ts chainFor`): active rows only; real-data rows are used only when `AI_DATA_CLASS=real`; ordered by rank; only rank 1 or an approved row is eligible. A failed or timed-out call falls to the next rank (recorded as a fallback, not hidden).

Prices are the registry's own figures. They are **not verified against any provider's current price list**. Do not treat them as a quote.

## What the code sends (providers.ts)

| Setting | Value |
|---|---|
| Adapter | OpenAI-compatible chat completions for OpenRouter, NVIDIA and Ollama (`/v1/chat/completions`); separate adapters for transcription, speech, embeddings |
| Temperature | 0 for every chat call |
| Max tokens | default 800; per use: router 20, follow-up 80, plan 60, rerank 100, judge 800, semantic planner 700 |
| Tool calling | used by the chat agents and by the semantic planner (`submit_business_request`); only rows with `supports_tools = true` are offered tools |
| Structured output | the semantic planner is a forced tool call with a JSON schema, validated by code (one bounded repair, then fall back to rules) |
| Reasoning | switched **off** for every alias except `think` (Ollama `reasoning_effort: none` for qwen3, deepseek-r1, gpt-oss, magistral; NVIDIA `enable_thinking:false`; OpenRouter `reasoning.enabled:false`) |
| Real-data privacy | OpenRouter rows for real data send `provider: {data_collection: 'deny', zdr: true}` |
| Timeouts | `AI_MODEL_TIMEOUT_MS`, default 15 s chat, 20 s search/think/vision, 30 s audio and measure; agent deadline 30 s, 6 tool calls, 10 s per tool |
| Token caps | request 4,000; per person per day 200,000; per store per month 5,000,000; all stores per month 50,000,000 (`DEFAULT_CAPS`) |
| Environment | `OPENROUTER_API_KEY`, `NVIDIA_API_KEY`, `OLLAMA_URL`, `AI_DATA_CLASS`, `AI_MODEL_TIMEOUT_MS` — values are never read by the evaluation harness from any file |

## Planner configuration

Read per request from `ai_settings.planner` (`A`, `B` or `C`); if unset, from `ai_settings.understand` (on → B, off → A).

| Mode | What runs | Model calls (measured, scripted model, same question) |
|---|---|---|
| A | rules and typed planning | 2 model calls (question tidy-up and wording), 0 structured-planner calls |
| B | A plus the model-first "understand" step | 3 model calls, 0 structured-planner calls |
| C | the model writes a validated `BusinessRequest`; code resolves it to typed operations; a request that fails validation (after one repair) falls back to A | 1 structured-planner call, 0 other calls on that question |

Proof they differ and that the model's plan is not silently replaced: `rebuild.e2e.test.ts`, "the three planner modes genuinely differ …" (call counts above) and the five mode-C tests (a model-written plan runs as written; an invented code, store or budget is rejected and never run; a failed plan falls back and is recorded in the trace as `planner_fallback`). With the **mock** model these show plumbing only; whether a real model plans well is **not measured**.

## Agent registrations

Intended release configuration is derived from the application (`catalogue.ts USE_CASES`: tool → agent) and reached through the real release gate by `ai/eval/release-agents.ts`. In the scratch database the active agents are `sales` v4 (12 tools), `orders` v4 (10), `planner` (3), `analytics` (2), `ops` (2), `space` (2). The **live** registrations are **UNVERIFIED**; the next live check is `npx tsx ai/eval/release-agents.ts --check` pointed at a disposable copy, or reading `ai_agents` on the live project.

## Cost controls

- Default maximum authorised paid spend: **$0** (`AI_AUDIT/EVIDENCE/spend-ledger.json`, `npx tsx ai/eval/ledger.ts status`).
- One cumulative ledger across all models, planner modes, retries and runs. A hosted run reserves its own cap before it makes any call and is refused unless the unreserved authorised money covers it; it settles to the real spend when it ends.
- Only a person raises the authorisation, with `ledger.ts approve … --yes-i-authorise-paid-spending`. The assistant never runs that command.
- A hosted run also needs every per-run cap (`--max-usd --max-model-calls --max-questions --max-tokens-in --max-tokens-out --max-minutes`), one request at a time, at most 2 retries, each retry counted.
- Estimates come from `--dry-run` using the prices you pass and **assumed** token sizes (3 calls per turn, 1,500 tokens in and 150 out per call); they are bounds, not measurements.
