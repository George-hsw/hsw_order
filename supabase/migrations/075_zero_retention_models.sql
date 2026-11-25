-- Real-data rows must be models that OpenRouter can serve from a zero-data-retention endpoint, because every real-data request is sent with provider.zdr = true
-- (providers.ts). Live test on the pilot, 2026-11-25: google/gemini-2.5-flash-lite answered "404 No endpoints found matching your data policy (Zero data retention)",
-- and OpenRouter's public list of zero-retention endpoints (https://openrouter.ai/api/v1/endpoints/zdr) has no endpoint for gemini-2.5-flash-lite, -flash or -pro.
-- So those rows could never have answered with real data. They are replaced by models that are on that list, with the prices the list shows (dollars per million tokens).
-- The list changes when providers change their policies: re-check it before relying on a row (ai/RUNBOOK.md).
--
--   alias         was (real row)                 now                                      zero-retention providers on the list         in / out
--   router-small  google/gemini-2.5-flash-lite   nvidia/nemotron-3.5-lightning            CoreWeave, DeepInfra, Fireworks, ...         0.05 / 0.20
--   chat-primary  google/gemini-2.5-flash-lite   openai/gpt-6-luna                        Azure                                        0.10 / 0.50
--   vision        google/gemini-2.5-flash        nvidia/nemotron-3.5-super-vl             BaseTen, CoreWeave, Crusoe, DeepInfra, ...   0.10 / 0.40
--   spatial 1     google/gemini-2.5-flash        google/gemini-3.5-flash                  Google                                       0.75 / 4.50
--   spatial 2     google/gemini-2.5-pro          google/gemini-3.1-pro-preview            Google                                       1.00 / 6.00
-- Unchanged because they are already on the list: think rank 2 anthropic/claude-sonnet-5.5 (Bedrock, Google), judge anthropic/claude-haiku-5.5 (Bedrock, Google).
--
-- The new rows start NOT approved. A row that is not approved is never used for real data (gateway.ts), so nothing changes until an admin approves each one on purpose
-- after reading its OpenRouter page. The Google endpoints can be "safety retention" ones, which keep some prompts for abuse review; the OpenRouter account setting
-- "ZDR only" excludes them, and then those rows fail closed instead.

update public.ai_models set model_id = 'nvidia/nemotron-3.5-lightning',      cost_in_per_m = 0.05, cost_out_per_m = 0.20, approved = false where alias = 'router-small' and provider = 'openrouter' and model_id = 'google/gemini-2.5-flash-lite';
update public.ai_models set model_id = 'openai/gpt-6-luna',                  cost_in_per_m = 0.10, cost_out_per_m = 0.50, approved = false where alias = 'chat-primary' and provider = 'openrouter' and model_id = 'google/gemini-2.5-flash-lite';
update public.ai_models set model_id = 'nvidia/nemotron-3.5-super-vl',       cost_in_per_m = 0.10, cost_out_per_m = 0.40, approved = false where alias = 'vision'       and provider = 'openrouter' and model_id = 'google/gemini-2.5-flash' and data_class = 'real';
update public.ai_models set model_id = 'google/gemini-3.5-flash',            cost_in_per_m = 0.75, cost_out_per_m = 4.50, approved = false where alias = 'spatial'      and provider = 'openrouter' and model_id = 'google/gemini-2.5-flash';
update public.ai_models set model_id = 'google/gemini-3.1-pro-preview',      cost_in_per_m = 1.00, cost_out_per_m = 6.00, approved = false where alias = 'spatial'      and provider = 'openrouter' and model_id = 'google/gemini-2.5-pro';
