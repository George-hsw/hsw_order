-- Starting rows for the AI control plane. Safe to re-run. Config only, no keys.
-- NVIDIA model ids are set when the free-tier model is chosen (they change), so those rows start as drafts with a placeholder.
-- The local Ollama rows are real: they are the models installed on the build machine, approved for synthetic data only. 'approved' here
-- stands in for a passing golden-set run during the free phase; it must be earned again for each paid model.

insert into public.ai_models (alias, fallback_rank, provider, model_id, data_class, supports_tools, status, approved) values
  ('chat-primary', 1, 'nvidia', 'SET_ME', 'synthetic', true,  'draft', true),
  ('chat-primary', 2, 'ollama', 'qwen3:8b', 'synthetic', true,  'active', true),
  ('router-small', 1, 'nvidia', 'SET_ME', 'synthetic', false, 'draft', true),
  ('router-small', 2, 'ollama', 'qwen3:8b', 'synthetic', false, 'active', true),
  ('judge',        1, 'nvidia', 'SET_ME', 'synthetic', false, 'draft', true),
  ('embed',        1, 'ollama', 'nomic-embed-text', 'synthetic', false, 'active', true)
on conflict (alias, fallback_rank) do nothing;

-- Roles: store, manager, area, ops, admin. Analytics is admin only because usage events (app_events) can only be read by an admin. Quotes stays a draft until its meaning is confirmed, Ops until its manual search exists, and Analytics until its tools are wired in.
insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version) values
  ('sales',     1, 'active', '{store,manager,area,ops,admin}', '{get_sales_report,avg_sales,get_item_sales}', 'chat-primary', '1.0.0'),
  ('orders',    1, 'active', '{store,manager,area,ops,admin}', '{get_orders,get_stock}',                      'chat-primary', '1.0.0'),
  ('ops',       1, 'draft' , '{store,manager,area,ops,admin}', '{latest_manual,latest_update}',               'chat-primary', '1.0.0'),
  ('quotes',    1, 'draft',  '{manager,area,ops,admin}',       '{}',                                          'chat-primary', '1.0.0'),
  ('analytics', 1, 'draft',  '{admin}',                    '{flagged_logins,analytics_by_store}',         'chat-primary', '1.0.0')
on conflict (agent, version) do nothing;
