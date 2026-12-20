-- Removes everything fixture_retail.sql loaded (by namespace). Safe to re-run.
delete from public.ai_chunks where doc_id in (select id from public.ai_docs where title like 'RT Procedure:%');
delete from public.ai_docs where title like 'RT Procedure:%';
delete from public.label_queue where item_code like 'RT%';
delete from public.stock_count_lines where count_id = '5c5c0000-0000-4000-8000-0000000000a1';
delete from public.stock_counts where id = '5c5c0000-0000-4000-8000-0000000000a1';
delete from public.payments where document_id::text like 'd0c0aaaa-%' or document_id::text like 'd0c0bbbb-%';
delete from public.documents where doc_number like '%-RT-%';
delete from public.vendor_cover where vendor_no like 'RTV%';
delete from public.store_stock where item_code like 'RT%';
delete from public.sales_item_week where item_code like 'RT%';
delete from public.items where code like 'RT%';
delete from public.store_week where centre_type = 'RT fixture';
