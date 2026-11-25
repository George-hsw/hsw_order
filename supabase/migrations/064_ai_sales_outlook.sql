-- Sales outlook tools for the Sales analyst: item_outlook (one item: weekly rate, 13-week units, how long the stock lasts, what to order) and
-- sales_outlook (the store's sales for the next 13 weeks). Both are flat carry-forwards of the recent rate worked out in code, read as the caller.
-- Sales 2 is still a draft, so its tool list can change; a live version is frozen by the release gate and is never touched here.
update public.ai_agents
   set allowed_tools = array(select distinct unnest(allowed_tools || '{item_outlook,sales_outlook}'::text[]))
 where agent = 'sales' and version = 2 and status = 'draft'
   and not (allowed_tools @> '{item_outlook,sales_outlook}'::text[]);
