-- Spoken answers: natural voices for talk mode, under their own alias so they can be chosen and approved like the other models. (078 is the label queue on main.)
-- All three models are on OpenRouter's zero-data-retention list (checked 2026-11-27), and every request is sent with data_collection "deny" and zdr, whatever the data class
-- (providers.ts): an answer holds sales figures. Only made-up-data rows are added here, so nothing is spoken on a real-data setup until rows for it are added and approved.
-- Speech is priced by the character: cost_in_per_m is US dollars per million characters.
alter table public.ai_models drop constraint if exists ai_models_alias_check;
alter table public.ai_models add constraint ai_models_alias_check check (alias in ('chat-primary', 'router-small', 'judge', 'embed', 'vision', 'think', 'spatial', 'transcribe', 'speak'));

insert into public.ai_models (alias, fallback_rank, provider, model_id, region, data_class, supports_tools, cost_in_per_m, cost_out_per_m, status, approved)
select * from (values
  ('speak', 1, 'openrouter', 'elevenlabs/eleven-flash-v2.5',  '', 'synthetic', false, 40::numeric, 0::numeric, 'active', true),
  ('speak', 2, 'openrouter', 'microsoft/mai-voice-2.1-flash', '', 'synthetic', false, 15::numeric, 0::numeric, 'active', true),
  ('speak', 3, 'openrouter', 'deepgram/aura-2',               '', 'synthetic', false, 30::numeric, 0::numeric, 'active', true)
) as v(alias, fallback_rank, provider, model_id, region, data_class, supports_tools, cost_in_per_m, cost_out_per_m, status, approved)
where not exists (select 1 from public.ai_models m where m.alias = 'speak');
