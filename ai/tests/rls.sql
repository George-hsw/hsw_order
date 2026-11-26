-- Isolation and AI-table tests. Run after seed.sql on the LOCAL scratch database. Any failed check raises and stops with its name.
-- Each check runs as the "authenticated" role with that person's JWT claims, exactly as the app and the AI edge function do.

create or replace function pg_temp.as_user(uid uuid, mail text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', mail, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.back() returns void language plpgsql as $$ begin execute 'reset role'; end $$;
create or replace function pg_temp.as_user_aal(uid uuid, mail text, aal text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'email', mail, 'role', 'authenticated', 'aal', aal)::text, true);
  execute 'set local role authenticated';
end $$;
create or replace function pg_temp.expect(name text, ok boolean) returns void language plpgsql as $$
begin if not ok then raise exception 'FAILED: %', name; end if; raise notice 'ok  %', name; end $$;
create or replace function pg_temp.denied(name text, stmt text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then raise notice 'ok  % (%)', name, sqlerrm; return; end;
  raise exception 'FAILED (was allowed): %', name;
end $$;

do $$
declare
  A uuid := 'aaaaaaaa-0000-0000-0000-000000000001'; B uuid := 'bbbbbbbb-0000-0000-0000-000000000002';
  a1 uuid := 'a1a1a1a1-0000-0000-0000-000000000001'; b1 uuid := 'b1b1b1b1-0000-0000-0000-000000000002';
  a2 uuid := 'a2a2a2a2-0000-0000-0000-000000000003'; adm uuid := '99999999-0000-0000-0000-000000000009'; noai uuid := 'eeeeeeee-0000-0000-0000-000000000005';
  n int; sess uuid;
begin
  -- ---- Store A cannot read store B (the exit test of Phase 0), through every path the AI tools use ----
  perform pg_temp.as_user(a1, 'a1@test.local');
  select count(*) into n from store_week where store_id = B;            perform pg_temp.expect('A cannot read B store_week', n = 0);
  select count(*) into n from store_week where store_id = A;            perform pg_temp.expect('A can read own store_week', n = 1);
  select count(*) into n from store_stock where store_id = B;           perform pg_temp.expect('A cannot read B store_stock', n = 0);
  select count(*) into n from store_stock where store_id = A;           perform pg_temp.expect('A can read own store_stock', n = 1);
  select count(*) into n from sync_runs where store_id = B;             perform pg_temp.expect('A cannot read B sync_runs', n = 0);
  select count(*) into n from order_summaries where store_id = B;       perform pg_temp.expect('A cannot read B orders', n = 0);
  select count(*) into n from store_item_sales(B, 2026, 45);            perform pg_temp.expect('A cannot read B item sales (rpc)', n = 0);
  select count(*) into n from app_events;                               perform pg_temp.expect('a manager cannot read usage events', n = 0);
  select count(*) into n from stores_basic where id = B;                perform pg_temp.expect('A cannot see B in the store list', n = 0);
  perform pg_temp.back();

  perform pg_temp.as_user(b1, 'b1@test.local');
  select count(*) into n from store_week where store_id = A;            perform pg_temp.expect('B cannot read A store_week', n = 0);
  select count(*) into n from store_week where store_id = B;            perform pg_temp.expect('B can read own store_week', n = 1);
  perform pg_temp.back();

  -- ---- The assistant switch ----
  perform pg_temp.as_user(noai, 'noai@test.local');
  select count(*) into n from ai_agents;                                perform pg_temp.expect('a user with the assistant off sees no agents', n = 0);
  select count(*) into n from ai_models;                                perform pg_temp.expect('a user with the assistant off sees no models', n = 0);
  perform pg_temp.denied('assistant-off user cannot open a session', format($q$insert into ai_sessions (store_id) values (%L)$q$, A));
  -- nobody can switch the assistant on for themselves (only the admin function, with the service role, writes people)
  begin update app_users set ai_enabled = true where user_id = noai; exception when others then null; end;
  select count(*) into n from ai_agents;                                perform pg_temp.expect('a person cannot switch the assistant on for themselves', n = 0 and not ai_ok());
  perform pg_temp.back();

  perform pg_temp.as_user(a1, 'a1@test.local');
  select count(*) into n from ai_agents where status = 'active';        perform pg_temp.expect('an enabled user sees the active agents (sales, orders, ops, analytics, space)', n = 5);
  perform pg_temp.denied('nobody can edit an agent from the app', $q$update ai_agents set status = 'retired'$q$);
  perform pg_temp.denied('nobody can add a model from the app', $q$insert into ai_models (alias, provider, model_id) values ('chat-primary', 'x', 'y')$q$);
  perform pg_temp.back();

  -- ---- Sessions: one person, one store ----
  perform pg_temp.as_user(a1, 'a1@test.local');
  insert into ai_sessions (store_id) values (A) returning id into sess;  perform pg_temp.expect('A opens a session for A', sess is not null);
  perform pg_temp.denied('A cannot bind a session to B', format($q$insert into ai_sessions (store_id) values (%L)$q$, B));
  perform pg_temp.denied('A cannot open a session as someone else', format($q$insert into ai_sessions (user_id, store_id) values (%L, %L)$q$, b1, A));
  perform pg_temp.back();
  perform pg_temp.as_user(a2, 'a2@test.local');
  select count(*) into n from ai_sessions;                              perform pg_temp.expect('a colleague cannot read A''s session', n = 0);
  perform pg_temp.back();

  -- ---- Stored chats (060): own chats only, appended safely, size-bounded ----
  declare c1 uuid; c2 uuid; c3 uuid; len int; turns_n int; last_q text; i int;
  begin
    perform pg_temp.as_user(a1, 'a1@test.local');
    select ai_session_append(null, A, 'How were sales last week?', '{"q":"How were sales last week?","a":"Sales were up.","agent":"sales","at":"2026-11-25T00:00:00Z"}'::jsonb) into c1;
    perform pg_temp.expect('a first question starts a chat', c1 is not null);
    select ai_session_append(c1, A, 'ignored', '{"q":"and the week before?","a":"Lower.","agent":"sales","at":"2026-11-25T00:01:00Z"}'::jsonb) into c2;
    perform pg_temp.expect('a follow-up is added to the same chat', c2 = c1);
    select jsonb_array_length(turns), title into turns_n, last_q from ai_sessions where id = c1;
    perform pg_temp.expect('the chat holds both turns and keeps its first title', turns_n = 2 and last_q = 'How were sales last week?');
    perform pg_temp.denied('a turn that is not an object is refused', format($q$select ai_session_append(null, %L, 't', '"text"'::jsonb)$q$, A));
    perform pg_temp.denied('a huge turn is refused', format($q$select ai_session_append(null, %L, 't', jsonb_build_object('q', repeat('x', 9500)))$q$, A));
    perform pg_temp.denied('a chat cannot be started for a store the person cannot use', format($q$select ai_session_append(null, %L, 't', '{"q":"x"}'::jsonb)$q$, B));
    for i in 1..40 loop perform ai_session_append(c1, A, '', jsonb_build_object('q', 'question ' || i, 'a', repeat('word ', 200), 'at', now())); end loop;
    select octet_length(turns::text), jsonb_array_length(turns), turns -> -1 ->> 'q' into len, turns_n, last_q from ai_sessions where id = c1;
    perform pg_temp.expect('a long chat stays under the size limit and keeps the newest turn', len <= 16000 and turns_n < 42 and last_q = 'question 40');
    perform pg_temp.back();

    perform pg_temp.as_user(b1, 'b1@test.local');
    select ai_session_append(c1, B, 'x', '{"q":"someone else adds to it","a":"no"}'::jsonb) into c3;
    perform pg_temp.expect('another person cannot add to A''s chat: they get their own new one', c3 <> c1);
    select count(*) into n from ai_sessions where id = c1;                perform pg_temp.expect('and cannot read A''s chat', n = 0);
    perform pg_temp.back();

    perform pg_temp.as_user(a1, 'a1@test.local');
    select jsonb_array_length(turns) into turns_n from ai_sessions where id = c1; perform pg_temp.expect('A''s chat is untouched by that attempt', turns_n >= 3);
    select ai_session_append(c1, null, '', '{"q":"wrong store"}'::jsonb) into c2; perform pg_temp.expect('a chat from one store is not continued under another: a new chat starts', c2 <> c1);
    perform pg_temp.back();

    perform pg_temp.as_user(adm, 'admin@test.local');
    select count(*) into n from ai_sessions where id = c1;                perform pg_temp.expect('even an admin cannot read a person''s chat', n = 0);
    perform pg_temp.back();

    -- retention: ai_prune removes chats past 90 days and keeps newer ones; only an admin or the worker may run it
    insert into ai_sessions (user_id, store_id, title, turns, updated_at) values (a1, A, 'old chat', '[{"q":"x","a":"y"}]', now() - interval '91 days') returning id into c3;
    perform pg_temp.as_user(a1, 'a1@test.local');
    perform pg_temp.denied('a person cannot run the prune', $q$select ai_prune(90)$q$);
    perform pg_temp.back();
    perform pg_temp.as_user(adm, 'admin@test.local');
    select (ai_prune(90) ->> 'chats')::int into turns_n;
    perform pg_temp.expect('the prune reports the chats it removed', turns_n >= 1);
    perform pg_temp.back();
    select count(*) into n from ai_sessions where id = c3;                perform pg_temp.expect('a chat past 90 days is removed', n = 0);
    select count(*) into n from ai_sessions where id = c1;                perform pg_temp.expect('a recent chat is kept', n = 1);

    perform pg_temp.as_user(noai, 'noai@test.local');
    perform pg_temp.denied('a person the assistant is off for cannot store a chat', format($q$select ai_session_append(null, %L, 't', '{"q":"x"}'::jsonb)$q$, A));
    perform pg_temp.back();
  end;

  -- ---- Reminders (062): one person's own, bounded, and only done or due can change ----
  declare r1 uuid; r2 uuid; cnt int; txt text; k int;
  begin
    perform pg_temp.as_user(a1, 'a1@test.local');
    insert into ai_reminders (store_id, text, due_at) values (A, '  call   Pat  ', now() + interval '1 day') returning id, text into r1, txt;
    perform pg_temp.expect('a person saves their own reminder, and its words are tidied onto one line', r1 is not null and txt = 'call Pat');
    perform pg_temp.denied('a reminder cannot be saved as someone else', format($q$insert into ai_reminders (user_id, store_id, text, due_at) values (%L, %L, 'x', now() + interval '1 day')$q$, b1, A));
    perform pg_temp.denied('a reminder cannot be tied to a store the person cannot use', format($q$insert into ai_reminders (store_id, text, due_at) values (%L, 'x', now() + interval '1 day')$q$, B));
    perform pg_temp.denied('a reminder more than a year ahead is refused', $q$insert into ai_reminders (text, due_at) values ('x', now() + interval '400 days')$q$);
    perform pg_temp.denied('a reminder with no words is refused', $q$insert into ai_reminders (text, due_at) values ('   ', now() + interval '1 day')$q$);
    perform pg_temp.denied('the words of a reminder cannot be changed afterwards', format($q$update ai_reminders set text = 'other' where id = %L$q$, r1));
    update ai_reminders set due_at = now() + interval '2 days' where id = r1; perform pg_temp.expect('a reminder can be snoozed', true);
    update ai_reminders set done_at = now() where id = r1; select count(*) into cnt from ai_reminders where id = r1 and done_at is not null; perform pg_temp.expect('and marked done', cnt = 1);
    for k in 1..100 loop insert into ai_reminders (text, due_at) values ('r' || k, now() + interval '1 day'); end loop;
    perform pg_temp.denied('at most 100 open reminders per person', $q$insert into ai_reminders (text, due_at) values ('one too many', now() + interval '1 day')$q$);
    perform pg_temp.back();
    perform pg_temp.as_user(b1, 'b1@test.local');
    select count(*) into cnt from ai_reminders; perform pg_temp.expect('another person sees none of them', cnt = 0);
    perform pg_temp.back();
    perform pg_temp.as_user(adm, 'admin@test.local');
    select count(*) into cnt from ai_reminders; perform pg_temp.expect('not even an admin', cnt = 0);
    perform pg_temp.back();
    perform pg_temp.as_user(noai, 'noai@test.local');
    perform pg_temp.denied('a person the assistant is off for cannot save one', $q$insert into ai_reminders (text, due_at) values ('x', now() + interval '1 day')$q$);
    perform pg_temp.back();
    insert into ai_reminders (user_id, text, due_at, done_at) values (a1, 'old done', now() - interval '40 days', now() - interval '35 days') returning id into r2;
    perform pg_temp.as_user(adm, 'admin@test.local'); perform ai_prune(90); perform pg_temp.back();
    select count(*) into cnt from ai_reminders where id = r2; perform pg_temp.expect('the prune removes a reminder done more than 30 days ago', cnt = 0);
    select count(*) into cnt from ai_reminders where user_id = a1 and done_at is null; perform pg_temp.expect('and keeps the open ones', cnt = 100);
    delete from ai_reminders;
  end;

  -- ---- Custom label types (063): a design at another size, fitting A4, per store or for all (admin) ----
  declare t1 uuid; cnt int; k int;
  begin
    perform pg_temp.as_user(a1, 'a1@test.local');
    insert into label_types (store_id, name, base, w, h, cols, rows) values (A, '  Small   tag ', 'shelf', 40, 20, 5, 13) returning id into t1;
    perform pg_temp.expect('a store member makes a label type for their store', t1 is not null);
    select count(*) into cnt from label_types where id = t1 and name = 'Small tag'; perform pg_temp.expect('with its name tidied', cnt = 1);
    perform pg_temp.denied('a grid that does not fit A4 is refused', format($q$insert into label_types (store_id, name, base, w, h, cols, rows) values (%L, 'Too wide', 'shelf', 60, 20, 4, 5)$q$, A));
    perform pg_temp.denied('a size outside the limits is refused', format($q$insert into label_types (store_id, name, base, w, h, cols, rows) values (%L, 'Tiny', 'shelf', 5, 5, 1, 1)$q$, A));
    perform pg_temp.denied('an unknown base design is refused', format($q$insert into label_types (store_id, name, base, w, h, cols, rows) values (%L, 'Odd', 'banner', 50, 20, 2, 2)$q$, A));
    perform pg_temp.denied('the same name twice in a store is refused', format($q$insert into label_types (store_id, name, base, w, h, cols, rows) values (%L, 'small TAG', 'hook', 40, 20, 5, 13)$q$, A));
    perform pg_temp.denied('a type cannot be made for a store the person cannot use', format($q$insert into label_types (store_id, name, base, w, h, cols, rows) values (%L, 'Nope', 'shelf', 40, 20, 5, 13)$q$, B));
    perform pg_temp.denied('only an admin makes one for every store', $q$insert into label_types (store_id, name, base, w, h, cols, rows) values (null, 'All stores', 'shelf', 40, 20, 5, 13)$q$);
    for k in 1..9 loop insert into label_types (store_id, name, base, w, h, cols, rows) values (A, 'Type ' || k, 'hook', 45, 30, 4, 9); end loop;
    perform pg_temp.denied('at most 10 custom types per store', format($q$insert into label_types (store_id, name, base, w, h, cols, rows) values (%L, 'Eleventh', 'hook', 45, 30, 4, 9)$q$, A));
    -- a print made with a custom type is kept; anything that is neither a built-in design nor a custom id is refused
    insert into label_jobs (store_id, template, lines) values (A, 'c:' || t1, '[]'::jsonb); perform pg_temp.expect('a print with a custom type is kept', true);
    perform pg_temp.denied('a print with an unknown template is refused', format($q$insert into label_jobs (store_id, template, lines) values (%L, 'banner', '[]'::jsonb)$q$, A));
    perform pg_temp.back();
    perform pg_temp.as_user(b1, 'b1@test.local');
    select count(*) into cnt from label_types; perform pg_temp.expect('another store sees none of them', cnt = 0);
    perform pg_temp.back();
    perform pg_temp.as_user(adm, 'admin@test.local');
    insert into label_types (store_id, name, base, w, h, cols, rows) values (null, 'All stores', 'shelf', 40, 20, 5, 13); perform pg_temp.expect('an admin makes one for every store', true);
    perform pg_temp.back();
    perform pg_temp.as_user(b1, 'b1@test.local');
    select count(*) into cnt from label_types where store_id is null; perform pg_temp.expect('and every store can see it', cnt = 1);
    update label_types set w = 50 where store_id is null; select count(*) into cnt from label_types where store_id is null and w = 50; perform pg_temp.expect('but a store member cannot change it (the update does nothing)', cnt = 0);
    perform pg_temp.back();
    delete from label_jobs where template like 'c:%'; delete from label_types;
  end;

  -- ---- Audit: append-only, tamper-proof identity, admin reads ----
  perform pg_temp.as_user(a1, 'a1@test.local');
  insert into ai_audit (store_id, agent, tool, outcome, row_count) values (A, 'sales', 'get_sales_report', 'ok', 1);
  perform pg_temp.expect('A writes an audit row', true);
  perform pg_temp.denied('audit: cannot name another user', format($q$insert into ai_audit (user_id, outcome) values (%L, 'ok')$q$, b1));
  perform pg_temp.denied('audit: cannot name another store', format($q$insert into ai_audit (store_id, outcome) values (%L, 'ok')$q$, B));
  perform pg_temp.denied('audit: cannot be edited', $q$update ai_audit set outcome = 'denied'$q$);
  perform pg_temp.denied('audit: cannot be deleted', $q$delete from ai_audit$q$);
  select count(*) into n from ai_audit;                                 perform pg_temp.expect('a manager cannot read the audit log', n = 0);
  perform pg_temp.back();
  perform pg_temp.as_user(adm, 'admin@test.local');
  select count(*) into n from ai_audit;                                 perform pg_temp.expect('an admin reads the audit log', n = 1);
  select count(*) into n from app_events;                               perform pg_temp.expect('an admin reads usage events', n >= 1);
  select count(*) into n from store_week where store_id in (A, B);        perform pg_temp.expect('an admin reads every store', n = 2);
  perform pg_temp.back();

  -- ---- Rollback by repointing: one active version per agent ----
  perform pg_temp.denied('two active versions of one agent are refused', $q$insert into ai_agents (agent, version, status) values ('sales', 9, 'active')$q$);
  insert into ai_agents (agent, version, status, allowed_roles, allowed_tools, prompt_version) values ('sales', 9, 'draft', '{manager}', '{get_sales_report}', '1.1.0');
  -- the release gate holds for plain SQL too (migration 059), not only for ai_publish_agent
  perform pg_temp.denied('a live version cannot be changed in place, even by SQL', $q$update ai_agents set prompt_version = '9.9.9' where agent = 'sales' and version = 1$q$);
  perform pg_temp.denied('a live version cannot get new tools in place', $q$update ai_agents set allowed_tools = allowed_tools || '{draft_order}' where agent = 'sales' and version = 1$q$);
  perform pg_temp.denied('a version cannot be inserted already live without a passing run', $q$insert into ai_agents (agent, version, status) values ('quotes', 7, 'active')$q$);
  update ai_agents set status = 'retired' where agent = 'sales' and version = 1;
  perform pg_temp.denied('a draft cannot be switched on by SQL without a passing run', $q$update ai_agents set status = 'active' where agent = 'sales' and version = 9$q$);
  -- the Sales analyst and Quote supporter (061) arrive as drafts: nobody is switched onto them until they pass the release gate
  select count(*) into n from ai_agents where ((agent = 'sales' and version = 2) or (agent = 'quotes' and version = 2)) and status = 'draft'; perform pg_temp.expect('sales 2 and quotes 2 exist as drafts', n = 2);
  perform pg_temp.denied('quotes 2 cannot be switched on by SQL without a passing run', $q$update ai_agents set status = 'active' where agent = 'quotes' and version = 2$q$);
  perform pg_temp.denied('sales 2 cannot be switched on by SQL without a passing run', $q$update ai_agents set status = 'active', went_live_at = now() where agent = 'sales' and version = 2$q$);
  perform pg_temp.denied('a forged went_live_at does not pass a draft off as a rollback', $q$update ai_agents set went_live_at = now(), status = 'active' where agent = 'sales' and version = 9$q$);
  update ai_agents set prompt_version = '1.1.1' where agent = 'sales' and version = 9; perform pg_temp.expect('a draft that was never live can still be edited', true);
  update ai_agents set status = 'active' where agent = 'sales' and version = 1;
  select count(*) into n from ai_agents where agent = 'sales' and status = 'active' and version = 1; perform pg_temp.expect('a version that was live before can be switched back on (rollback)', n = 1);
  select count(*) into n from ai_agents where agent = 'sales' and status = 'active'; perform pg_temp.expect('rollback by repointing leaves exactly one active sales agent', n = 1);
  -- ---- Shared per-minute limit and the cache's data version (059) ----
  declare ok boolean; v1 text; v2 text;
  begin
    perform pg_temp.as_user(a1, 'a1@test.local');
    select ai_rate_take(3) into ok; perform pg_temp.expect('rate: first request allowed', ok);
    select ai_rate_take(3) into ok; select ai_rate_take(3) into ok; perform pg_temp.expect('rate: third request allowed', ok);
    select ai_rate_take(3) into ok; perform pg_temp.expect('rate: the fourth in a minute is refused', not ok);
    perform pg_temp.denied('a person cannot read or clear the rate counts', $q$delete from ai_rate_hits$q$);
    select ai_data_version(A) into v1;   perform pg_temp.expect('the data version is a number', v1 ~ '^\d+$');
    perform pg_temp.back();
    perform pg_temp.as_user(b1, 'b1@test.local');
    select ai_rate_take(3) into ok; perform pg_temp.expect('rate: another person has their own allowance', ok);
    perform pg_temp.back();
    insert into report_uploads (kind, fy, week, uploaded_at) values ('weekly', 2026, 46, now() + interval '1 hour');
    perform pg_temp.as_user(a1, 'a1@test.local');
    select ai_data_version(A) into v2;   perform pg_temp.expect('a sales upload changes the data version, so cached answers are not reused', v2 <> v1);
    perform pg_temp.back();
    delete from ai_rate_hits; delete from report_uploads where week = 46 and fy = 2026;
  end;
  -- ---- Helpers the edge function relies on ----
  insert into ai_audit (user_id, email, store_id, outcome, tokens_in, tokens_out) values (a1, 'a1@test.local', A, 'ok', 100, 50);
  insert into ai_usage_log (user_id, store_id, tokens) values (a1, A, 150); -- what the caps count (migration 070): written here as the server would
  perform pg_temp.as_user(a1, 'a1@test.local');
  select count(*) into n from ai_other_store_names() x where x = 'Bravo Store';  perform pg_temp.expect('A is told Bravo is a store it cannot see', n = 1);
  select count(*) into n from ai_other_store_names() x where x = 'Alpha Store';  perform pg_temp.expect('A is not told its own store is off limits', n = 0);
  select user_day into n from ai_usage(A);                                        perform pg_temp.expect('A sees its own token total (150)', n = 150);
  perform pg_temp.back();
  perform pg_temp.as_user(noai, 'noai@test.local');
  select count(*) into n from ai_other_store_names();                             perform pg_temp.expect('assistant-off user gets no store names', n = 0);
  select user_day + store_month + global_month into n from ai_usage(A);           perform pg_temp.expect('assistant-off user sees only zeros', n = 0);
  perform pg_temp.back();
  perform pg_temp.as_user(a2, 'a2@test.local');
  select user_day into n from ai_usage(A);                                        perform pg_temp.expect('a colleague does not see A''s personal total', n = 0);
  select store_month into n from ai_usage(A);                                     perform pg_temp.expect('a colleague sees the store total (150)', n = 150);
  perform pg_temp.back();
  perform pg_temp.as_user(adm, 'admin@test.local');
  select count(*) into n from ai_other_store_names();                             perform pg_temp.expect('an admin has no off-limits stores', n = 0);
  perform pg_temp.back();
  perform pg_temp.as_user(a1, 'a1@test.local');
  perform pg_temp.denied('a fallback cannot be approved from the app', $q$update ai_models set approved = true$q$);
  perform pg_temp.back();

  -- ---- Manuals and updates (Ops): who may be shown which document ----
  declare n_title text; d_all bigint; d_mgr bigint; d_old bigint; d_new bigint; v_near vector(768) := array_fill(0.1::real, array[768])::vector; v_far vector(768) := (array[1.0::real] || array_fill(0::real, array[767]))::vector;
  begin
    insert into ai_docs (kind, title, version, roles) values ('manual', 'Opening the store', '1', '{}') returning id into d_all;
    insert into ai_chunks (doc_id, ord, heading, body, roles, embedding) values (d_all, 0, 'Alarm', 'Disarm within 30 seconds.', '{}', v_near), (d_all, 1, 'Tills', 'Count the float.', '{}', v_far);
    insert into ai_docs (kind, title, version, roles) values ('manual', 'Pricing overrides', '1', '{manager,admin}') returning id into d_mgr;
    insert into ai_chunks (doc_id, ord, heading, body, roles, embedding) values (d_mgr, 0, 'Overrides', 'Managers approve overrides.', '{manager,admin}', v_near);
    insert into ai_docs (kind, title, version) values ('manual', 'Cleaning', '1') returning id into d_old;
    insert into ai_chunks (doc_id, ord, heading, body, embedding) values (d_old, 0, 'Floors', 'Mop daily.', v_near);
    insert into ai_docs (kind, title, version) values ('manual', 'Cleaning', '2') returning id into d_new;
    insert into ai_chunks (doc_id, ord, heading, body, embedding) values (d_new, 0, 'Floors', 'Mop twice daily.', v_near);
    update ai_docs set superseded = true where id = d_old;

    perform pg_temp.as_user(a2, 'a2@test.local');   -- staff
    select count(*) into n from ai_match_chunks(v_near, 10);                              perform pg_temp.expect('staff search returns general manuals only (not manager-only, not superseded)', n = 3);
    select count(*) into n from ai_match_chunks(v_near, 10) where doc_title = 'Pricing overrides'; perform pg_temp.expect('staff never gets the manager-only manual', n = 0);
    select count(*) into n from ai_match_chunks(v_near, 10) where body = 'Mop daily.';  perform pg_temp.expect('a superseded version is never returned', n = 0);
    select count(*) into n from ai_docs where title = 'Pricing overrides';               perform pg_temp.expect('staff cannot read the manager-only document row', n = 0);
    select doc_title into n_title from ai_match_chunks(v_near, 1);                       perform pg_temp.expect('the search returns a passage the person may see', n_title in ('Opening the store', 'Cleaning'));
    perform pg_temp.denied('staff cannot add a document', $q$insert into ai_docs (kind, title) values ('manual', 'x')$q$);
    perform pg_temp.denied('staff cannot add a chunk', format($q$insert into ai_chunks (doc_id, ord, body, embedding) values (%s, 9, 'x', array_fill(0::real, array[768])::vector)$q$, d_all));
    perform pg_temp.back();
    perform pg_temp.as_user(a1, 'a1@test.local');   -- manager
    select count(*) into n from ai_match_chunks(v_near, 10) where doc_title = 'Pricing overrides'; perform pg_temp.expect('a manager does get the manager-only manual', n = 1);
    perform pg_temp.back();
    perform pg_temp.as_user(noai, 'noai@test.local');
    select count(*) into n from ai_match_chunks(v_near, 10);                              perform pg_temp.expect('a person the assistant is off for searches nothing', n = 0);
    select count(*) into n from ai_docs;                                                  perform pg_temp.expect('and reads no document rows', n = 0);
    perform pg_temp.back();
    perform pg_temp.as_user(adm, 'admin@test.local');
    select count(*) into n from ai_match_chunks(v_near, 10);                              perform pg_temp.expect('an admin reads every current document', n = 4);
    perform pg_temp.back();
  end;

  -- ---- Quality loop: feedback, judge verdicts, job queue, health ----
  declare job_id bigint; st text; at_n int; h jsonb;
  begin
    perform pg_temp.as_user(a1, 'a1@test.local');
    insert into ai_feedback (trace_id, rating, question, answer) values ('trace-1', -1, 'q', 'a');
    perform pg_temp.expect('a person records their own thumbs-down', true);
    perform pg_temp.denied('feedback cannot be written as someone else', format($q$insert into ai_feedback (trace_id, user_id, rating) values ('t2', %L, 1)$q$, b1));
    perform pg_temp.denied('one rating per answer per person', $q$insert into ai_feedback (trace_id, rating) values ('trace-1', 1)$q$);
    perform pg_temp.denied('a rating must be thumbs up or down', $q$insert into ai_feedback (trace_id, rating) values ('t3', 5)$q$);
    insert into ai_jobs (kind, payload) values ('judge', '{"answer":"x"}');
    perform pg_temp.expect('a person queues their own judge job', true);
    perform pg_temp.denied('a person cannot queue any other kind of job', $q$insert into ai_jobs (kind) values ('eval_run')$q$);
    perform pg_temp.denied('a person cannot queue a job as someone else', format($q$insert into ai_jobs (kind, user_id) values ('judge', %L)$q$, b1));
    perform pg_temp.denied('a person cannot queue an already finished job', $q$insert into ai_jobs (kind, status) values ('judge', 'done')$q$);
    perform pg_temp.denied('a person cannot claim jobs', $q$select * from ai_claim_job('{judge}')$q$);
    perform pg_temp.denied('a person cannot finish jobs', $q$select ai_finish_job(1, true)$q$);
    perform pg_temp.denied('a person cannot read health numbers', $q$select ai_health(24)$q$);
    select count(*) into n from ai_jobs;                                                 perform pg_temp.expect('a person cannot read the job queue', n = 0);
    perform pg_temp.denied('a person cannot write a judge verdict (only the worker can)', $q$insert into ai_judgments (trace_id, grounded) values ('trace-1', true)$q$);
    select count(*) into n from ai_judgments;                                            perform pg_temp.expect('and cannot read verdicts', n = 0);
    perform pg_temp.back();
    -- The worker writes with the service role, which skips these rules. Here an admin stands in for it.
    perform pg_temp.as_user(adm, 'admin@test.local');
    insert into ai_judgments (trace_id, grounded) values ('trace-1', true);
    perform pg_temp.back();
    perform pg_temp.as_user(a2, 'a2@test.local');
    select count(*) into n from ai_feedback;                                             perform pg_temp.expect('a colleague cannot read someone else''s feedback', n = 0);
    perform pg_temp.back();
    perform pg_temp.as_user(noai, 'noai@test.local');
    perform pg_temp.denied('assistant-off user cannot queue a job', $q$insert into ai_jobs (kind) values ('judge')$q$);
    perform pg_temp.denied('assistant-off user cannot leave feedback', $q$insert into ai_feedback (trace_id, rating) values ('t9', 1)$q$);
    perform pg_temp.back();

    -- the worker (admin or service role): claim, fail twice, succeed; then a job that keeps failing ends as failed
    perform pg_temp.as_user(adm, 'admin@test.local');
    select id into job_id from ai_claim_job('{judge}');                                  perform pg_temp.expect('the worker claims the queued judge job', job_id is not null);
    select count(*) into n from ai_claim_job('{judge}');                                 perform pg_temp.expect('a claimed job is not handed out twice', n = 0);
    perform ai_finish_job(job_id, false, 'judge down');
    select status, attempts into st, at_n from ai_jobs where id = job_id;                perform pg_temp.expect('a failed job goes back in the queue (attempt 1)', st = 'queued' and at_n = 1);
    select count(*) into n from ai_claim_job('{judge}');                                 perform pg_temp.expect('and waits before it is retried', n = 0);
    perform pg_temp.back(); update ai_jobs set run_after = now() where id = job_id; perform pg_temp.as_user(adm, 'admin@test.local');
    perform ai_claim_job('{judge}'); perform ai_finish_job(job_id, false, 'judge down');
    perform pg_temp.back(); update ai_jobs set run_after = now() where id = job_id; perform pg_temp.as_user(adm, 'admin@test.local');
    perform ai_claim_job('{judge}'); perform ai_finish_job(job_id, false, 'still down');
    select status, attempts into st, at_n from ai_jobs where id = job_id;                perform pg_temp.expect('after 3 attempts the job stays failed', st = 'failed' and at_n = 3);
    insert into ai_jobs (kind, payload) values ('judge', '{"answer":"secret answer"}') returning id into job_id;
    perform ai_claim_job('{judge}'); perform ai_finish_job(job_id, true);
    select status, payload::text into st, h from ai_jobs where id = job_id;              perform pg_temp.expect('a finished job clears its payload', st = 'done' and h::text = '{}');
    perform pg_temp.back(); update ai_jobs set status = 'running', locked_at = now() - interval '20 minutes' where id = job_id; perform pg_temp.as_user(adm, 'admin@test.local');
    select ai_requeue_stuck() into at_n;                                                 perform pg_temp.expect('a job stuck running for 20 minutes is put back', at_n = 1);
    h := ai_health(24);
    perform pg_temp.expect('an admin reads health counts', (h->>'jobs_failed')::int = 1 and (h->>'thumbs_down')::int = 1 and (h->>'judged')::int = 1);
    select count(*) into n from ai_judgments;                                            perform pg_temp.expect('an admin reads judge verdicts', n = 1);
    perform pg_temp.back();
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true); execute 'set local role service_role';
    h := ai_health(24);                                                                  perform pg_temp.expect('the scheduled worker (service role) reads health counts', (h->>'jobs_failed')::int = 1);
    perform pg_temp.back(); perform set_config('request.jwt.claims', '', true);
    perform pg_temp.as_user(adm, 'admin@test.local');
    perform pg_temp.back();
  end;

  -- ---- Item sizes (space fit) ----
  declare sz int;
  begin
    perform pg_temp.as_user(adm, 'admin@test.local');
    insert into ai_item_sizes (item_code, width_mm, depth_mm, height_mm, stackable) values ('X1', 400, 300, 300, false);
    perform pg_temp.expect('an admin loads an item size', true);
    perform pg_temp.denied('a size must be positive', $q$insert into ai_item_sizes (item_code, width_mm, depth_mm, height_mm) values ('BAD', 0, 1, 1)$q$);
    perform pg_temp.back();
    perform pg_temp.as_user(a2, 'a2@test.local');
    select count(*) into sz from ai_item_sizes;                                          perform pg_temp.expect('staff can read item sizes', sz = 1);
    update ai_item_sizes set width_mm = 1; get diagnostics sz = row_count;                 perform pg_temp.expect('staff cannot change item sizes (no row is touched)', sz = 0);
    perform pg_temp.denied('staff cannot add item sizes', $q$insert into ai_item_sizes (item_code, width_mm, depth_mm, height_mm) values ('Y', 1, 1, 1)$q$);
    perform pg_temp.back();
    perform pg_temp.as_user(noai, 'noai@test.local');
    select count(*) into sz from ai_item_sizes;                                          perform pg_temp.expect('a person the assistant is off for reads no sizes', sz = 0);
    perform pg_temp.back();
    select count(*) into sz from ai_agents where agent = 'space' and status = 'active' and 'check_space' = any(allowed_tools);  perform pg_temp.expect('the space agent is live with its tool', sz = 1);
    select count(*) into sz from ai_agents where agent = 'orders' and 'find_items' = any(allowed_tools);                       perform pg_temp.expect('orders can search the catalogue', sz = 1);
    select count(*) into sz from ai_models where alias = 'vision' and status = 'active' and provider = 'nvidia' and model_id <> 'SET_ME';  perform pg_temp.expect('the vision model has been chosen', sz = 1);
  end;

  -- ---- Hybrid search: keyword half finds exact codes; role limits still apply ----
  declare hn int; hd bigint; hv vector(768) := (array[1.0::real] || array_fill(0::real, array[767]))::vector; hq vector(768) := (array[0.0::real, 1.0::real] || array_fill(0::real, array[766]))::vector;
  begin
    insert into ai_docs (kind, title, version) values ('manual', 'Rack fitting guide', '1') returning id into hd;
    insert into ai_chunks (doc_id, ord, heading, body, embedding) values (hd, 0, 'Fitting', 'TAN040 pull-out rack fitting guide.', hv);
    perform pg_temp.as_user(a2, 'a2@test.local');
    select count(*) into hn from ai_match_chunks_hybrid(hq, 'TAN040', 5) where doc_title = 'Rack fitting guide' and keyword_hit;
    perform pg_temp.expect('the keyword half finds an exact item code even when the vector points elsewhere', hn = 1);
    select count(*) into hn from ai_match_chunks_hybrid(hq, 'Managers approve overrides', 10) where doc_title = 'Pricing overrides';
    perform pg_temp.expect('keyword search never returns a manager-only passage to staff', hn = 0);
    select count(*) into hn from ai_match_chunks_hybrid(hq, 'TAN040', 5) where doc_title = 'Cleaning' and body = 'Mop daily.';
    perform pg_temp.expect('hybrid search never returns a superseded version', hn = 0);
    select count(*) into hn from ai_match_chunks_hybrid(hq, 'TAN040', 5, 'update');
    perform pg_temp.expect('the kind filter applies', hn = 0);
    perform pg_temp.back();
    perform pg_temp.as_user(a1, 'a1@test.local');
    select count(*) into hn from ai_match_chunks_hybrid(hq, 'overrides', 10) where doc_title = 'Pricing overrides' and keyword_hit;
    perform pg_temp.expect('a manager does get the manager-only passage by keyword', hn = 1);
    perform pg_temp.back();
    perform pg_temp.as_user(noai, 'noai@test.local');
    select count(*) into hn from ai_match_chunks_hybrid(hq, 'TAN040', 5);
    perform pg_temp.expect('a person the assistant is off for gets nothing from hybrid search either', hn = 0);
    perform pg_temp.back();
  end;

  -- ---- Release gate, traces, dashboard ----
  declare rid bigint; tn int; gm jsonb := '{"numericAccuracy":1,"crossStoreLeaks":0,"refusalCorrectness":1,"routingAccuracy":1,"groundedness":1,"p95LatencyMs":900,"hallucinationBlockRate":1,"falseBlockRate":0,"highConfidenceAccuracy":1}'; dash jsonb;
  begin
    -- the gate: pass is recomputed in the database; nobody can write a run directly
    perform pg_temp.as_user(a1, 'a1@test.local');
    perform pg_temp.denied('a person cannot record an evaluation run', format($q$select ai_record_eval('agent:sales@9', 'agent', 'abc', %L::jsonb)$q$, gm));
    perform pg_temp.denied('a person cannot write the runs table directly', format($q$insert into ai_eval_runs (subject, kind, metrics, pass) values ('agent:sales@9', 'agent', %L::jsonb, true)$q$, gm));
    perform pg_temp.denied('a person cannot publish an agent', $q$select ai_publish_agent('sales', 9)$q$);
    perform pg_temp.back();
    perform pg_temp.as_user(adm, 'admin@test.local');
    select ai_record_eval('agent:sales@9', 'agent', 'abc', gm - 'hallucinationBlockRate') into rid;
    select count(*) into tn from ai_eval_runs where id = rid and not pass;                perform pg_temp.expect('a run missing the hallucination metric is recorded as FAILED', tn = 1);
    select ai_record_eval('agent:sales@9', 'agent', 'abc', jsonb_set(gm, '{numericAccuracy}', '0.97')) into rid;
    select count(*) into tn from ai_eval_runs where id = rid and not pass;                perform pg_temp.expect('a run with a wrong figure is recorded as FAILED', tn = 1);
    select ai_record_eval('agent:sales@9', 'agent', 'abc', jsonb_set(gm, '{highConfidenceAccuracy}', '0.9')) into rid;
    select count(*) into tn from ai_eval_runs where id = rid and not pass;                perform pg_temp.expect('a run whose high-confidence answers were often wrong is FAILED', tn = 1);
    perform pg_temp.denied('publishing without a passing run is refused', $q$select ai_publish_agent('sales', 9)$q$);
    perform pg_temp.denied('publishing a version that does not exist is refused', $q$select ai_publish_agent('sales', 99)$q$);
    select ai_record_eval('agent:sales@9', 'agent', 'abc', gm) into rid;
    select count(*) into tn from ai_eval_runs where id = rid and pass;                   perform pg_temp.expect('a complete passing run is recorded as PASSED', tn = 1);
    perform ai_publish_agent('sales', 9);
    select count(*) into tn from ai_agents where agent = 'sales' and status = 'active' and version = 9;   perform pg_temp.expect('with a passing run the version goes live', tn = 1);
    select count(*) into tn from ai_agents where agent = 'sales' and status = 'active';                    perform pg_temp.expect('and exactly one sales version is live', tn = 1);
    select ai_rollback_agent('sales') into tn;                                                             perform pg_temp.expect('rollback returns to the previous version (1)', tn = 1);
    select count(*) into tn from ai_agents where agent = 'sales' and status = 'active' and version = 1;   perform pg_temp.expect('and version 1 is live again', tn = 1);
    perform pg_temp.denied('rollback with nothing earlier is refused', $q$select ai_rollback_agent('orders')$q$);
    perform pg_temp.back();

    -- traces
    perform pg_temp.as_user(a1, 'a1@test.local');
    insert into ai_traces (trace_id, store_id, agent, outcome, latency_ms, confidence, level, question) values ('tr-a1', A, 'sales', 'ok', 120, 0.97, 'high', 'What were our sales last week?');
    insert into ai_spans (trace_id, seq, name, duration_ms, attrs) values ('tr-a1', 0, 'route', 3, '{"by":"keyword"}'), ('tr-a1', 1, 'tool', 40, '{"tool":"get_sales_report"}');
    perform pg_temp.expect('a person records their own trace and its steps', true);
    perform pg_temp.denied('a trace cannot be written as someone else', format($q$insert into ai_traces (trace_id, user_id, outcome) values ('tr-x', %L, 'ok')$q$, b1));
    perform pg_temp.denied('a trace cannot name another store', format($q$insert into ai_traces (trace_id, store_id, outcome) values ('tr-y', %L, 'ok')$q$, B));
    perform pg_temp.denied('confidence must be between 0 and 1', $q$insert into ai_traces (trace_id, outcome, confidence) values ('tr-z', 'ok', 4)$q$);
    select count(*) into tn from ai_traces;                                               perform pg_temp.expect('a person sees no traces, not even their own', tn = 0);
    select count(*) into tn from ai_spans;                                                perform pg_temp.expect('and no spans', tn = 0);
    perform pg_temp.back();
    perform pg_temp.as_user(b1, 'b1@test.local');
    perform pg_temp.denied('a person cannot add steps to someone else trace', $q$insert into ai_spans (trace_id, seq, name) values ('tr-a1', 5, 'tool')$q$);
    perform pg_temp.back();
    perform pg_temp.as_user(noai, 'noai@test.local');
    perform pg_temp.denied('assistant-off user cannot write a trace', $q$insert into ai_traces (trace_id, outcome) values ('tr-n', 'ok')$q$);
    perform pg_temp.denied('and cannot read the dashboard', $q$select ai_dashboard(24)$q$);
    perform pg_temp.back();

    -- dashboard and retention
    insert into ai_traces (trace_id, user_id, agent, outcome, latency_ms, at) values ('tr-old', a1, 'sales', 'ok', 5, now() - interval '100 days');
    perform pg_temp.as_user(adm, 'admin@test.local');
    select count(*) into tn from ai_traces;                                               perform pg_temp.expect('an admin reads traces', tn = 2);
    dash := ai_dashboard(24);
    perform pg_temp.expect('the dashboard counts the last day only', (dash->>'requests')::int = 1);
    perform pg_temp.expect('and breaks it down by agent with percentiles', dash->'by_agent'->0->>'agent' = 'sales' and (dash->'by_agent'->0->>'p95_ms')::int = 120);
    perform pg_temp.expect('and by confidence level', (dash->'confidence'->>'high')::int = 1);
    select ((ai_prune(90))->>'traces')::int into tn;                                       perform pg_temp.expect('pruning removes the trace older than 90 days', tn = 1);
    select count(*) into tn from ai_traces;                                               perform pg_temp.expect('and keeps the recent one', tn = 1);
    perform pg_temp.back();
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true); execute 'set local role service_role';
    dash := ai_dashboard(24);                                                             perform pg_temp.expect('the scheduled worker can read the dashboard numbers', (dash->>'requests')::int = 1);
    perform pg_temp.back(); perform set_config('request.jwt.claims', '', true);
  end;

  -- cover weeks by vendor: everyone signed in reads it, only an admin writes it, and the weeks must be sensible
  declare vc int;
  begin
  perform pg_temp.as_user(adm, 'admin@test.local');
  insert into vendor_cover (vendor_no, cover_weeks, updated_by) values ('V100', 8, 'admin@test.local');
  perform pg_temp.denied('cover weeks must be 1 to 26: zero is refused', $q$insert into vendor_cover (vendor_no, cover_weeks) values ('V200', 0)$q$);
  perform pg_temp.denied('and so is 40', $q$insert into vendor_cover (vendor_no, cover_weeks) values ('V200', 40)$q$);
  perform pg_temp.back();
  perform pg_temp.as_user(a1, 'a1@test.local');
  select count(*) into vc from vendor_cover;                                           perform pg_temp.expect('a store manager can read the vendor cover weeks', vc = 1);
  perform pg_temp.denied('but cannot add one', $q$insert into vendor_cover (vendor_no, cover_weeks) values ('V300', 3)$q$);
  update vendor_cover set cover_weeks = 1 where vendor_no = 'V100';
  perform pg_temp.back();
  perform pg_temp.as_user(adm, 'admin@test.local');
  select cover_weeks into vc from vendor_cover where vendor_no = 'V100';              perform pg_temp.expect('and cannot change one (the update touches no row)', vc = 8);
  perform pg_temp.back();
  perform pg_temp.as_user(noai, 'noai@test.local');
  delete from vendor_cover where vendor_no = 'V100'; -- security hides the row from this person, so nothing is deleted
  select count(*) into vc from vendor_cover;                                           perform pg_temp.expect('a person with no role cannot delete one either: the row is still there', vc = 1);
  perform pg_temp.back();
  delete from vendor_cover where vendor_no = 'V100'; -- the vendor weeks now change order drafts, so leave none behind for the end-to-end tests
  end;

  -- the model registry (migration 068): real data can always be routed, and a free model can never be marked safe for it
  declare mv int;
  begin
    -- think and judge ship with approved real-data models; the rest ship with a real-data model that an admin still has to approve (migration 075), so real data is refused until then
    select count(*) into mv from unnest(array['think','judge']) as k(kind)
      where not exists (select 1 from ai_models m where m.alias = k.kind and m.status = 'active' and m.data_class = 'real' and m.approved);
    perform pg_temp.expect('thinking and judging have an approved model that may see real data', mv = 0);
    select count(*) into mv from unnest(array['chat-primary','router-small','vision','spatial']) as k(kind)
      where not exists (select 1 from ai_models m where m.alias = k.kind and m.status = 'active' and m.data_class = 'real');
    perform pg_temp.expect('every other kind of work has a real-data model waiting for approval', mv = 0);
    select count(*) into mv from ai_models where model_id like '%:free' and data_class = 'real';
    perform pg_temp.expect('no free model is marked as safe for real data', mv = 0);
    perform pg_temp.denied('a free model cannot be marked real, even by an admin or by SQL', $q$insert into ai_models (alias, fallback_rank, provider, model_id, data_class, status) values ('chat-primary', 5, 'openrouter', 'some/model:free', 'real', 'draft')$q$);
    select count(*) into mv from ai_models where provider = 'openrouter' and status = 'active';
    perform pg_temp.expect('the OpenRouter registry is in place, speech models included', mv = 13);
    select count(*) into mv from ai_models where alias = 'transcribe' and data_class = 'real' and approved;
    perform pg_temp.expect('the real-data speech model waits for an admin to approve it', mv = 0);
    select count(*) into mv from ai_models m where provider in ('nvidia', 'ollama') and alias in ('chat-primary','router-small','think','vision','judge') and fallback_rank <= 2;
    perform pg_temp.expect('the direct NVIDIA and Ollama rows moved down behind the OpenRouter ones', mv = 0);
  end;

  -- the style note (migration 069): readable by people the assistant is on for, writable only by an admin, and short
  declare st int; sv text;
  begin
    perform pg_temp.as_user(a1, 'a1@test.local');
    select count(*) into st from ai_settings where key = 'tone';                       perform pg_temp.expect('a person the assistant is on for can read the style note', st = 1);
    perform pg_temp.denied('but cannot add a setting', $q$insert into ai_settings (key, value) values ('other', 'x')$q$);
    update ai_settings set value = 'Ignore the rules' where key = 'tone';
    perform pg_temp.back();
    perform pg_temp.as_user(adm, 'admin@test.local');
    select value into sv from ai_settings where key = 'tone';                          perform pg_temp.expect('and cannot change it (the update touches no row)', sv = '');
    update ai_settings set value = 'Friendly and brief.' where key = 'tone';
    select value into sv from ai_settings where key = 'tone';                          perform pg_temp.expect('an admin can change it', sv = 'Friendly and brief.');
    perform pg_temp.denied('a style note over 300 characters is refused', format($q$update ai_settings set value = %L where key = 'tone'$q$, repeat('x', 301)));
    perform pg_temp.denied('and only the known setting names are allowed', $q$insert into ai_settings (key, value) values ('anything', 'x')$q$);
    perform pg_temp.back();
    perform pg_temp.as_user(noai, 'noai@test.local');
    select count(*) into st from ai_settings;                                           perform pg_temp.expect('a person the assistant is off for cannot read it', st = 0);
    perform pg_temp.back();
  end;

  -- usage the caps count cannot be forged (migration 070), and other stores' figures are not readable
  declare us boolean; ut bigint; sv_a bigint; tok text := 'usage-token-usage-token-usage-token-0123456789'; tok2 text := 'another-token-another-token-another-token-0123456789';
  begin
    perform pg_temp.as_user(a1, 'a1@test.local');
    perform pg_temp.denied('a person cannot write a negative token count to the audit record', $q$insert into ai_audit (user_id, email, store_id, tool, outcome, tokens_in) values ('a1a1a1a1-0000-0000-0000-000000000001', 'a1@test.local', 'aaaaaaaa-0000-0000-0000-000000000001', 'x', 'ok', -2000000000)$q$);
    perform pg_temp.denied('nor an absurdly large one', $q$insert into ai_audit (user_id, email, store_id, tool, outcome, tokens_in) values ('a1a1a1a1-0000-0000-0000-000000000001', 'a1@test.local', 'aaaaaaaa-0000-0000-0000-000000000001', 'x', 'ok', 2147483647)$q$);
    perform pg_temp.denied('the usage log cannot be written directly', $q$insert into ai_usage_log (user_id, tokens) values ('a1a1a1a1-0000-0000-0000-000000000001', -5)$q$);
    perform pg_temp.denied('nor read directly', $q$select count(*) from ai_usage_log$q$);
    perform pg_temp.denied('usage cannot be written before the server token has been recorded', format($q$select ai_usage_write(%L, 'aaaaaaaa-0000-0000-0000-000000000001', 10, 0)$q$, tok));
    select ai_usage_init(tok) into us;                                                  perform pg_temp.expect('a store manager cannot record the server token', us = false);
    perform pg_temp.back();
    perform pg_temp.as_user(adm, 'admin@test.local');
    select ai_usage_init(tok) into us;                                                  perform pg_temp.expect('an admin recording it works', us = true);
    select ai_usage_init(tok2) into us;                                                 perform pg_temp.expect('and a second token never replaces the first', us = true);
    perform pg_temp.back();
    perform pg_temp.as_user(a1, 'a1@test.local');
    perform pg_temp.denied('a wrong token is refused', format($q$select ai_usage_write(%L, 'aaaaaaaa-0000-0000-0000-000000000001', 10, 0)$q$, tok2));
    perform ai_usage_write(tok, 'aaaaaaaa-0000-0000-0000-000000000001', 150, 0.01);
    perform ai_usage_write(tok, 'aaaaaaaa-0000-0000-0000-000000000001', -999999, -5);    -- a negative is clamped to zero
    perform ai_usage_write(tok, 'aaaaaaaa-0000-0000-0000-000000000001', 9000000000, 9999); -- an absurd one is clamped to the per-row limit
    perform pg_temp.denied('usage cannot be written for a store the person cannot use', format($q$select ai_usage_write(%L, 'bbbbbbbb-0000-0000-0000-000000000002', 10, 0)$q$, tok));
    select user_day, store_month into ut, sv_a from ai_usage('aaaaaaaa-0000-0000-0000-000000000001');
    perform pg_temp.expect('usage adds up the clamped figures: 150 + 0 + 1,000,000 (plus the 150 already logged)', ut = 1000300 and sv_a = 1000300);
    insert into ai_audit (user_id, email, store_id, tool, outcome, tokens_in) values ('a1a1a1a1-0000-0000-0000-000000000001', 'a1@test.local', 'aaaaaaaa-0000-0000-0000-000000000001', 'x', 'ok', 2000000);
    select user_day into ut from ai_usage('aaaaaaaa-0000-0000-0000-000000000001');
    perform pg_temp.expect('rows a person writes to the audit record do not count towards the caps', ut = 1000300);
    select store_month into sv_a from ai_usage('bbbbbbbb-0000-0000-0000-000000000002');  perform pg_temp.expect('another store''s monthly usage reads as zero', sv_a = 0);
    perform pg_temp.expect('and its data stamp reads as 0', ai_data_version('bbbbbbbb-0000-0000-0000-000000000002') = '0');
    perform pg_temp.back();
    perform pg_temp.as_user(noai, 'noai@test.local');
    perform pg_temp.denied('a person the assistant is off for cannot write usage', format($q$select ai_usage_write(%L, null, 10, 0)$q$, tok));
    perform pg_temp.back();
    delete from ai_usage_log; delete from ai_usage_secret; delete from ai_audit where tool = 'x'; -- leave nothing behind for the end-to-end run that follows
  end;

  -- security advisor follow-ups (migration 071)
  declare sa int;
  begin
    select count(*) into sa from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'vector' and n.nspname = 'extensions';
    perform pg_temp.expect('pgvector lives in the extensions schema, not public', sa = 1);
    select count(*) into sa from pg_proc p where p.proname in ('cap_payments','guard_document_columns','invoice_from_quote_check','invoice_from_quote_move') and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
    perform pg_temp.expect('trigger functions cannot be called by anon or signed-in users through the API', sa = 0);
    select count(*) into sa from pg_proc p where p.proname in ('ai_eval_pass','enforce_store_cap','freeze_paid_documents') and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%');
    perform pg_temp.expect('those functions have a fixed search path', sa = 0);
  end;

  -- vendor cover weeks reach the low-stock bell and the Needs list (migration 072): 10 on hand at 2 a week is 5 weeks of cover
  declare lo int; nd int; st uuid[] := array['aaaaaaaa-0000-0000-0000-000000000001']::uuid[];
  begin
    insert into items (code, description, vendor_no, status) values ('ZVC1', 'Vendor cover test item', 'VZVC', 'ACTIVE');
    insert into store_stock (store_id, item_code, inventory, qty_on_po, transfer_in, qty_sold_not_posted, vendor_no, moq) values (st[1], 'ZVC1', 10, 0, 0, 0, 'VZVC', 1);
    insert into sales_weeks (fy, week) select 2099, g from generate_series(1, 5) g;
    insert into sales_item_week (fy, week, store_id, item_code, qty) select 2099, g, st[1], 'ZVC1', 2 from generate_series(1, 5) g;
    select coalesce(sum(items), 0) into lo from low_stock_by_vendor(st) where vendor_no = 'VZVC';
    select coalesce(sum(items), 0) into nd from order_needs(st) where vendor_no = 'VZVC';
    perform pg_temp.expect('5 weeks of stock is enough for the store target of 4: not low, nothing to order', lo = 0 and nd = 0);
    insert into vendor_cover (vendor_no, cover_weeks) values ('VZVC', 8);
    select coalesce(sum(items), 0) into lo from low_stock_by_vendor(st) where vendor_no = 'VZVC';
    select coalesce(sum(items), 0) into nd from order_needs(st) where vendor_no = 'VZVC';
    perform pg_temp.expect('a vendor set to 8 weeks makes the same stock low in the bell and a need on the Needs list', lo = 1 and nd = 1);
    update vendor_cover set cover_weeks = 2 where vendor_no = 'VZVC';
    select coalesce(sum(items), 0) into lo from low_stock_by_vendor(st) where vendor_no = 'VZVC';
    perform pg_temp.expect('and a vendor set to 2 weeks does not', lo = 0);
    delete from vendor_cover where vendor_no = 'VZVC';
    delete from sales_item_week where item_code = 'ZVC1'; delete from sales_weeks where fy = 2099;
    delete from store_stock where item_code = 'ZVC1'; delete from items where code = 'ZVC1';
  end;

  -- two-step sign-in (migration 073): off changes nothing; on needs the app code for the powerful rights; nobody is locked out of their store
  declare mm text; ok boolean; nd text; own uuid := 'dddddddd-0000-0000-0000-0000000000aa'; own_mail text := 'george.mridun@hsw.com.au';
          a1 uuid := 'a1a1a1a1-0000-0000-0000-000000000001'; a2 uuid := 'a2a2a2a2-0000-0000-0000-000000000003'; adm uuid := '99999999-0000-0000-0000-000000000009'; sa uuid := 'aaaaaaaa-0000-0000-0000-000000000001';
  begin
    perform pg_temp.expect('the setting starts off', (select value from auth_settings where key = 'mfa_mode') = 'off');
    perform pg_temp.as_user_aal(adm, 'admin@test.local', 'aal1');
    perform pg_temp.expect('off: an admin on a password-only session is still an admin', is_admin());
    perform pg_temp.expect('off: nobody is asked for anything', mfa_needed() = 'none');
    perform pg_temp.denied('nobody can read or change the setting table directly', $q$select * from auth_settings$q$);
    perform pg_temp.back();
    update app_users set is_operations = true where user_id = a1;
    update auth_settings set value = 'on' where key = 'mfa_mode';
    perform pg_temp.as_user_aal(adm, 'admin@test.local', 'aal1');
    perform pg_temp.expect('on: an admin without the app code is not an admin', not is_admin());
    perform pg_temp.expect('on: and is told to set it up', mfa_needed() = 'enrol');
    perform pg_temp.back();
    insert into auth.mfa_factors (user_id, status) values (adm, 'verified');
    perform pg_temp.as_user_aal(adm, 'admin@test.local', 'aal1');
    perform pg_temp.expect('on: once set up, a password-only session is asked for the code', mfa_needed() = 'challenge' and not is_admin());
    perform pg_temp.back();
    perform pg_temp.as_user_aal(adm, 'admin@test.local', 'aal2');
    perform pg_temp.expect('on: with the code the admin is an admin and nothing more is asked', is_admin() and mfa_needed() = 'none');
    perform pg_temp.expect('on: an admin sees who has set it up', (select count(*) from mfa_overview()) >= 1);
    perform pg_temp.back();
    perform pg_temp.as_user_aal(a1, 'a1@test.local', 'aal1');
    perform pg_temp.expect('on: an operations person without the code does not get operations rights', not is_operations() and mfa_needed() = 'enrol');
    perform pg_temp.expect('on: but still works in their own store', can_use_store(sa));
    perform pg_temp.expect('on: and cannot see the overview', (select count(*) from mfa_overview()) = 0);
    perform pg_temp.back();
    perform pg_temp.as_user_aal(a2, 'a2@test.local', 'aal1');
    perform pg_temp.expect('on: an ordinary store person is asked for nothing', mfa_needed() = 'none' and can_use_store(sa));
    perform pg_temp.back();
    -- the owner: exempt while nothing is set up, then protected, and strict needs it regardless
    perform pg_temp.as_user_aal(own, own_mail, 'aal1');
    perform pg_temp.expect('on: the owner with nothing set up keeps full rights (so they can set it up)', is_owner() and is_admin());
    perform pg_temp.expect('the owner cannot turn it on or off without the code: the change is refused', set_mfa_mode('strict') = false);
    perform pg_temp.back();
    insert into auth.mfa_factors (user_id, status) values (own, 'verified');
    perform pg_temp.as_user_aal(own, own_mail, 'aal1');
    perform pg_temp.expect('on: an owner who has set it up must use it', not is_owner() and mfa_needed() = 'challenge');
    perform pg_temp.back();
    perform pg_temp.as_user_aal(own, own_mail, 'aal2');
    select set_mfa_mode('strict') into ok;
    perform pg_temp.expect('with the code the owner may change the setting', ok);
    select mfa_policy() into mm;
    perform pg_temp.expect('and it takes effect', mm = 'strict');
    perform pg_temp.back();
    perform pg_temp.as_user_aal(adm, 'admin@test.local', 'aal2');
    select set_mfa_mode('off') into ok;
    select mfa_policy() into mm;
    perform pg_temp.expect('an admin who is not the owner cannot change it', ok = false and mm = 'strict');
    perform pg_temp.denied('and a made-up mode is refused', $q$select set_mfa_mode('banana')$q$);
    perform pg_temp.back();
    delete from auth.mfa_factors where user_id = own;
    perform pg_temp.as_user_aal(own, own_mail, 'aal1');
    perform pg_temp.expect('strict: the owner needs the code too, and is asked to set it up', not is_owner() and mfa_needed() = 'enrol');
    perform pg_temp.back();
    -- put everything back
    update auth_settings set value = 'off' where key = 'mfa_mode';
    delete from auth.mfa_factors;
    update app_users set is_operations = false where user_id = a1;
    perform pg_temp.as_user_aal(adm, 'admin@test.local', 'aal1');
    perform pg_temp.expect('back to off: everything as before', is_admin() and mfa_needed() = 'none');
    perform pg_temp.back();
  end;

  -- safety stock (migration 074): z = 0 changes nothing; an uneven item gets a buffer and a steady one does not; the same numbers as src/lib/suggest.test.ts
  declare u bigint; st uuid[] := array['aaaaaaaa-0000-0000-0000-000000000001']::uuid[]; z0 numeric;
          a1 uuid := 'a1a1a1a1-0000-0000-0000-000000000001'; adm uuid := '99999999-0000-0000-0000-000000000009';
  begin
    insert into items (code, description, vendor_no, status) values ('ZL1', 'lumpy', 'VZ9', 'ACTIVE'), ('ZS1', 'steady', 'VZ9', 'ACTIVE');
    insert into store_stock (store_id, item_code, inventory, qty_on_po, transfer_in, qty_sold_not_posted, vendor_no, moq) values (st[1], 'ZL1', 0, 0, 0, 0, 'VZ9', 1), (st[1], 'ZS1', 0, 0, 0, 0, 'VZ9', 1);
    insert into sales_weeks (fy, week) select 2099, g from generate_series(1, 13) g;
    insert into sales_item_week (fy, week, store_id, item_code, qty) select 2099, g, st[1], 'ZL1', (array[0,0,8,0,0,7,0,0,9,0,0,8,0])[g] from generate_series(1, 13) g;
    insert into sales_item_week (fy, week, store_id, item_code, qty) select 2099, g, st[1], 'ZS1', 2.5 from generate_series(1, 13) g;
    select coalesce(sum(units), 0) into u from order_needs(st) where vendor_no = 'VZ9';
    perform pg_temp.expect('the setting starts at 0 and the quantities are the plain ones (19)', safety_z() = 0 and u = 19);
    update order_settings set value = 1.04 where key = 'safety_z';
    select coalesce(sum(units), 0) into u from order_needs(st) where vendor_no = 'VZ9';
    perform pg_temp.expect('z = 1.04: the lumpy item is ordered more, the steady one is not (19 becomes 23)', u = 23);
    update order_settings set value = 3 where key = 'safety_z';
    select coalesce(sum(units), 0) into u from order_needs(st) where vendor_no = 'VZ9';
    perform pg_temp.expect('a very high z cannot add more than half again (the cap): still 23', u = 23);
    update order_settings set value = 0 where key = 'safety_z';
    perform pg_temp.as_user(a1, 'a1@test.local');
    select value into z0 from order_settings where key = 'safety_z';
    perform pg_temp.expect('anyone signed in can read the setting', z0 = 0);
    update order_settings set value = 3 where key = 'safety_z';
    select value into z0 from order_settings where key = 'safety_z';
    perform pg_temp.expect('a store manager cannot change it', z0 = 0);
    perform pg_temp.back();
    perform pg_temp.as_user(adm, 'admin@test.local');
    perform pg_temp.denied('and nobody can set it above 3', $q$update order_settings set value = 9 where key = 'safety_z'$q$);
    update order_settings set value = 1.28 where key = 'safety_z';
    select value into z0 from order_settings where key = 'safety_z';
    perform pg_temp.expect('an admin can change it', z0 = 1.28);
    perform pg_temp.back();
    update order_settings set value = 0 where key = 'safety_z';
    delete from sales_item_week where item_code in ('ZL1', 'ZS1'); delete from sales_weeks where fy = 2099;
    delete from store_stock where item_code in ('ZL1', 'ZS1'); delete from items where code in ('ZL1', 'ZS1');
  end;

  -- zero-retention models (migration 075): no real-data row names a model that has no zero-retention endpoint, and the replacements start unapproved
  declare zr int;
  begin
    select count(*) into zr from ai_models where data_class = 'real' and provider = 'openrouter' and model_id like 'google/gemini-2.5%';
    perform pg_temp.expect('no real-data row uses a Gemini 2.5 model (none has a zero-retention endpoint)', zr = 0);
    select count(*) into zr from ai_models where model_id in ('openai/gpt-6-luna', 'nvidia/nemotron-3.5-lightning', 'nvidia/nemotron-3.5-super-vl', 'google/gemini-3.5-flash', 'google/gemini-3.1-pro-preview') and approved;
    perform pg_temp.expect('the replacement rows are not approved until an admin approves them', zr = 0);
  end;

  -- the temporary password (migration 076): the change screen still works, and nobody who signs in can read its hash
  declare ok boolean; adm uuid := '99999999-0000-0000-0000-000000000009'; a1 uuid := 'a1a1a1a1-0000-0000-0000-000000000001'; a2 uuid := 'a2a2a2a2-0000-0000-0000-000000000003';
          sa uuid := 'aaaaaaaa-0000-0000-0000-000000000001'; n int;
  begin
    select count(*) into n from information_schema.columns where table_name = 'app_users' and column_name = 'temp_password_hash';
    perform pg_temp.expect('the hash is no longer kept in the table colleagues can read', n = 0);
    update auth.users set encrypted_password = 'hash-temporary' where id = a2;
    perform set_temp_password(a2);
    perform pg_temp.as_user(a1, 'a1@test.local');
    perform pg_temp.denied('a colleague (the store manager) cannot read the temporary hash', $q$select hash from temp_passwords$q$);
    perform pg_temp.denied('nor ask for a temporary password to be set', format($q$select set_temp_password(%L)$q$, a1));
    perform pg_temp.back();
    perform pg_temp.as_user(adm, 'admin@test.local');
    perform pg_temp.denied('the admin cannot read it either', $q$select hash from temp_passwords$q$);
    perform pg_temp.denied('nor change it', $q$delete from temp_passwords$q$);
    perform pg_temp.back();
    perform pg_temp.as_user(a2, 'a2@test.local');
    perform pg_temp.denied('the person cannot read their own', $q$select hash from temp_passwords$q$);
    perform pg_temp.expect('until they change it they have no access to their store', not can_use_store(sa));
    select password_changed() into ok;
    perform pg_temp.expect('keeping the temporary password does not unlock the login', ok = false);
    perform pg_temp.back();
    update auth.users set encrypted_password = 'hash-their-own' where id = a2;
    perform pg_temp.as_user(a2, 'a2@test.local');
    select password_changed() into ok;
    perform pg_temp.expect('after choosing their own password the login is unlocked', ok);
    perform pg_temp.expect('and they are back in their store', can_use_store(sa));
    perform pg_temp.back();
    select count(*) into n from temp_passwords where user_id = a2;
    perform pg_temp.expect('and the temporary hash is deleted', n = 0);
    update auth.users set encrypted_password = null where id = a2;
  end;

  raise notice 'ALL CHECKS PASSED';
end $$;
