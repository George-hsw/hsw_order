-- Space fit and photo search. Additive.
--
-- ai_item_sizes: the box size of an item (millimetres) for "will it fit" estimates. The catalogue holds no dimensions today, so an admin
--   loads them here (from the product data). Everyone the assistant is on for may read; only an admin writes.
-- The 'space' agent and the 'vision' model alias are added to the allowed lists. The vision model row is a draft until a model is chosen and
--   passes the golden set; photos are described by it and never stored.
-- find_items joins the Orders agent so a described photo can be matched to catalogue items.

alter table public.ai_models drop constraint if exists ai_models_alias_check;
alter table public.ai_models add constraint ai_models_alias_check check (alias in ('chat-primary', 'router-small', 'judge', 'embed', 'vision'));
alter table public.ai_agents drop constraint if exists ai_agents_agent_check;
alter table public.ai_agents add constraint ai_agents_agent_check check (agent in ('sales', 'orders', 'ops', 'quotes', 'analytics', 'space'));

create table if not exists public.ai_item_sizes (
  item_code   text primary key,
  width_mm    int not null check (width_mm between 1 and 20000),
  depth_mm    int not null check (depth_mm between 1 and 20000),
  height_mm   int not null check (height_mm between 1 and 20000),
  stackable   boolean not null default false,
  source      text not null default '' check (char_length(source) <= 120),
  updated_at  timestamptz not null default now()
);
alter table public.ai_item_sizes enable row level security;
grant select, insert, update, delete on public.ai_item_sizes to authenticated;
create policy ai_item_sizes_read on public.ai_item_sizes for select to authenticated using (public.ai_ok());
create policy ai_item_sizes_admin on public.ai_item_sizes for all to authenticated using (public.is_admin()) with check (public.is_admin());

insert into public.ai_models (alias, fallback_rank, provider, model_id, data_class, supports_tools, status, approved) values
  ('vision', 1, 'nvidia', 'SET_ME', 'synthetic', false, 'draft', true)
on conflict do nothing;

insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version) values
  ('space', 1, 'active', '{store,manager,area,ops,admin}', '{check_space,find_items}', 'chat-primary', '1.0.0')
on conflict do nothing;

update public.ai_agents set allowed_tools = array(select distinct unnest(allowed_tools || '{find_items}'))
  where agent = 'orders' and version = 1 and not ('find_items' = any(allowed_tools));
