-- Ops assistant: search over store manuals and update notes (read-only for everyone; an admin loads documents).
--
-- ai_docs: one row per document version. A newer version of the same title supersedes the older one, so "latest" is a data rule, not a guess.
-- ai_chunks: pieces of a document with an embedding (768 numbers, from nomic-embed-text in the free phase; changing the embedding model means
--   re-embedding). roles on a document and its chunks limit who can be shown them; empty means everyone the assistant is switched on for.
-- Row Level Security does the filtering, and the search function is security invoker, so the filter applies to whoever is asking.
-- Prices and stock are never embedded here: those come from the live tools.

create extension if not exists vector;

-- The assistant roles for the signed-in person, matching how the edge function builds a session.
create or replace function public.ai_my_roles() returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct r), '{}') from (
    select case when m.role = 'manager' then 'manager' else 'store' end as r from public.store_members m where m.user_id = auth.uid()
    union all select 'area'  from public.app_users u where u.user_id = auth.uid() and u.active and u.sees_all_sales
    union all select 'ops'   from public.app_users u where u.user_id = auth.uid() and u.active and u.is_operations
    union all select 'admin' where public.is_admin()
  ) x
$$;
revoke execute on function public.ai_my_roles() from public, anon;
grant execute on function public.ai_my_roles() to authenticated, service_role;

create table if not exists public.ai_docs (
  id            bigint generated always as identity primary key,
  kind          text not null check (kind in ('manual', 'update')),
  title         text not null check (char_length(title) between 1 and 200),
  version       text not null default '1' check (char_length(version) between 1 and 40),
  published_at  timestamptz not null default now(),
  roles         text[] not null default '{}' check (roles <@ array['store','manager','area','ops','admin']),
  superseded    boolean not null default false,
  created_at    timestamptz not null default now(),
  unique (kind, title, version)
);

create table if not exists public.ai_chunks (
  id        bigint generated always as identity primary key,
  doc_id    bigint not null references public.ai_docs (id) on delete cascade,
  ord       int not null,
  heading   text not null default '',
  body      text not null check (char_length(body) between 1 and 4000),
  roles     text[] not null default '{}',
  embedding vector(768) not null,
  unique (doc_id, ord)
);
create index if not exists ai_chunks_embedding on public.ai_chunks using hnsw (embedding vector_cosine_ops);

-- Everyone may read (the policies limit it); writes are granted but the admin-only policies decide.
grant select, insert, update, delete on public.ai_docs, public.ai_chunks to authenticated;
alter table public.ai_docs enable row level security;
alter table public.ai_chunks enable row level security;

create policy ai_docs_read on public.ai_docs for select to authenticated
  using (public.ai_ok() and (roles = '{}' or roles && public.ai_my_roles()));
create policy ai_chunks_read on public.ai_chunks for select to authenticated
  using (public.ai_ok() and (roles = '{}' or roles && public.ai_my_roles()));
create policy ai_docs_admin on public.ai_docs for all to authenticated using (public.is_admin()) with check (public.is_admin());
create policy ai_chunks_admin on public.ai_chunks for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Closest passages to a question, current documents only. security invoker: the policies above apply to the caller.
create or replace function public.ai_match_chunks(q vector(768), n int default 5, p_kind text default null)
returns table (doc_title text, version text, kind text, published_at timestamptz, heading text, body text, similarity real)
language sql stable security invoker set search_path = public, extensions as $$
  select d.title, d.version, d.kind, d.published_at, c.heading, c.body, (1 - (c.embedding <=> q))::real
  from public.ai_chunks c join public.ai_docs d on d.id = c.doc_id
  where not d.superseded and (p_kind is null or d.kind = p_kind)
  order by c.embedding <=> q
  limit least(greatest(n, 1), 10)
$$;
revoke execute on function public.ai_match_chunks(vector, int, text) from public, anon;
grant execute on function public.ai_match_chunks(vector, int, text) to authenticated;

-- The Ops agent can go live now that it has something to search. The edge function hides it when no embedding model is configured.
update public.ai_agents set status = 'active' where agent = 'ops' and version = 1 and status = 'draft';
