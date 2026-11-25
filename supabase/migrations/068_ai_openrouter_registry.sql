-- The model registry on OpenRouter: a different model for each kind of work, cheap ones for easy jobs and stronger ones for hard jobs, a vision model for photos and
-- label reading, and a spatial model for measuring from the camera. Model ids were checked against OpenRouter's public catalogue on 2026-11-25. Config only, no keys:
-- the key lives in the OPENROUTER_API_KEY function secret, and these rows do nothing until it is set (a row whose provider has no key is skipped).
--
-- How a question picks a model: the agent registry (ai_agents.model_alias) says which kind of work an agent does; the question's tier (tier.ts) moves a hard
-- "why / compare / what should I do" question to the `think` alias. Each alias is a chain tried in rank order, and when a question is about REAL data the chain is cut
-- down to the rows marked data_class = 'real'. A free model may log or train on what it is sent, so it can never be marked real (the check below).
--
--   alias         kind of work                          rank 1 (synthetic or free)                      rank 2 (paid, may see real data)
--   router-small  picking a tool, cheap background     nvidia/nemotron-3.5-lightning:free              google/gemini-2.5-flash-lite
--   chat-primary  everyday answers                     nvidia/nemotron-3-ultra-550b-a55b:free          google/gemini-2.5-flash-lite
--   think         reasoning and comparing               deepseek/deepseek-v4.1-flash                    anthropic/claude-sonnet-5.5
--   vision        reading a photo or a label (OCR)      nvidia/nemotron-3.5-super-vl:free               google/gemini-2.5-flash
--   spatial       measuring a space from the camera     google/gemini-2.5-flash (real)                  google/gemini-2.5-pro
--   judge         grading answers in the background     anthropic/claude-haiku-5.5 (real, a different family from the answering models)
-- The NVIDIA-direct and Ollama rows stay as later fallbacks (development and a backup route).
-- Prices are dollars per million tokens from the catalogue.

alter table public.ai_models drop constraint if exists ai_models_alias_check;
alter table public.ai_models add constraint ai_models_alias_check check (alias in ('chat-primary', 'router-small', 'judge', 'embed', 'vision', 'think', 'spatial'));
alter table public.ai_agents drop constraint if exists ai_agents_model_alias_check;
alter table public.ai_agents add constraint ai_agents_model_alias_check check (model_alias in ('chat-primary', 'router-small', 'judge', 'embed', 'vision', 'think', 'spatial'));

-- A model whose name ends in :free is a free endpoint, which may log and train on prompts: it can never be approved for real data.
alter table public.ai_models drop constraint if exists ai_models_free_is_synthetic;
alter table public.ai_models add constraint ai_models_free_is_synthetic check (not (model_id like '%:free' and data_class = 'real'));

do $$
begin
  if exists (select 1 from public.ai_models where provider = 'openrouter') then return; end if; -- already applied: do not shift the ranks twice
  -- make room at the front of each chain: the direct NVIDIA and Ollama rows move down two places
  update public.ai_models set fallback_rank = fallback_rank + 2 where alias in ('chat-primary', 'router-small', 'think', 'vision', 'judge') and provider in ('nvidia', 'ollama');
  insert into public.ai_models (alias, fallback_rank, provider, model_id, region, data_class, supports_tools, cost_in_per_m, cost_out_per_m, status, approved) values
    ('router-small', 1, 'openrouter', 'nvidia/nemotron-3.5-lightning:free',         '', 'synthetic', false, 0,    0,     'active', true),
    ('router-small', 2, 'openrouter', 'google/gemini-2.5-flash-lite',               '', 'real',      false, 0.10, 0.40,  'active', true),
    ('chat-primary', 1, 'openrouter', 'nvidia/nemotron-3-ultra-550b-a55b:free',     '', 'synthetic', true,  0,    0,     'active', true),
    ('chat-primary', 2, 'openrouter', 'google/gemini-2.5-flash-lite',               '', 'real',      true,  0.10, 0.40,  'active', true),
    ('think',        1, 'openrouter', 'deepseek/deepseek-v4.1-flash',               '', 'synthetic', false, 0.14, 0.42,  'active', true),
    ('think',        2, 'openrouter', 'anthropic/claude-sonnet-5.5',                '', 'real',      false, 2.00, 10.00, 'active', true),
    ('vision',       1, 'openrouter', 'nvidia/nemotron-3.5-super-vl:free',          '', 'synthetic', false, 0,    0,     'active', true),
    ('vision',       2, 'openrouter', 'google/gemini-2.5-flash',                    '', 'real',      false, 0.30, 2.50,  'active', true),
    ('spatial',      1, 'openrouter', 'google/gemini-2.5-flash',                    '', 'real',      false, 0.30, 2.50,  'active', true),
    ('spatial',      2, 'openrouter', 'google/gemini-2.5-pro',                      '', 'real',      false, 1.25, 10.00, 'active', true),
    ('judge',        1, 'openrouter', 'anthropic/claude-haiku-5.5',                 '', 'real',      false, 0.10, 0.50,  'active', true);
end $$;
