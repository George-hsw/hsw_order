-- The Sales analyst and the Quote supporter: new agent versions. Additive and safe to re-run.
--
-- Both arrive as DRAFTS. Since migration 059 an agent version cannot go live without a passing evaluation run, and a version that has been
-- live cannot be edited in place, so these are new versions (sales 2, quotes 2) that an admin publishes after the golden set and red-team
-- have been run and recorded (see ai/RUNBOOK.md, "Changing a prompt or a model"). Until then everyone keeps the live versions, and nobody is
-- affected by this migration.
--
--  sales 2   the analyst: sales 1's three tools plus compare_weeks, sales_trend and item_movers (every comparison worked out by code). Prompt 1.2.0.
--  quotes 2  the supporter: find_quotes, get_quote, quote_summary and check_quote_stock (lookups only; it promises nothing). Prompt 1.2.0.
--            Open to people who work in a store (anyone who can see that store's documents) and admins. An area manager or an operations-only
--            person cannot read quotes in the app, so they are not given this agent either.
insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version) values
  ('sales',  2, 'draft', '{store,manager,area,ops,admin}', '{get_sales_report,avg_sales,get_item_sales,compare_weeks,sales_trend,item_movers}', 'chat-primary', '1.2.0'),
  ('quotes', 2, 'draft', '{store,manager,admin}',          '{find_quotes,get_quote,quote_summary,check_quote_stock}',                            'chat-primary', '1.2.0')
on conflict (agent, version) do nothing;
