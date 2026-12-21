-- The model registry exactly as the repository migrations define it (read from a freshly built test database, 2026-12-18).
-- LOCAL TEST DATABASE ONLY (hsw_rebuild_pg). Applied by ai/tests/ui/try-george.sh --models <name>. Never run against a real project.
begin;
delete from public.ai_models;
insert into public.ai_models (alias, fallback_rank, provider, model_id, data_class, approved, status, supports_tools, cost_in_per_m, cost_out_per_m, region) values
  ('chat-primary', 1, 'openrouter', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'synthetic', true, 'active', true, 0, 0, ''),
  ('chat-primary', 2, 'openrouter', 'openai/gpt-6-luna', 'real', true, 'active', true, 0.1, 0.5, ''),
  ('chat-primary', 3, 'nvidia', 'nvidia/nemotron-3.5-lightning-30b-a3b', 'synthetic', true, 'active', true, 0, 0, ''),
  ('chat-primary', 4, 'ollama', 'qwen3:8b', 'synthetic', true, 'active', true, 0, 0, ''),
  ('embed', 1, 'ollama', 'nomic-embed-text', 'synthetic', true, 'active', false, 0, 0, ''),
  ('embed', 2, 'supabase', 'gte-small', 'real', true, 'active', false, 0, 0, ''),
  ('judge', 1, 'openrouter', 'anthropic/claude-haiku-5.5', 'real', true, 'active', false, 0.1, 0.5, ''),
  ('judge', 3, 'nvidia', 'minimaxai/minimax-m3.1-flash', 'synthetic', true, 'active', false, 0, 0, ''),
  ('router-small', 1, 'openrouter', 'nvidia/nemotron-3.5-lightning:free', 'synthetic', true, 'active', false, 0, 0, ''),
  ('router-small', 2, 'openrouter', 'nvidia/nemotron-3.5-lightning', 'real', true, 'active', false, 0.05, 0.2, ''),
  ('router-small', 3, 'nvidia', 'nvidia/nemotron-3.5-bolt-e4b', 'synthetic', true, 'active', false, 0, 0, ''),
  ('router-small', 4, 'ollama', 'qwen3:8b', 'synthetic', true, 'active', false, 0, 0, ''),
  ('spatial', 1, 'openrouter', 'google/gemini-3.5-flash', 'real', false, 'active', false, 0.75, 4.5, ''),
  ('spatial', 2, 'openrouter', 'google/gemini-3.1-pro-preview', 'real', false, 'active', false, 1, 6, ''),
  ('speak', 1, 'openrouter', 'elevenlabs/eleven-flash-v2.5', 'real', true, 'active', false, 40, 0, ''),
  ('speak', 2, 'openrouter', 'microsoft/mai-voice-2.1-flash', 'real', true, 'active', false, 15, 0, ''),
  ('speak', 3, 'openrouter', 'deepgram/aura-2', 'real', true, 'active', false, 30, 0, ''),
  ('think', 1, 'openrouter', 'deepseek/deepseek-v4.1-flash', 'synthetic', true, 'active', false, 0.14, 0.42, ''),
  ('think', 2, 'openrouter', 'anthropic/claude-sonnet-5.5', 'real', true, 'active', false, 2, 10, ''),
  ('think', 3, 'nvidia', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', 'synthetic', true, 'active', false, 0, 0, ''),
  ('think', 4, 'ollama', 'qwen3:8b', 'synthetic', true, 'active', false, 0, 0, ''),
  ('transcribe', 1, 'openrouter', 'openai/whisper-large-v3-turbo', 'synthetic', true, 'active', false, 0, 0, ''),
  ('transcribe', 2, 'openrouter', 'openai/whisper-large-v3', 'real', true, 'active', false, 0, 0, ''),
  ('vision', 1, 'openrouter', 'nvidia/nemotron-3.5-super-vl:free', 'synthetic', true, 'active', false, 0, 0, ''),
  ('vision', 2, 'openrouter', 'nvidia/nemotron-3.5-super-vl', 'real', false, 'active', false, 0.1, 0.4, ''),
  ('vision', 3, 'nvidia', 'nvidia/nemotron-3.5-super-vl-120b-a12b', 'synthetic', true, 'active', false, 0, 0, '');
commit;
