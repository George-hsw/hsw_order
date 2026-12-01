-- The Hold choices now start at 8 weeks and step by 4 (8, 12, 16, 20, 24), otherwise as in 080: no saved target still means 12, and a
-- saved target counts as the first choice at or above it. The same rule as coverFor in src/lib/insights.ts. Every function that works
-- out cover already calls this one (080, 081), so only it changes. Safe to re-run.
create or replace function public.cover_target(saved integer, loaded integer) returns integer
language sql immutable as $$
  select least((ceil(greatest(coalesce(saved, 12), 8) / 4.0) * 4)::int, case when loaded > 0 then least(loaded, 26) else 12 end)
$$;
