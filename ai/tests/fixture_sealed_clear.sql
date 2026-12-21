-- Removes the sealed evaluation fixture's rows so the other suites' store totals are not changed by them. LOCAL scratch database only.
delete from public.sales_item_week where item_code ~ '^(CRT|HNG|LMP|BSK)[0-9]{3}$' or item_code in ('XCRT900', 'MSC100', 'ZZZ000');
delete from public.store_stock where item_code ~ '^(CRT|HNG|LMP|BSK)[0-9]{3}$' or item_code in ('XCRT900', 'MSC100', 'ZZZ000');
