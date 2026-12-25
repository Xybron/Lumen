-- Rules in 20261224220000_lumen_remote_links.sql: who gets a pass for the relay,
-- what emailed codes may cost, and what is never kept. Run only on a throwaway
-- local Postgres, prepared with operator-alerts-fixture.sql, 20261020133159_* and
-- every 202612* migration in order (see supabase/README.md):
--   psql -v ON_ERROR_STOP=1 -f backend/test/remote-links-policy.sql
-- Never run it on a real project: it moves every counter and writes to Vault.
-- Everything is rolled back.
\set ON_ERROR_STOP 1
begin;
create function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAIL: %', label; end if; raise notice 'ok  %', label; end $$;
-- Vault's own function with its own parameter names. The fixture only has what it fills.
create or replace function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$ begin
  insert into vault.decrypted_secrets(name, decrypted_secret) values (new_name, new_secret); return gen_random_uuid(); end $$;
create function pg_temp.secret(p_name text, p_value text) returns void language sql security definer as $$
  insert into vault.decrypted_secrets(name, decrypted_secret) values (p_name, p_value) on conflict (name) do update set decrypted_secret = excluded.decrypted_secret $$;
-- A church with one computer, whose secret has the fingerprint aaa…
create function pg_temp.church(p_name text) returns uuid language plpgsql security definer as $$
declare u uuid := gen_random_uuid(); w uuid; d uuid := gen_random_uuid(); begin
  insert into auth.users(id, email, email_confirmed_at) values (u, u::text || '@example.test', now());
  insert into public.lumen_workspaces(owner_id, name) values (u, p_name) returning id into w;
  insert into public.lumen_installations(id, workspace_id, secret_hash, label) values (d, w, repeat('a', 64), 'Mac');
  return d; end $$;
create function pg_temp.ws(d uuid) returns uuid language sql security definer as $$ select workspace_id from public.lumen_installations where id = d $$;
-- The functions read the clock, so time passes by moving every record back.
create function pg_temp.pass(i interval) returns void language plpgsql as $$ begin
  update public.lumen_remote_limits set hour_started_at = hour_started_at - i, day_started_at = day_started_at - i;
  update public.lumen_remote_routes set day_started_at = day_started_at - i;
  update public.lumen_remote_addresses set last_at = last_at - i, hour_started_at = hour_started_at - i, day_started_at = day_started_at - i;
end $$;
-- The nth address of a computer. Real ones are fingerprints of its keys.
create function pg_temp.route(d uuid, n integer default 1) returns text language sql as $$ select substr(md5(d::text || n), 1, 21) || 'A' $$;
create function pg_temp.ask(d uuid, n integer default 1) returns jsonb language sql as $$ select public.lumen_remote_pass_access(d, repeat('a', 64), pg_temp.route(d, n)) $$;
create function pg_temp.print(who text) returns text language sql as $$ select encode(sha256(convert_to(who || '@example.com', 'UTF8')), 'hex') $$;
create function pg_temp.mail(d uuid, who text default 'ama') returns jsonb language sql as $$ select public.lumen_remote_email_access(d, repeat('a', 64), pg_temp.print(who)) $$;

-- As it is installed ------------------------------------------------------------
select pg_temp.ok((select (passes_enabled, church_passes_per_hour, church_passes_per_day, route_changes_per_day) = (true, 20, 100, 3) and ask_again_before is null
  from public.lumen_remote_settings), 'passes are on: 20 an hour and 100 a day for a church, and 3 moves a day for a computer');
select pg_temp.ok((select (emails_enabled, emails_per_day, church_emails_per_hour, church_emails_per_day, address_emails_per_hour, address_emails_per_day, address_wait_seconds)
  = (false, 50, 20, 40, 5, 10, 45) from public.lumen_remote_settings), 'emails are off, with their limits ready');
select pg_temp.ok((select address_key ~ '^[a-f0-9]{64}$' from public.lumen_remote_settings), 'the key for mailbox fingerprints was made here');
select pg_temp.ok((select count(*) from cron.job where jobname = 'lumen-remote-clean' and schedule = '40 3 * * *' and command = 'select lumen_ops.clean_remote()') = 1, 'cleaning up runs every day');

-- Passes ------------------------------------------------------------------------
set role service_role;
do $$ declare d uuid := pg_temp.church('Grace Chapel'); begin
  perform pg_temp.ok(pg_temp.ask(d) = '{"available": true, "email": false, "askAgainBefore": null}', 'a Free church gets a pass');
  perform public.lumen_charge_pro_time(pg_temp.ws(d), 10000000, now());
  perform pg_temp.ok(public.lumen_listening_access(d, repeat('a', 64), false)->>'status' = '402' and pg_temp.ask(d)->>'available' = 'true', 'also when its Pro time is used up: the station tells phones why');
  perform pg_temp.ok(public.lumen_remote_pass_access(d, repeat('b', 64), pg_temp.route(d))->>'status' = '403' and public.lumen_remote_pass_access(d, null, pg_temp.route(d))->>'status' = '403'
    and public.lumen_remote_pass_access(gen_random_uuid(), repeat('a', 64), pg_temp.route(d))->>'status' = '403', 'a wrong or missing secret and an unknown computer get nothing');
  update public.lumen_workspaces set license_status = 'suspended' where id = pg_temp.ws(d);
  perform pg_temp.ok(pg_temp.ask(d) = '{"status": 403, "error": "Remote links require an active workspace. Contact Lumen."}', 'nor does a suspended church');
  update public.lumen_workspaces set license_status = 'approved', valid_until = now() - interval '1 second' where id = pg_temp.ws(d);
  perform pg_temp.ok(pg_temp.ask(d)->>'status' = '403', 'or one whose approval has ended');
  update public.lumen_workspaces set valid_until = now() + interval '1 day' where id = pg_temp.ws(d);
  perform pg_temp.ok(pg_temp.ask(d)->>'available' = 'true', 'until it is put right');
  update public.lumen_installations set revoked_at = now() where id = d;
  perform pg_temp.ok(pg_temp.ask(d) = '{"status": 403, "error": "This computer activation is no longer valid. Sign in to continue."}', 'a released computer gets nothing');
  perform pg_temp.ok((select day_passes from public.lumen_remote_limits where workspace_id = pg_temp.ws(d)) = 3, 'refusals are not counted');
end $$;
do $$ declare d uuid := pg_temp.church('Busy'); e uuid := pg_temp.church('Quiet'); r jsonb; begin
  for i in 1..20 loop r := pg_temp.ask(d); end loop;
  perform pg_temp.ok(r->>'available' = 'true', '20 passes in an hour');
  perform pg_temp.ok(pg_temp.ask(d) = '{"status": 429, "error": "Remote links have been started many times. Please wait before trying again."}', 'not 21');
  perform pg_temp.ok(pg_temp.ask(e)->>'available' = 'true', 'other churches are not affected');
  for h in 1..6 loop
    perform pg_temp.pass('61 minutes');
    for i in 1..25 loop perform pg_temp.ask(d); end loop;
  end loop;
  perform pg_temp.pass('61 minutes');
  perform pg_temp.ok((select day_passes from public.lumen_remote_limits where workspace_id = pg_temp.ws(d)) = 100 and pg_temp.ask(d)->>'status' = '429', '100 in a day, not more');
  perform pg_temp.pass('17 hours');
  perform pg_temp.ok(pg_temp.ask(d)->>'available' = 'true', 'and again the next day');
end $$;
do $$ declare d uuid := pg_temp.church('Settings'); wrong text; begin
  update public.lumen_remote_settings set ask_again_before = '2026-12-20 08:00:00.5+00';
  perform pg_temp.ok(pg_temp.ask(d)->'askAgainBefore' = '1797753600500', 'the time before which phones are asked again, in milliseconds');
  foreach wrong in array array['infinity', '-infinity', (now() + interval '1 hour')::text] loop
    begin
      update public.lumen_remote_settings set ask_again_before = wrong::timestamptz;
      raise exception 'FAIL: % was taken', wrong;
    exception when check_violation then null;
    end;
  end loop;
  perform pg_temp.ok((select ask_again_before = '2026-12-20 08:00:00.5+00' from public.lumen_remote_settings), 'a time that never comes would stop every pass, and one still to come would put every phone out: both are refused');
  update public.lumen_remote_settings set ask_again_before = now();
  perform pg_temp.ok((pg_temp.ask(d)->>'askAgainBefore')::bigint = floor(extract(epoch from now()) * 1000)::bigint, 'now() is taken');
  update public.lumen_remote_settings set ask_again_before = null, passes_enabled = false;
  perform pg_temp.ok(pg_temp.ask(d) = '{"status": 503, "error": "Remote links are paused for now. Please try again later."}', 'one switch stops new passes for everyone');
  update public.lumen_remote_settings set passes_enabled = true;
end $$;
do $$ declare d uuid := pg_temp.church('Mover'); e uuid := pg_temp.church('Neighbour'); r jsonb; n integer; begin
  foreach n in array array[1, 1, 2, 3, 1] loop
    r := pg_temp.ask(d, n);
    if r->>'available' is distinct from 'true' then raise exception 'FAIL: address %: %', n, r; end if;
  end loop;
  perform pg_temp.ok(pg_temp.ask(d, 4) = '{"status": 429, "error": "The links on this computer were made new several times today. Please try again tomorrow."}', 'a computer may move to another address three times a day');
  perform pg_temp.ok((select route = pg_temp.route(d) and day_changes = 3 from public.lumen_remote_routes where installation_id = d)
    and (select day_passes from public.lumen_remote_limits where workspace_id = pg_temp.ws(d)) = 5, 'a refused move changes and counts nothing');
  perform pg_temp.ok(pg_temp.ask(d, 1)->>'available' = 'true', 'the address it has goes on working');
  -- Everyone who was sent a link knows its address. A pass for it would be enough to keep the church off the relay.
  r := public.lumen_remote_pass_access(e, repeat('a', 64), pg_temp.route(d));
  perform pg_temp.ok(r = '{"status": 409, "error": "Another computer uses these links. Make new ones on this computer."}', 'nobody gets a pass for the address of another computer');
  perform pg_temp.ok(not exists (select 1 from public.lumen_remote_routes where installation_id = e)
    and not exists (select 1 from public.lumen_remote_limits where workspace_id = pg_temp.ws(e) and day_passes > 0), 'and trying changes and counts nothing');
  perform pg_temp.ok(pg_temp.ask(e)->>'available' = 'true' and public.lumen_remote_pass_access(e, repeat('a', 64), pg_temp.route(d))->>'status' = '409', 'nor by moving there from an address of its own');
  perform pg_temp.ok((select route = pg_temp.route(e) and day_changes = 0 from public.lumen_remote_routes where installation_id = e), 'which it keeps');
  perform pg_temp.ok(pg_temp.ask(d)->>'available' = 'true' and pg_temp.ask(e)->>'available' = 'true', 'both go on with what they have');
  perform pg_temp.pass('25 hours');
  perform pg_temp.ok(pg_temp.ask(d, 4)->>'available' = 'true', 'and a computer may move again the next day');
  perform pg_temp.ok(public.lumen_remote_pass_access(e, repeat('a', 64), pg_temp.route(d))->>'available' = 'true', 'an address that was left is free');
  update public.lumen_installations set revoked_at = now() where id = d;
  perform pg_temp.ok(public.lumen_remote_pass_access(e, repeat('a', 64), pg_temp.route(d, 4))->>'available' = 'true', 'and so is one of a released computer');
end $$;

-- The key that signs passes -------------------------------------------------------
do $$ declare a text := '{"kty":"OKP","crv":"Ed25519","x":"' || repeat('x', 43) || '","d":"' || repeat('d', 43) || '"}'; b text; begin
  b := replace(a, 'dddd', 'eeee');
  perform pg_temp.ok(public.lumen_remote_pass_key() is null, 'there is no key before the first use');
  begin
    perform public.lumen_remote_pass_key('{"kty":"OKP"}');
    raise exception 'FAIL: something else was taken for a key';
  exception when others then perform pg_temp.ok(sqlerrm = 'Not a pass key.', 'only a key of the right kind is taken');
  end;
  perform pg_temp.ok(public.lumen_remote_pass_key(a) = a, 'the first key offered is saved');
  perform pg_temp.ok(a <> b and public.lumen_remote_pass_key(b) = a and public.lumen_remote_pass_key() = a, 'whoever offers a second one gets the first');
  perform pg_temp.secret('lumen_remote_pass_ed25519_v1', '');
  perform pg_temp.ok(public.lumen_remote_pass_key(b) = '', 'a damaged key is not replaced either');
end $$;

-- Emailed codes -------------------------------------------------------------------
do $$ declare d uuid := pg_temp.church('Grace Chapel'); e uuid := pg_temp.church('Bethel'); r jsonb; words text := 'Too many codes were emailed. Please wait, or let the phone in at the computer.'; begin
  perform pg_temp.ok(pg_temp.mail(d) = '{"status": 503, "error": "Codes can’t be emailed right now. Let the phone in at the computer instead."}', 'codes are off until someone turns them on');
  update public.lumen_remote_settings set emails_enabled = true;
  perform pg_temp.ok(pg_temp.mail(d)->>'status' = '503' and pg_temp.ask(d)->>'email' = 'false', 'and still off without a key');
  perform pg_temp.secret('lumen_remote_email_api_key_v1', '  ');
  perform pg_temp.ok(pg_temp.mail(d)->>'status' = '503' and pg_temp.ask(d)->>'email' = 'false', 'or with an empty one');
  perform pg_temp.ok(not exists (select 1 from public.lumen_remote_addresses) and not exists (select 1 from public.lumen_remote_email_days), 'nothing was counted');
  perform pg_temp.secret('lumen_remote_email_api_key_v1', 're_test');
  perform pg_temp.ok(public.lumen_remote_email_key() = 're_test' and pg_temp.ask(d)->>'email' = 'true', 'now stations hear that codes can be emailed');
  perform pg_temp.ok(pg_temp.mail(d) = '{"available": true, "church": "Grace Chapel", "from": "remote@notify.lumenlive.app"}', 'a code may go out, with the church name from here');
  perform pg_temp.ok((select address_hash from public.lumen_remote_addresses) = encode(sha256(convert_to((select address_key from public.lumen_remote_settings) || pg_temp.print('ama'), 'UTF8')), 'hex')
    and (select address_hash from public.lumen_remote_addresses) <> pg_temp.print('ama'), 'only a keyed fingerprint of the mailbox is kept');

  r := pg_temp.mail(e);
  perform pg_temp.ok(r->>'status' = '429' and r->>'error' = words, 'not two at once for one mailbox, whichever church asks');
  perform pg_temp.pass('40 seconds');
  perform pg_temp.ok(pg_temp.mail(e)->>'error' = words, 'nor within three quarters of a minute');
  perform pg_temp.ok(pg_temp.mail(d, 'kofi')->>'available' = 'true', 'other people are not affected');
  -- A station asks again after a minute. When its first request started slowly, less has passed here.
  for i in 1..4 loop perform pg_temp.pass('50 seconds'); r := pg_temp.mail(case when i % 2 = 0 then d else e end); end loop;
  perform pg_temp.ok(r->>'available' = 'true', 'one a minute, and five in an hour');
  perform pg_temp.pass('61 seconds');
  perform pg_temp.ok(pg_temp.mail(d)->>'error' = words, 'not six');
  perform pg_temp.pass('1 hour');
  for i in 1..5 loop perform pg_temp.pass('61 seconds'); r := pg_temp.mail(d); end loop;
  perform pg_temp.ok(r->>'available' = 'true', 'ten in a day');
  perform pg_temp.pass('2 hours');
  perform pg_temp.ok(pg_temp.mail(d)->>'error' = words, 'not eleven');
  perform pg_temp.pass('22 hours');
  perform pg_temp.ok(pg_temp.mail(d)->>'available' = 'true', 'and again the next day');
end $$;
do $$ declare d uuid := pg_temp.church('Newsletter'); r jsonb; begin
  update public.lumen_remote_settings set emails_per_day = 1000;
  for i in 1..20 loop r := pg_temp.mail(d, 'a' || i); end loop;
  perform pg_temp.ok(r->>'available' = 'true', '20 codes in an hour for one church');
  r := pg_temp.mail(d, 'b');
  perform pg_temp.ok(r->>'status' = '429' and r->>'error' = 'Too many codes were emailed. Please wait, or let the phone in at the computer.', 'not 21, in the same words as for a mailbox');
  perform pg_temp.ok(pg_temp.ask(d)->>'available' = 'true', 'its passes are counted apart');
  perform pg_temp.pass('61 minutes');
  for i in 1..20 loop r := pg_temp.mail(d, 'c' || i); end loop;
  perform pg_temp.ok(r->>'available' = 'true', '40 in a day');
  perform pg_temp.pass('61 minutes');
  perform pg_temp.ok(pg_temp.mail(d, 'b')->>'status' = '429', 'not 41');
end $$;
do $$ declare d uuid := pg_temp.church('Morning Star'); e uuid := pg_temp.church('Bethesda'); begin
  update public.lumen_remote_settings set emails_per_day = (select emails + 2 from public.lumen_remote_email_days);
  perform pg_temp.ok(pg_temp.mail(d, 'f')->>'available' = 'true' and pg_temp.mail(e, 'g')->>'available' = 'true', 'the last two codes of the day');
  perform pg_temp.ok(pg_temp.mail(e, 'h') = '{"status": 429, "error": "Lumen can’t email more codes today. Let the phone in at the computer instead."}', 'then nobody gets more');
end $$;
reset role;
select pg_temp.ok((select count(*) from lumen_ops.alerts where kind = 'remote-email') = 1, 'the operator hears it once');
select pg_temp.ok((select a.message = E'📮 Today’s limit for emailed remote codes is reached: ' || s.emails_per_day || E'.\nUntil 00:00 UTC churches let new phones in at the computer.\nTo send more, raise emails_per_day in lumen_remote_settings. Account emails share the Resend plan.'
  from lumen_ops.alerts a, public.lumen_remote_settings s where a.kind = 'remote-email'), 'without a church or a person in it');
set role service_role;
do $$ declare d uuid := pg_temp.church('Emmanuel'); begin
  update public.lumen_remote_settings set emails_per_day = emails_per_day + 1;
  perform pg_temp.ok(pg_temp.mail(d, 'i')->>'available' = 'true' and pg_temp.mail(d, 'j')->>'status' = '429', 'a raised limit applies at once');
  update public.lumen_remote_email_days set day = day - 1;
  perform pg_temp.ok(pg_temp.mail(d, 'j')->>'available' = 'true', 'a new day starts from nothing');
  update public.lumen_remote_settings set emails_per_day = 0;
  perform pg_temp.ok(pg_temp.mail(d, 'k')->>'status' = '429', 'a limit of 0 stops them all');
end $$;
reset role;
select pg_temp.ok((select count(*) from lumen_ops.alerts where kind = 'remote-email') = 2, 'reaching a raised limit is news again, a limit of 0 is not');
alter table lumen_ops.alerts add constraint block_test check (kind <> 'remote-email') not valid;
update public.lumen_remote_settings set emails_per_day = 2;
set role service_role;
select pg_temp.ok(pg_temp.mail(pg_temp.church('Hope'), 'l')->>'available' = 'true', 'an alert that can’t be queued never stops a code');
reset role;
alter table lumen_ops.alerts drop constraint block_test;
update public.lumen_remote_settings set emails_per_day = 1000;
set role service_role;
do $$ declare d uuid := pg_temp.church('Gone'); begin
  perform pg_temp.ok(public.lumen_remote_email_access(d, repeat('b', 64), pg_temp.print('m'))->>'status' = '403', 'a wrong secret emails nobody');
  update public.lumen_workspaces set license_status = 'suspended' where id = pg_temp.ws(d);
  perform pg_temp.ok(pg_temp.mail(d, 'm')->>'status' = '403', 'nor does a suspended church');
  update public.lumen_workspaces set license_status = 'approved' where id = pg_temp.ws(d); update public.lumen_installations set revoked_at = now() where id = d;
  perform pg_temp.ok(pg_temp.mail(d, 'm')->>'status' = '403', 'or a released computer');
  perform pg_temp.ok(not exists (select 1 from public.lumen_remote_limits where workspace_id = pg_temp.ws(d)), 'and nothing was counted');
end $$;
reset role;

-- What is kept, and for how long -----------------------------------------------------
do $$ declare d uuid := pg_temp.church('Staying'); e uuid := pg_temp.church('Moving'); w uuid := pg_temp.ws(d); today date := (now() at time zone 'utc')::date; begin
  perform pg_temp.ask(d); perform pg_temp.ask(e); perform pg_temp.mail(d, 'before');
  perform pg_temp.pass('25 hours');
  perform pg_temp.mail(d, 'after');
  update public.lumen_installations set revoked_at = now() where id = e;
  insert into public.lumen_remote_email_days(day, emails) values (today - 91, 5), (today - 90, 5);
  perform lumen_ops.clean_remote();
  perform pg_temp.ok((select count(*) from public.lumen_remote_addresses) = 1, 'a mailbox is forgotten a day after its last code');
  perform pg_temp.ok(not exists (select 1 from public.lumen_remote_email_days where day < today - 90) and exists (select 1 from public.lumen_remote_email_days where day = today - 90), 'daily totals stay for 90 days');
  perform pg_temp.ok(not exists (select 1 from public.lumen_remote_routes where installation_id = e) and exists (select 1 from public.lumen_remote_routes where installation_id = d), 'a released computer leaves no address behind');
  delete from public.lumen_workspaces where id = w;
  perform pg_temp.ok(not exists (select 1 from public.lumen_remote_limits where workspace_id = w) and not exists (select 1 from public.lumen_remote_routes where installation_id = d), 'nor does a deleted church');
end $$;
savepoint with_settings;
do $$ declare d uuid := pg_temp.church('Nobody'); begin
  delete from public.lumen_remote_settings;
  perform pg_temp.ok(pg_temp.ask(d)->>'status' = '503' and pg_temp.mail(d)->>'status' = '503', 'without the settings row nothing is given, rather than everything');
end $$;
rollback to savepoint with_settings;

-- Applied a second time ----------------------------------------------------------------
update public.lumen_remote_settings set emails_per_day = 77, passes_enabled = false;
select address_key as old_key, (select count(*) from public.lumen_remote_limits) as old_counters from public.lumen_remote_settings \gset
\ir ../../supabase/migrations/20261224220000_lumen_remote_links.sql
select pg_temp.ok((select count(*) = 1 and bool_and(emails_per_day = 77 and not passes_enabled and address_key = :'old_key') from public.lumen_remote_settings), 'applying the migration again keeps the settings');
select pg_temp.ok((select count(*) from public.lumen_remote_limits) = :old_counters and :old_counters > 0, 'and the counters');

-- Client roles ---------------------------------------------------------------------------
select pg_temp.ok(c.relrowsecurity and not has_table_privilege(r, c.oid, 'select, insert, update, delete, truncate'), r || ' has no access to ' || c.relname)
  from unnest(array['anon', 'authenticated']) r, pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname like 'lumen\_remote\_%';
select pg_temp.ok(not has_function_privilege(r, p.oid, 'execute'), r || ' cannot call ' || p.proname) from unnest(array['anon', 'authenticated']) r, pg_proc p
  where p.pronamespace in ('public'::regnamespace, 'lumen_ops'::regnamespace) and p.proname ~ 'remote';
select pg_temp.ok(count(*) = 4 and bool_and(has_function_privilege('service_role', p.oid, 'execute')), 'the cloud function can call its four functions') from pg_proc p
  where p.pronamespace = 'public'::regnamespace and p.proname like 'lumen\_remote\_%';
rollback;
