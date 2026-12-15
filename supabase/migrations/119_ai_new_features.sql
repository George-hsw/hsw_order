-- George learns the newer screens. Two agents get a next version, as DRAFTS: since migration 059 a version goes live only with a passing
-- evaluation run on record, so nobody's answers change until an admin publishes it (ai/RUNBOOK.md, "Changing a prompt or a model").
--
--  labels  + labels_waiting  the labels waiting to print at the store: price updates sent by operations (118), the labels list, each
--                            label type, and how many are the store's own items (114). Read under label_queue's own row rules (078).
--          + label_help      how the Labels screen works, in fixed words: adding your own item, price update labels. Reads no data.
--          prompt 1.2.0
--  quotes  + quote_help      how the invoice screens work, in fixed words: the customer reference, the remittance line, finding customer
--                            orders by supplier. Reads no data.
--          prompt 1.3.0      find_quotes can also filter by supplier number, and get_quote gives an invoice's customer reference. Both are
--                            tools the live version already has, so those two reach people as soon as the functions are deployed.
-- Roles, model and limits are carried over from the live version. Safe to re-run.
insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version, limits)
select a.agent, (select max(version) + 1 from public.ai_agents where agent = 'labels'), 'draft', a.allowed_roles,
       array(select distinct unnest(a.allowed_tools || array['labels_waiting', 'label_help'])), a.model_alias, '1.2.0', a.limits
  from public.ai_agents a
 where a.agent = 'labels' and a.status = 'active'
   and not exists (select 1 from public.ai_agents x where x.agent = 'labels' and 'labels_waiting' = any (x.allowed_tools));

insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version, limits)
select a.agent, (select max(version) + 1 from public.ai_agents where agent = 'quotes'), 'draft', a.allowed_roles,
       array(select distinct unnest(a.allowed_tools || array['quote_help'])), a.model_alias, '1.3.0', a.limits
  from public.ai_agents a
 where a.agent = 'quotes' and a.status = 'active'
   and not exists (select 1 from public.ai_agents x where x.agent = 'quotes' and 'quote_help' = any (x.allowed_tools));
