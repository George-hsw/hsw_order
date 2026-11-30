-- The owner approved these for real data on 2026-11-30. All were on OpenRouter's zero-data-retention list that day, and every request is sent
-- with data_collection "deny" and zdr (providers.ts), so a provider that keeps data cannot be used. The two text models had not been measured
-- on real figures when approved: figures in George's answers are checked against the data by code whichever model writes them.
update public.ai_models set approved = true
 where provider = 'openrouter' and data_class = 'real'
   and (alias, model_id) in (('router-small', 'nvidia/nemotron-3.5-lightning'), ('chat-primary', 'openai/gpt-6-luna'), ('transcribe', 'openai/whisper-large-v3'));

-- The spoken-answer voices were added for made-up data only (079), so on real data George had no voice to use.
update public.ai_models set data_class = 'real' where alias = 'speak' and provider = 'openrouter';
