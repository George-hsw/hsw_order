-- Order supporter: local knowledge the people who run the stores write down, and the drafts Alex prepares. Additive. Safe to re-run.
--
-- ai_store_context: tags for a store ("beach", "picnic spot", "school", "tourist"). Written by admin or operations, read by that store's people.
-- ai_item_themes: which items belong to a theme ("beach"), matched by a whole category or division, or by single item code, so no one tags thousands of items.
-- ai_order_rules: "stores tagged beach order 30% more beach items from November to February". Plain rules with limits; the numbers are worked out by code.
-- ai_drafts: what Alex proposed (an order draft), and what the person did with it. Nothing is ordered by Alex: a person taps Add, which uses the
--            order screen's own open_order and save_line functions, so every existing check and audit row applies.

create table if not exists public.ai_store_context (
  store_id   uuid primary key references public.stores (id) on delete cascade,
  tags       text[] not null default '{}' check (cardinality(tags) <= 20),
  note       text not null default '' check (char_length(note) <= 500),
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_item_themes (
  id          bigint generated always as identity primary key,
  match_kind  text not null check (match_kind in ('item', 'category', 'division')),
  match_value text not null check (char_length(match_value) between 1 and 80),
  theme       text not null check (char_length(theme) between 1 and 40),
  unique (match_kind, match_value, theme)
);

create table if not exists public.ai_order_rules (
  id             uuid primary key default gen_random_uuid(),
  store_id       uuid references public.stores (id) on delete cascade, -- null: every store
  name           text not null check (char_length(name) between 1 and 80),
  store_tag      text not null default '' check (char_length(store_tag) <= 40),
  theme          text not null default '' check (char_length(theme) <= 40),
  boost_pct      int  not null check (boost_pct between -50 and 100 and boost_pct <> 0),
  months         int[] not null default '{}' check (months <@ array[1,2,3,4,5,6,7,8,9,10,11,12]),
  min_sold_weeks int  not null default 0 check (min_sold_weeks between 0 and 13),
  active         boolean not null default true,
  updated_by     text,
  updated_at     timestamptz not null default now(),
  check (store_tag <> '' or theme <> '' or min_sold_weeks > 0) -- a rule must say who it is about
);

create table if not exists public.ai_drafts (
  id         uuid primary key default gen_random_uuid(),
  store_id   uuid not null references public.stores (id) on delete cascade,
  kind       text not null check (kind in ('order')),
  payload    jsonb not null check (pg_column_size(payload) <= 100000),
  status     text not null default 'draft' check (status in ('draft', 'applied', 'discarded')),
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create index if not exists ai_drafts_store_idx on public.ai_drafts (store_id, created_at desc);

alter table public.ai_store_context enable row level security;
alter table public.ai_item_themes   enable row level security;
alter table public.ai_order_rules   enable row level security;
alter table public.ai_drafts        enable row level security;

-- Who may write the local knowledge: admin and operations. Who reads: anyone the assistant is on for, for their own stores.
drop policy if exists ai_store_context_select on public.ai_store_context;
create policy ai_store_context_select on public.ai_store_context for select using (public.ai_ok() and (public.is_admin() or store_id in (select public.my_store_ids())));
drop policy if exists ai_store_context_write on public.ai_store_context;
create policy ai_store_context_write on public.ai_store_context for all using (public.is_admin() or public.is_operations()) with check (public.is_admin() or public.is_operations());

drop policy if exists ai_item_themes_select on public.ai_item_themes;
create policy ai_item_themes_select on public.ai_item_themes for select using (public.ai_ok());
drop policy if exists ai_item_themes_write on public.ai_item_themes;
create policy ai_item_themes_write on public.ai_item_themes for all using (public.is_admin() or public.is_operations()) with check (public.is_admin() or public.is_operations());

drop policy if exists ai_order_rules_select on public.ai_order_rules;
create policy ai_order_rules_select on public.ai_order_rules for select using (public.ai_ok() and (store_id is null or public.is_admin() or store_id in (select public.my_store_ids())));
drop policy if exists ai_order_rules_write on public.ai_order_rules;
create policy ai_order_rules_write on public.ai_order_rules for all using (public.is_admin() or public.is_operations()) with check (public.is_admin() or public.is_operations());

-- Drafts: the person who asked, for their own store, and admin sees all. A person can only mark their own draft applied or discarded.
drop policy if exists ai_drafts_select on public.ai_drafts;
create policy ai_drafts_select on public.ai_drafts for select using (public.is_admin() or (created_by = auth.uid() and store_id in (select public.my_store_ids())));
drop policy if exists ai_drafts_insert on public.ai_drafts;
create policy ai_drafts_insert on public.ai_drafts for insert with check (public.ai_ok() and created_by = auth.uid() and store_id in (select public.my_store_ids()));
drop policy if exists ai_drafts_update on public.ai_drafts;
create policy ai_drafts_update on public.ai_drafts for update using (created_by = auth.uid()) with check (created_by = auth.uid() and store_id in (select public.my_store_ids()));

grant select, insert, update, delete on public.ai_store_context, public.ai_item_themes, public.ai_order_rules to authenticated;
grant select, insert, update on public.ai_drafts to authenticated;
grant usage on all sequences in schema public to authenticated;
grant all on public.ai_store_context, public.ai_item_themes, public.ai_order_rules, public.ai_drafts to service_role;

-- The orders agent can draft. Live for the pilot group only through ai_enabled, like every agent. The tool runs as the caller.
update public.ai_agents set allowed_tools = array(select distinct unnest(allowed_tools || array['draft_order'])) where agent = 'orders';

-- The orders agent's prompt now describes drafts (ai/prompts/orders/1.2.0.md). Re-run the golden set before this goes anywhere real.
update public.ai_agents set prompt_version = '1.2.0' where agent = 'orders';
