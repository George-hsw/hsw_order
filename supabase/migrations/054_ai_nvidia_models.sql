-- Picks the NVIDIA free-tier models (chosen 2026-11-24 by trying each with the project's key; the catalogue changes, so re-check before a pilot).
-- Free tier: synthetic data only. Safe to re-run. Config only, no keys.
--  chat-primary  nemotron-3.5-lightning-30b-a3b  fast (about 1 s) once its thinking is switched off in the request
--  router-small  nemotron-3.5-bolt-e4b           small and fast
--  judge         minimax-m3.1-flash              a different model family from the chat model, so it does not share its blind spots; slow (about 10 s), fine for a background job
--  vision        nemotron-3.5-super-vl-120b-a12b reads photos
update public.ai_models set model_id = 'nvidia/nemotron-3.5-lightning-30b-a3b', status = 'active', supports_tools = true  where alias = 'chat-primary' and fallback_rank = 1 and provider = 'nvidia';
update public.ai_models set model_id = 'nvidia/nemotron-3.5-bolt-e4b',          status = 'active'                           where alias = 'router-small' and fallback_rank = 1 and provider = 'nvidia';
update public.ai_models set model_id = 'minimaxai/minimax-m3.1-flash',          status = 'active'                           where alias = 'judge'        and fallback_rank = 1 and provider = 'nvidia';
update public.ai_models set model_id = 'nvidia/nemotron-3.5-super-vl-120b-a12b', status = 'active'                          where alias = 'vision'       and fallback_rank = 1 and provider = 'nvidia';
