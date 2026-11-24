-- Hybrid search for the Ops assistant: keyword matching alongside the vector search.
-- Embeddings are weak on part numbers and item codes (TAN040, ANA0001) and on exact names; plain text search is strong on them, so the two
-- rankings are merged (reciprocal rank fusion). The 'simple' text config keeps codes as whole words and does no stemming.
-- security invoker, so the role limits in the ai_chunks policies still decide what each person may be shown.

alter table public.ai_chunks add column if not exists fts tsvector
  generated always as (to_tsvector('simple', coalesce(heading, '') || ' ' || body)) stored;
create index if not exists ai_chunks_fts on public.ai_chunks using gin (fts);

create or replace function public.ai_match_chunks_hybrid(q vector(768), q_text text, n int default 5, p_kind text default null)
returns table (doc_title text, version text, kind text, published_at timestamptz, heading text, body text, similarity real, keyword_hit boolean)
language sql stable security invoker set search_path = public, extensions as $$
  with base as (
    select c.id, d.title, d.version, d.kind, d.published_at, c.heading, c.body, c.fts,
           (1 - (c.embedding <=> q))::real as sim
    from public.ai_chunks c join public.ai_docs d on d.id = c.doc_id
    where not d.superseded and (p_kind is null or d.kind = p_kind)
  ),
  tsq as (select websearch_to_tsquery('simple', coalesce(q_text, '')) as t),
  vec as (select id, row_number() over (order by sim desc) as r from base order by sim desc limit 20),
  kw as (
    select b.id, row_number() over (order by ts_rank_cd(b.fts, tsq.t) desc) as r
    from base b, tsq where b.fts @@ tsq.t order by ts_rank_cd(b.fts, tsq.t) desc limit 20
  )
  select b.title, b.version, b.kind, b.published_at, b.heading, b.body, b.sim, (kw.id is not null)
  from base b
  left join vec on vec.id = b.id
  left join kw on kw.id = b.id
  where vec.id is not null or kw.id is not null
  order by coalesce(1.0 / (60 + vec.r), 0) + coalesce(1.0 / (60 + kw.r), 0) desc
  limit least(greatest(n, 1), 10)
$$;
revoke execute on function public.ai_match_chunks_hybrid(vector, text, int, text) from public, anon;
grant execute on function public.ai_match_chunks_hybrid(vector, text, int, text) to authenticated;
