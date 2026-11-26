-- Voice questions: a speech-to-text model, under its own alias so it can be chosen and approved like the others.
-- Both models are on OpenRouter's zero-data-retention list (checked 2026-11-26), and every recording is sent with data_collection "deny" and zdr, whatever the data class
-- (providers.ts): a voice can hold anything. The real-data row starts unapproved, so an admin approves it on purpose. Speech models are priced by the second,
-- not per token, so the cost columns are zero; the cost the provider reports is written to the audit record for each recording.
alter table public.ai_models drop constraint if exists ai_models_alias_check;
alter table public.ai_models add constraint ai_models_alias_check check (alias in ('chat-primary', 'router-small', 'judge', 'embed', 'vision', 'think', 'spatial', 'transcribe'));

insert into public.ai_models (alias, fallback_rank, provider, model_id, region, data_class, supports_tools, cost_in_per_m, cost_out_per_m, status, approved)
select * from (values
  ('transcribe', 1, 'openrouter', 'openai/whisper-large-v3-turbo', '', 'synthetic', false, 0::numeric, 0::numeric, 'active', true),
  ('transcribe', 2, 'openrouter', 'openai/whisper-large-v3',       '', 'real',      false, 0::numeric, 0::numeric, 'active', false)
) as v(alias, fallback_rank, provider, model_id, region, data_class, supports_tools, cost_in_per_m, cost_out_per_m, status, approved)
where not exists (select 1 from public.ai_models m where m.alias = 'transcribe');
