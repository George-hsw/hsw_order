-- The cost a store pays now comes from NAV's purchase prices for the vendor that store orders from (scripts/sync-dynamics.mjs,
-- when DYN_PRICES_URL is set). When that cost is a promotion, this is the day it ends, so Order can show "Promo cost until 30 Nov".
-- Null when the cost is not a promotion. Only the chosen cost is stored: the purchase price list itself is never copied here.
alter table public.store_stock add column if not exists cost_promo_until date;
