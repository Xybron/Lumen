-- Rules in 20261226190000_lumen_identity.sql: whose logo, name and photo a
-- computer gets, and which change counts. Run only on a throwaway local Postgres,
-- prepared with operator-alerts-fixture.sql, 20261020133159_* and every 202612*
-- migration in order (see supabase/README.md):
--   psql -v ON_ERROR_STOP=1 -f backend/test/identity-policy.sql
-- Never run it on a real project. Everything is rolled back.
\set ON_ERROR_STOP 1
begin;
create function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAIL: %', label; end if; raise notice 'ok  %', label; end $$;
create function pg_temp.person() returns uuid language plpgsql security definer as $$ declare u uuid := gen_random_uuid(); begin
  insert into auth.users(id, email, email_confirmed_at) values (u, u::text || '@example.test', now()); return u; end $$;
-- A church with one computer, whose secret has the fingerprint aaa…
create function pg_temp.church(p_name text) returns uuid language plpgsql security definer as $$
declare u uuid := pg_temp.person(); w uuid; d uuid := gen_random_uuid(); begin
  insert into public.lumen_workspaces(owner_id, name, location) values (u, p_name, 'Accra') returning id into w;
  insert into public.lumen_installations(id, workspace_id, secret_hash, label) values (d, w, repeat('a', 64), 'Mac');
  return d; end $$;
create function pg_temp.ws(d uuid) returns uuid language sql security definer as $$ select workspace_id from public.lumen_installations where id = d $$;
create function pg_temp.owner(d uuid) returns uuid language sql security definer as $$ select owner_id from public.lumen_workspaces where id = pg_temp.ws(d) $$;
create function pg_temp.sync(d uuid, sent jsonb default '{}') returns jsonb language sql as $$ select public.lumen_identity_sync(d, repeat('a', 64), null, sent) $$;
create function pg_temp.signed_in(u uuid, sent jsonb default '{}') returns jsonb language sql as $$ select public.lumen_identity_sync(null, null, u, sent) $$;
create function pg_temp.change(value text, age bigint default 0) returns jsonb language sql as $$ select jsonb_build_object('value', value, 'age', age) $$;
create function pg_temp.picture(words text) returns text language sql as $$ select encode(convert_to(words, 'UTF8'), 'base64') $$;
create function pg_temp.print(words text) returns text language sql as $$ select encode(sha256(convert_to(words, 'UTF8')), 'hex') $$;

select pg_temp.ok((select (enabled, syncs_per_hour, syncs_per_day) = (true, 120, 600) from public.lumen_identity_settings), 'on, with 120 an hour and 600 a day for an account');

set role service_role;
-- What counts --------------------------------------------------------------------
do $$ declare d uuid := pg_temp.church('Grace Chapel'); r jsonb; alerts bigint; begin
  perform pg_temp.ok(pg_temp.sync(d) = jsonb_build_object('available', true, 'workspaceId', pg_temp.ws(d), 'church', '{"name": "Grace Chapel", "location": "Accra"}'::jsonb, 'person', '{}'::jsonb),
    'a church has its name and place from the start, and nothing nobody chose');
  r := pg_temp.sync(d, jsonb_build_object('church', jsonb_build_object('logo', pg_temp.change(pg_temp.picture('our logo'))), 'have', jsonb_build_object('logo', pg_temp.print('our logo'))));
  perform pg_temp.ok(r->'church'->'logo' = jsonb_build_object('hash', pg_temp.print('our logo')), 'a new logo is kept, and not sent back to whoever has it');
  r := pg_temp.signed_in(pg_temp.owner(d));
  perform pg_temp.ok(r->'church'->'logo' = jsonb_build_object('hash', pg_temp.print('our logo'), 'data', pg_temp.picture('our logo')) and (r->>'workspaceId')::uuid = pg_temp.ws(d), 'another computer gets it as soon as the owner signs in there');

  r := pg_temp.sync(d, jsonb_build_object('church', jsonb_build_object('name', pg_temp.change('Grace Chapel Accra', 60000), 'location', pg_temp.change('East Legon', 60000))));
  perform pg_temp.ok(r->'church'->>'name' = 'Grace Chapel Accra' and r->'church'->>'location' = 'East Legon', 'a new name and place');
  perform pg_temp.ok((select (name, location) = ('Grace Chapel Accra', 'East Legon') from public.lumen_workspaces where id = pg_temp.ws(d)), 'which the license, emails and alerts use too');
  r := pg_temp.sync(d, jsonb_build_object('church', jsonb_build_object('name', pg_temp.change('Older name', 3600000), 'location', pg_temp.change('Tema', 1000))));
  perform pg_temp.ok(r->'church'->>'name' = 'Grace Chapel Accra' and r->'church'->>'location' = 'Tema', 'of two changes the newest wins, for each detail, whenever it arrives');
  r := pg_temp.sync(d, '{"church": {"name": {"value": "Whatever was here", "age": null}, "logo": {"value": null, "age": null}}, "person": {"name": {"value": "Ama", "age": null}}}');
  perform pg_temp.ok(r->'church'->>'name' = 'Grace Chapel Accra' and r->'church'->'logo'->>'hash' = pg_temp.print('our logo') and r->'person'->>'name' = 'Ama', 'what a computer had before only fills gaps');
  r := pg_temp.sync(d, '{"person": {"name": {"value": "Ama Mensah", "age": 86400000}}}');
  perform pg_temp.ok(r->'person'->>'name' = 'Ama Mensah', 'and gives way to any real choice');
  r := pg_temp.sync(d, '{"church": {"logo": {"value": null, "age": 0}}}');
  perform pg_temp.ok(r->'church' ? 'logo' and r->'church'->'logo' = 'null'::jsonb and (select logo is null and logo_at is not null from public.lumen_workspace_brand where workspace_id = pg_temp.ws(d)), 'a removed logo is gone everywhere, also here');
  r := pg_temp.sync(d, jsonb_build_object('person', jsonb_build_object('photo', pg_temp.change(pg_temp.picture('me')))));
  perform pg_temp.ok(r->'person' = jsonb_build_object('name', 'Ama Mensah', 'photo', jsonb_build_object('hash', pg_temp.print('me'), 'data', pg_temp.picture('me'))), 'a photo goes with its person');
  perform pg_temp.sync(d, '{"church": {"name": {"value": "Far future", "age": -99999999999}}}');
  r := pg_temp.sync(d, '{"church": {"name": {"value": "Grace Chapel", "age": 0}}}');
  perform pg_temp.ok((select name_at <= clock_timestamp() from public.lumen_workspace_brand where workspace_id = pg_temp.ws(d)), 'no change is newer than now');
  r := pg_temp.sync(d, jsonb_build_object('workspaceId', gen_random_uuid(), 'church', jsonb_build_object('location', pg_temp.change('Elsewhere')), 'person', jsonb_build_object('name', pg_temp.change('Ama M.'))));
  perform pg_temp.ok(r->'church'->>'location' = 'Tema' and r->'person'->>'name' = 'Ama M.', 'a change made for another church is not taken, the person''s own is');
end $$;

-- Whose details they are ------------------------------------------------------------
do $$ declare d uuid := pg_temp.church('First'); e uuid := pg_temp.church('Second'); u uuid := pg_temp.person(); r jsonb; begin
  perform pg_temp.sync(d, jsonb_build_object('church', jsonb_build_object('logo', pg_temp.change(pg_temp.picture('first'))), 'person', jsonb_build_object('name', pg_temp.change('Kofi'), 'photo', pg_temp.change(pg_temp.picture('kofi')))));
  r := pg_temp.sync(e, jsonb_build_object('workspaceId', pg_temp.ws(d), 'have', jsonb_build_object('logo', pg_temp.print('first'))));
  perform pg_temp.ok(r->'church' = '{"name": "Second", "location": "Accra"}' and r->'person' = '{}', 'a church never sees another one''s details, whatever it says it has');
  perform pg_temp.ok(public.lumen_identity_sync(d, repeat('b', 64), null, '{}')->>'status' = '403' and public.lumen_identity_sync(d, null, null, '{}')->>'status' = '403'
    and public.lumen_identity_sync(gen_random_uuid(), repeat('a', 64), null, '{}')->>'status' = '403' and public.lumen_identity_sync(null, null, null, '{}')->>'status' = '403', 'a wrong or missing proof gets nothing');
  perform pg_temp.ok(public.lumen_identity_installed(d, repeat('a', 64)) and not public.lumen_identity_installed(d, repeat('b', 64)) and not public.lumen_identity_installed(d, null)
    and not public.lumen_identity_installed(gen_random_uuid(), repeat('a', 64)) and not public.lumen_identity_installed(null, null), 'only an activated computer with its own secret is known');
  update public.lumen_installations set revoked_at = now() where id = d;
  perform pg_temp.ok(not public.lumen_identity_installed(d, repeat('a', 64)), 'and no longer once it is released');
  perform pg_temp.ok(pg_temp.sync(d) = '{"status": 403, "error": "This computer activation is no longer valid. Sign in to continue."}', 'nor does a released computer');
  perform pg_temp.ok(pg_temp.signed_in(pg_temp.owner(d))->'person'->>'name' = 'Kofi', 'its owner does, by signing in');
  update public.lumen_workspaces set license_status = 'suspended' where id = pg_temp.ws(e);
  perform pg_temp.ok(pg_temp.sync(e)->>'status' = '403' and pg_temp.signed_in(pg_temp.owner(e))->>'status' = '403', 'a suspended church gets nothing');
  update public.lumen_workspaces set license_status = 'pending' where id = pg_temp.ws(e);
  perform pg_temp.ok(pg_temp.signed_in(pg_temp.owner(e))->'church'->>'name' = 'Second', 'one that waits for approval does');
  r := pg_temp.signed_in(u, '{"church": {"name": {"value": "No church yet", "age": 0}}, "person": {"name": {"value": "Esi", "age": 0}}}');
  perform pg_temp.ok(r = '{"available": true, "workspaceId": null, "church": null, "person": {"name": "Esi"}}', 'someone without a church has a name and a photo, and makes no church by it');
end $$;

-- Limits ------------------------------------------------------------------------------
do $$ declare d uuid := pg_temp.church('Busy'); e uuid := pg_temp.church('Quiet'); r jsonb; begin
  for i in 1..120 loop r := pg_temp.sync(d); end loop;
  perform pg_temp.ok(r->>'available' = 'true' and pg_temp.sync(d)->>'status' = '429' and pg_temp.signed_in(pg_temp.owner(d))->>'status' = '429', '120 in an hour, whichever way they ask');
  perform pg_temp.ok((select hour_syncs = 120 from public.lumen_identity_limits where user_id = pg_temp.owner(d)) and pg_temp.sync(e)->>'available' = 'true', 'refusals are not counted, and others are not affected');
  update public.lumen_identity_limits set hour_started_at = now() - interval '61 minutes', day_syncs = 599 where user_id = pg_temp.owner(d);
  perform pg_temp.ok(pg_temp.sync(d)->>'available' = 'true' and pg_temp.sync(d)->>'status' = '429', '600 in a day');
  update public.lumen_identity_limits set day_started_at = now() - interval '25 hours' where user_id = pg_temp.owner(d);
  perform pg_temp.ok(pg_temp.sync(d)->>'available' = 'true', 'and again the next day');
end $$;
reset role;
do $$ declare d uuid := pg_temp.church('Paused'); begin
  update public.lumen_identity_settings set enabled = false;
  perform pg_temp.ok(pg_temp.sync(d)->>'status' = '503', 'it can be paused for everyone');
  update public.lumen_identity_settings set enabled = true;
end $$;

-- Nothing else is touched, and nobody else gets in -------------------------------------
select pg_temp.ok(not exists (select 1 from lumen_ops.alerts where message like '%Grace Chapel Accra%'), 'a new name raises no alert');
do $$ declare d uuid := pg_temp.church('Too big'); refused boolean := false; begin
  begin perform pg_temp.sync(d, jsonb_build_object('church', jsonb_build_object('logo', pg_temp.change(encode(convert_to(repeat('x', 450001), 'UTF8'), 'base64')))));
  exception when check_violation then refused := true; end;
  perform pg_temp.ok(refused, 'the table itself refuses a picture that is too big');
end $$;
do $$ declare u uuid := pg_temp.person(); begin
  perform pg_temp.signed_in(u, '{"person": {"name": {"value": "Yaw", "age": 0}}}');
  delete from auth.users where id = u;
  perform pg_temp.ok(not exists (select 1 from public.lumen_people where user_id = u) and not exists (select 1 from public.lumen_identity_limits where user_id = u), 'an account that is deleted takes its name and photo along');
end $$;
select pg_temp.ok((select relrowsecurity from pg_class where oid = t::regclass) and not has_table_privilege(r, t, 'select') and not has_table_privilege(r, t, 'insert') and not has_table_privilege(r, t, 'update') and not has_table_privilege(r, t, 'delete'), r || ' cannot read or write ' || t)
  from unnest(array['anon', 'authenticated']) r, unnest(array['public.lumen_identity_settings', 'public.lumen_workspace_brand', 'public.lumen_people', 'public.lumen_identity_limits']) t;
select pg_temp.ok(not has_function_privilege(r, p.oid, 'execute'), r || ' cannot call ' || p.proname) from unnest(array['anon', 'authenticated']) r, pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname like 'lumen\_identity\_%';
select pg_temp.ok(count(*) = 4 and bool_and(has_function_privilege('service_role', p.oid, 'execute')), 'the cloud function can call its four functions') from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname like 'lumen\_identity\_%';
rollback;
