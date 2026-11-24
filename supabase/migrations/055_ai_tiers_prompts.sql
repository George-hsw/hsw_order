-- Model tiers and prompt version 1.1.0. Additive. Safe to re-run. Config only, no keys.
--  think = the reasoning tier, used for questions that ask why / compare / what should I do (see tier.ts). Free tier: synthetic data only.
alter table public.ai_models drop constraint if exists ai_models_alias_check;
alter table public.ai_models add constraint ai_models_alias_check check (alias in ('chat-primary', 'router-small', 'judge', 'embed', 'vision', 'think'));

insert into public.ai_models (alias, fallback_rank, provider, model_id, data_class, supports_tools, status, approved) values
  ('think', 1, 'nvidia', 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning', 'synthetic', false, 'active', true),
  ('think', 2, 'ollama', 'qwen3:8b', 'synthetic', false, 'active', true)
on conflict (alias, fallback_rank) do nothing;

-- Prompts written to ai/prompts/STANDARD.md. The golden set must pass for the new version before it is published anywhere real.
update public.ai_agents set prompt_version = '1.1.0' where prompt_version = '1.0.0';
