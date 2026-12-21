-- LS Retail Discount Offers from NAV, so Price check, quotes and labels can show an item's offer price instead of its RRP.
-- The nightly sync (scripts/sync-dynamics.mjs) copies the enabled offers that have not ended, and their item lines, with replace_offers.
-- Whether an offer is on is worked out by the app from starts/ends on the day, so an offer starts and stops on its dates
-- even though the sync only runs a few times a day.
create table if not exists public.offers (
  no          text primary key,             -- NAV offer No., e.g. BF2026
  description text not null default '',
  priority    integer not null default 0,   -- LS Priority: the lower number wins when an item is in two offers
  starts      date,                         -- null: no start date
  ends        date,                         -- null: no end date
  member      boolean not null default false, -- members only: shown as a member price, never as the price
  synced_at   timestamptz not null default now()
);

create table if not exists public.offer_lines (
  offer_no  text not null references public.offers (no) on delete cascade,
  line_no   integer not null,
  item_code text not null,
  price     numeric(12, 2) not null,         -- Offer Price Including VAT
  primary key (offer_no, line_no)
);
create index if not exists offer_lines_item_idx on public.offer_lines (item_code);

alter table public.offers      enable row level security;
alter table public.offer_lines enable row level security;
drop policy if exists offers_select on public.offers;
create policy offers_select on public.offers for select using ((select public.in_any_store()));
drop policy if exists offer_lines_select on public.offer_lines;
create policy offer_lines_select on public.offer_lines for select using ((select public.in_any_store()));
grant select on public.offers, public.offer_lines to authenticated;
grant all on public.offers, public.offer_lines to service_role;

-- Swaps every offer and line for the new set in one transaction, so a price check never sees half a sync.
create or replace function public.replace_offers(p_offers jsonb, p_lines jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from public.offers where true; -- the lines go with them
  insert into public.offers (no, description, priority, starts, ends, member)
    select no, description, priority, starts, ends, member
    from jsonb_to_recordset(p_offers) as x(no text, description text, priority integer, starts date, ends date, member boolean);
  insert into public.offer_lines (offer_no, line_no, item_code, price)
    select offer_no, line_no, item_code, price
    from jsonb_to_recordset(p_lines) as x(offer_no text, line_no integer, item_code text, price numeric);
end $$;
revoke execute on function public.replace_offers(jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.replace_offers(jsonb, jsonb) to service_role;
