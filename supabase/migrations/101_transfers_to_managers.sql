-- Stock that operations sends to a store goes to that store's MANAGER. Until now every member of the store could read and answer it.
--   * reading a transfer request (and so its lines): operations, an admin, or a manager of the receiving store
--   * answering, copying and receiving it: an admin or a manager of the receiving store
--   * the push when one is sent: the receiving store's managers
-- Sending is unchanged (operations and admins). Also records pg_net, which 099 needs to send any push and did not create.

-- Only where the extension exists (Supabase); the local test database stands in its own net.http_post.
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then create extension if not exists pg_net; end if;
end $$;

-- The stores whose transfers the caller receives (once per query in the policy, as my_store_ids).
create or replace function public.my_managed_store_ids() returns setof uuid
language sql stable security definer set search_path = public as $$
  select st.id from public.stores st where public.is_admin()
  union
  select m.store_id from public.store_members m
    join public.app_users u on u.user_id = m.user_id
    join public.stores st on st.id = m.store_id
   where m.user_id = auth.uid() and m.role = 'manager' and u.active and not u.must_change_password and st.active
$$;
revoke execute on function public.my_managed_store_ids() from public, anon;
grant execute on function public.my_managed_store_ids() to authenticated, service_role;

drop policy if exists transfer_requests_select on public.transfer_requests;
create policy transfer_requests_select on public.transfer_requests for select
  using ((select public.ops_ok()) or to_store_id in (select public.my_managed_store_ids()));
-- transfer_request_lines_select reads through transfer_requests, so it follows.

create or replace function public.respond_request(p_request uuid, p_accept boolean, p_lines jsonb default null, p_reason text default '')
returns void
language plpgsql security definer set search_path = public as $$
declare r public.transfer_requests; who text := public.jwt_email(); any_taken boolean; reason text := left(trim(coalesce(p_reason, '')), 500);
begin
  select * into r from public.transfer_requests where id = p_request for update;
  if not found then raise exception 'That request does not exist'; end if;
  if not coalesce(public.role_in(r.to_store_id) in ('admin', 'manager'), false) then raise exception 'No access to that request' using errcode = '42501'; end if;
  if r.status <> 'sent' then raise exception 'That request has already been answered'; end if;
  if p_accept then
    if p_lines is not null and jsonb_typeof(p_lines) <> 'array' then raise exception 'The lines must be a list'; end if;
    if p_lines is not null and exists (
         select 1 from jsonb_to_recordset(p_lines) as j(item_code text, qty_accepted numeric)
          where j.qty_accepted is null or j.qty_accepted < 0 or j.qty_accepted <> trunc(j.qty_accepted)
             or not exists (select 1 from public.transfer_request_lines t where t.request_id = p_request and t.item_code = j.item_code and j.qty_accepted <= t.qty_requested)) then
      raise exception 'Each quantity must be a whole number, no more than was asked for';
    end if;
    update public.transfer_request_lines t set qty_accepted = coalesce((select j.qty_accepted::integer from jsonb_to_recordset(coalesce(p_lines, '[]'::jsonb)) as j(item_code text, qty_accepted numeric) where j.item_code = t.item_code), t.qty_requested)
     where t.request_id = p_request;
    select exists (select 1 from public.transfer_request_lines where request_id = p_request and qty_accepted > 0) into any_taken;
    if not any_taken then
      if reason = '' then raise exception 'Say why none of it is wanted'; end if;
      update public.transfer_requests set status = 'declined', decline_reason = reason, responded_at = now(), responded_by = who where id = p_request;
    else
      update public.transfer_requests set status = 'accepted', responded_at = now(), responded_by = who where id = p_request;
    end if;
  else
    if reason = '' then raise exception 'Say why it is declined'; end if;
    update public.transfer_request_lines set qty_accepted = 0 where request_id = p_request;
    update public.transfer_requests set status = 'declined', decline_reason = reason, responded_at = now(), responded_by = who where id = p_request;
  end if;
  insert into public.audit_events (store_id, actor, action, detail)
    values (r.to_store_id, who, 'transfer_' || (select status from public.transfer_requests where id = p_request), jsonb_build_object('request', p_request));
end $$;

create or replace function public.mark_request_copied(p_request uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare r public.transfer_requests;
begin
  select * into r from public.transfer_requests where id = p_request for update;
  if not found then raise exception 'That request does not exist'; end if;
  if not coalesce(public.role_in(r.to_store_id) in ('admin', 'manager'), false) then raise exception 'No access to that request' using errcode = '42501'; end if;
  if r.status <> 'accepted' then raise exception 'Only an accepted request can be copied for NAV'; end if;
  update public.transfer_requests set copied_at = coalesce(copied_at, now()) where id = p_request;
end $$;

create or replace function public.mark_request_received(p_request uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare r public.transfer_requests; who text := public.jwt_email();
begin
  select * into r from public.transfer_requests where id = p_request for update;
  if not found then raise exception 'That request does not exist'; end if;
  if not coalesce(public.role_in(r.to_store_id) in ('admin', 'manager'), false) then raise exception 'No access to that request' using errcode = '42501'; end if;
  if r.status <> 'accepted' then raise exception 'Only an accepted request can be marked received'; end if;
  update public.transfer_requests set status = 'received', received_at = now(), received_by = who where id = p_request;
  insert into public.audit_events (store_id, actor, action, detail) values (r.to_store_id, who, 'transfer_received', jsonb_build_object('request', p_request));
end $$;

-- The managers of a store, with the same conditions as push_store_people.
create or replace function public.push_store_managers(p_store uuid) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(m.user_id), '{}')
    from public.store_members m
    join public.app_users u on u.user_id = m.user_id
    join public.stores st on st.id = m.store_id
   where m.store_id = p_store and m.role = 'manager' and u.active and not u.must_change_password and st.active
$$;
revoke execute on function public.push_store_managers(uuid) from public, anon, authenticated;
grant execute on function public.push_store_managers(uuid) to service_role;

create or replace function public.push_on_transfer_sent() returns trigger
language plpgsql security definer set search_path = public as $$
declare n_lines bigint; n_units bigint; to_name text; from_name text := coalesce(new.from_store_name, '');
begin
  begin
    if new.status <> 'sent' then return null; end if;
    select count(*), coalesce(sum(l.qty_requested), 0) into n_lines, n_units from public.transfer_request_lines l where l.request_id = new.id;
    select st.name into to_name from public.stores st where st.id = new.to_store_id;
    perform public.push_notify(public.push_store_managers(new.to_store_id), 'transfer_sent', 'transfer:' || new.id, 'transfer:' || new.id,
      public.push_payload(
        case when from_name <> '' then 'Stock transfer from ' || from_name || ' to copy' else 'Management asks you to order items' end,
        public.push_plural(n_lines, 'item') || ', ' || public.push_plural(n_units, 'unit') || case when from_name <> '' then ' to receive' else ' to order' end
          || coalesce(' at ' || to_name, '') || '. Copy it into NAV, then mark it done.',
        'Stock', 'transfers', new.to_store_id));
  exception when others then raise warning 'push transfer_sent: %', sqlerrm;
  end;
  return null;
end $$;
