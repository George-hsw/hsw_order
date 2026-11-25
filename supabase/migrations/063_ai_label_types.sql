-- Custom label types, and the Label maker agent. Additive and safe to re-run.
--
-- The business standard stays as it is: the four label designs (Shelf strip, Hook, Clearance, Clearance strip) on A4 sheets, with the same fields
-- (code, description, RRP including GST, the barcode, and the Was/Now/discount on the clearance ones). A custom label type is one of those four
-- designs at a different size, laid out on the same A4 sheet: it never changes a design, a colour or a price rule. The size must fit A4.
--
-- A type belongs to a store (any store member may make one, at most 10 per store) or, made by an admin, to every store (store_id null).

create table if not exists public.label_types (
  id         uuid primary key default gen_random_uuid(),
  store_id   uuid references public.stores (id) on delete cascade, -- null: every store (an admin makes these)
  name       text not null check (char_length(name) between 2 and 40),
  base       text not null check (base in ('shelf', 'hook', 'clearance', 'strip')),
  w          numeric(5, 1) not null check (w between 20 and 200),
  h          numeric(5, 1) not null check (h between 12 and 280),
  cols       integer not null check (cols between 1 and 8),
  rows       integer not null check (rows between 1 and 20),
  created_by text not null default coalesce(public.jwt_email(), ''),
  created_at timestamptz not null default now(),
  check (cols * w <= 210 and rows * h <= 297) -- the whole grid fits an A4 sheet
);
create unique index if not exists label_types_name_idx on public.label_types (coalesce(store_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(name));
alter table public.label_types enable row level security;

drop policy if exists label_types_select on public.label_types;
create policy label_types_select on public.label_types for select to authenticated
  using (store_id is null or store_id in (select public.my_store_ids()) or (select public.is_admin()));
drop policy if exists label_types_write on public.label_types;
create policy label_types_write on public.label_types for all to authenticated
  using ((store_id is not null and store_id in (select public.my_store_ids())) or (select public.is_admin()))
  with check ((store_id is not null and store_id in (select public.my_store_ids())) or (select public.is_admin()));
revoke all on public.label_types from anon, public;
grant select, insert, update, delete on public.label_types to authenticated;
grant all on public.label_types to service_role;

create or replace function public.label_types_guard() returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.store_id is not null
     and (select count(*) from public.label_types where store_id = new.store_id) >= 10 then
    raise exception 'A store can have at most 10 custom label types. Delete one first.';
  end if;
  new.name := btrim(regexp_replace(new.name, '[[:space:]]+', ' ', 'g'));
  return new;
end $$;
drop trigger if exists label_types_guard on public.label_types;
create trigger label_types_guard before insert or update on public.label_types for each row execute function public.label_types_guard();

-- A print made with a custom type is kept in the history under "c:" and the type's id; the four built-in ones are unchanged.
alter table public.label_jobs drop constraint if exists label_jobs_template_check;
alter table public.label_jobs add constraint label_jobs_template_check check (template ~ '^(shelf|hook|clearance|strip|c:[0-9a-f-]{36})$');

-- The Label maker arrives as a DRAFT, like every new agent: an admin publishes it after a passing evaluation run.
insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version) values
  ('labels', 1, 'draft', '{store,manager,admin}', '{list_label_types,draft_label_type}', 'chat-primary', '1.0.0')
on conflict (agent, version) do nothing;
