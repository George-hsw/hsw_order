-- The cost a store pays now comes from NAV's purchase prices for the vendor that store orders from (scripts/sync-dynamics.mjs,
-- when DYN_PRICES_URL is set). When that cost is a promotion, cost_promo_until is the day it ends and normal_cost is what the
-- same vendor charges without the promotion (its start-date-only line, else its undated line), so Order can show both.
-- Both are null when the cost is not a promotion. Only the chosen costs are stored: the purchase price list itself never is.
alter table public.store_stock add column if not exists cost_promo_until date;
alter table public.store_stock add column if not exists normal_cost numeric(12,4);
