-- The owner approved Claude Haiku 5.5 for George's chat on real data on 2026-12-21, after trying it by hand on made-up data (local test, OpenRouter).
-- On 2026-12-18 it was on OpenRouter's zero-data-retention list (Google and Amazon Bedrock), with tools and structured output, at US$0.10 / $0.50 per
-- million tokens in / out. Every request is sent with data_collection "deny" and zdr (providers.ts), so a provider that keeps data cannot be used.
-- Figures in George's answers are still checked against the data by code, whichever model writes them.
--
-- chat-primary: the free NVIDIA model at rank 1 (made-up data only, so never used on live) is replaced by Haiku. Real data then goes
--   Haiku -> GPT-6 Luna (rank 2, approved in 085) -> the rest as before.
-- router-small: the free NVIDIA model at rank 1 (made-up data only) becomes the paid Nemotron 3.5 Lightning, and rank 2 (that same paid model,
--   approved in 085) becomes Haiku: real data goes Lightning -> Haiku -> the rest as before.
-- Only rows still exactly as the earlier migrations left them are changed. Undo: put the old model_id, data_class and prices back on these rows.
update public.ai_models
   set model_id = 'anthropic/claude-haiku-5.5', data_class = 'real', approved = true, status = 'active', supports_tools = true, cost_in_per_m = 0.10, cost_out_per_m = 0.50
 where alias = 'chat-primary' and fallback_rank = 1 and provider = 'openrouter' and model_id = 'nvidia/nemotron-3-ultra-550b-a55b:free';

update public.ai_models
   set model_id = 'nvidia/nemotron-3.5-lightning', data_class = 'real', approved = true, status = 'active', cost_in_per_m = 0.03, cost_out_per_m = 0.15
 where alias = 'router-small' and fallback_rank = 1 and provider = 'openrouter' and model_id = 'nvidia/nemotron-3.5-lightning:free'
   and exists (select 1 from public.ai_models where alias = 'router-small' and fallback_rank = 2 and provider = 'openrouter' and model_id = 'nvidia/nemotron-3.5-lightning');

update public.ai_models
   set model_id = 'anthropic/claude-haiku-5.5', data_class = 'real', approved = true, status = 'active', cost_in_per_m = 0.10, cost_out_per_m = 0.50
 where alias = 'router-small' and fallback_rank = 2 and provider = 'openrouter' and model_id = 'nvidia/nemotron-3.5-lightning'
   and exists (select 1 from public.ai_models where alias = 'router-small' and fallback_rank = 1 and model_id = 'nvidia/nemotron-3.5-lightning');

-- Says plainly in the deploy log if live was not as expected, so the switch is not silently skipped.
do $$ begin
  if not exists (select 1 from public.ai_models where alias = 'chat-primary' and fallback_rank = 1 and model_id = 'anthropic/claude-haiku-5.5') then
    raise notice '134: chat-primary rank 1 was not the expected free model; Haiku NOT switched on for chat';
  end if;
  if not exists (select 1 from public.ai_models where alias = 'router-small' and fallback_rank = 2 and model_id = 'anthropic/claude-haiku-5.5') then
    raise notice '134: router-small was not as expected; routing NOT changed';
  end if;
end $$;
