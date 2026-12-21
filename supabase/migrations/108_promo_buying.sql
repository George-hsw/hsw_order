-- Purchasing promotions: telling a store's managers when one opens, and George's "Best promo buys". Additive and safe to re-run.
--
--   store_stock.cost_promo_from   the day the store's promotional cost began (the purchase price line's start date), set by the sync with
--                                 cost_promo_until (migration 106). Null when the cost is not a promotion.
--   new_promos_by_vendor          the bell: promotions that began in the last 7 days, by store and vendor, as the caller (RLS)
--   push_new_promos               the push: "New promotion buying period open now" to each store's managers, once per store, vendor and start
--                                 day (push_log). Called by the sync after it writes stock. Sends nothing while push is switched off.
--   orders agent, next version    George's order supporter with promo_buys, as a DRAFT: the release gate (migration 059) lets it go live only
--                                 after a passing evaluation run and ai_publish_agent('orders', <version>). The live version is not touched.

alter table public.store_stock add column if not exists cost_promo_from date;

-- ---------- The bell ----------
-- A promotion counts as new for 7 days from its start, and only while it runs. Blocked items are left out, as in new_items_by_vendor.
create or replace function public.new_promos_by_vendor(p_stores uuid[])
returns table (store_id uuid, vendor_no text, items integer, starts date, ends date)
language sql stable set search_path = public as $$
  with today as (select (now() at time zone 'Australia/Melbourne')::date as d)
  select st.store_id, st.vendor_no, count(*)::integer, min(st.cost_promo_from), max(st.cost_promo_until)
    from public.store_stock st, today
   where st.store_id = any(p_stores) and st.vendor_no is not null and st.store_cost > 0
     and st.cost_promo_from is not null and st.cost_promo_from > today.d - 7 and st.cost_promo_from <= today.d
     and st.cost_promo_until >= today.d
     and not exists (select 1 from public.store_blocked_items bi where bi.store_id = st.store_id and bi.item_code = st.item_code)
   group by st.store_id, st.vendor_no
$$;
revoke execute on function public.new_promos_by_vendor(uuid[]) from public, anon;
grant execute on function public.new_promos_by_vendor(uuid[]) to authenticated, service_role;

-- ---------- The push ----------
-- What it says shows on a lock screen, so it carries no costs: the vendor, how many items and until when. The bell key matches the web's
-- notice (promo:<store>:<vendor>:<start>), so a person who hid that notice is not pushed it. Promotions that began today or yesterday only:
-- a sync that runs after a quiet weekend still announces Friday's, and push_log stops any repeat.
create or replace function public.push_new_promos() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; sent integer := 0; ref text;
begin
  for r in
    select p.store_id, p.vendor_no, p.items, p.starts, p.ends
      from public.stores s
      cross join lateral public.new_promos_by_vendor(array[s.id]) p
     where s.active and p.starts >= (now() at time zone 'Australia/Melbourne')::date - 1
  loop
    begin
      ref := 'promo:' || r.store_id || ':' || r.vendor_no || ':' || r.starts;
      sent := sent + public.push_notify(public.push_store_managers(r.store_id), 'promo_cost', ref, ref,
        public.push_payload('New promotion buying period open now',
          r.vendor_no || ': ' || public.push_plural(r.items, 'item') || ' on a promotional cost until ' || to_char(r.ends, 'FMDD Mon') || '. Ask George for the best promo buys.',
          'Orders', 'order', r.store_id, r.vendor_no) || jsonb_build_object('show', 'promo'));
    exception when others then raise warning 'push promo_cost: %', sqlerrm;
    end;
  end loop;
  return sent;
end $$;
revoke execute on function public.push_new_promos() from public, anon, authenticated;
grant execute on function public.push_new_promos() to service_role;

-- ---------- George: the order supporter's next version, with promo_buys ----------
insert into public.ai_agents (agent, version, status, allowed_roles, allowed_tools, model_alias, prompt_version, limits)
select a.agent, (select max(version) + 1 from public.ai_agents where agent = 'orders'), 'draft', a.allowed_roles,
       array(select distinct unnest(a.allowed_tools || array['promo_buys'])), a.model_alias, a.prompt_version, a.limits
  from public.ai_agents a
 where a.agent = 'orders' and a.status = 'active'
   and not exists (select 1 from public.ai_agents x where x.agent = 'orders' and 'promo_buys' = any (x.allowed_tools));
