-- George: what a word the person typed can mean in THEIR authorised data. One parameterised, read-only function: it counts how many of the stores' items have that word as an exact
-- code, as the start of a code, inside the description, or as a supplier number. It runs as the caller (row-level security and ai_ok() decide what is visible); it never
-- returns rows of data, only counts and up to five sample codes, and it takes no free SQL. The application decides what to do with the answer (use it, ask which, or say nothing matches).
-- Undo: drop function public.ai_resolve_term(uuid[], text);
create or replace function public.ai_resolve_term(p_stores uuid[], p_term text)
returns table (n_exact int, exact_code text, n_prefix int, sample text[], n_desc int, n_desc_outside int, n_vendor int)
language sql stable security invoker set search_path = public as $$
  with t as (select nullif(btrim(left(coalesce(p_term, ''), 40)), '') as w),
  base as (
    select distinct st.item_code, coalesce(nullif(st.vendor_no, ''), i.vendor_no) as vendor_no, coalesce(i.description, '') as description
      from public.store_stock st
      join public.items i on i.code = st.item_code and not coalesce(i.blocked, false)
     where st.store_id = any (coalesce(p_stores, '{}')) and public.ai_ok()
       and not exists (select 1 from public.store_blocked_items bi where bi.store_id = st.store_id and bi.item_code = st.item_code)
  )
  select count(*) filter (where upper(b.item_code) = upper(t.w))::int,
         max(b.item_code) filter (where upper(b.item_code) = upper(t.w)),
         count(*) filter (where starts_with(upper(b.item_code), upper(t.w)))::int,
         (array_agg(b.item_code order by b.item_code) filter (where starts_with(upper(b.item_code), upper(t.w))))[1:5],
         count(*) filter (where strpos(lower(b.description), lower(t.w)) > 0)::int,
         count(*) filter (where strpos(lower(b.description), lower(t.w)) > 0 and not starts_with(upper(b.item_code), upper(t.w)))::int,
         count(distinct b.vendor_no) filter (where upper(b.vendor_no) = upper(t.w))::int
    from base b, t where t.w is not null
$$;
revoke execute on function public.ai_resolve_term(uuid[], text) from public, anon;
grant execute on function public.ai_resolve_term(uuid[], text) to authenticated, service_role;
