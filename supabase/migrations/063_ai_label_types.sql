-- The Label maker agent: it answers which labels can be printed. (Custom label types were taken out before this reached the live database; the pilot,
-- which ran the earlier version of this file, keeps an unused label_types table.) Safe to re-run.

-- Like every new agent it arrives as a DRAFT: an admin publishes it after a passing evaluation run.
insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version) values
  ('labels', 1, 'draft', '{store,manager,admin}', '{list_label_types}', 'chat-primary', '1.1.0')
on conflict (agent, version) do nothing;
