-- Operator alerts. Run only on a throwaway local Postgres prepared with
-- operator-alerts-fixture.sql and the migrations (see supabase/README.md): it
-- relies on recording stubs for pg_net and pg_cron. Everything is rolled back.
\set ON_ERROR_STOP 1
begin;
create function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAIL: %', label; end if; raise notice 'ok  %', label; end $$;
-- The whole check is one transaction; this stands in for a new one.
create function pg_temp.next_transaction() returns void language sql as $$ select set_config('lumen_ops.woken', '', true) $$;
create function pg_temp.last(p_kind text) returns text language sql as $$ select message from lumen_ops.alerts where kind = p_kind order by id desc limit 1 $$;
create function pg_temp.n(p_kind text) returns bigint language sql as $$ select count(*) from lumen_ops.alerts where kind = p_kind $$;
create function pg_temp.calls() returns bigint language sql as $$ select count(*) from net.calls $$;

select pg_temp.ok((select count(*) from cron.job where jobname = 'lumen-alerts-sweep' and schedule = '*/10 * * * *' and command = 'select lumen_ops.sweep()') = 1, 'sweep scheduled every 10 minutes');
select pg_temp.ok((select count(*) from cron.job where jobname = 'lumen-alerts-daily' and schedule = '0 7 * * *' and command = 'select lumen_ops.daily_summary()') = 1, 'daily summary scheduled at 07:00 UTC');
select pg_temp.ok((select wake_secret ~ '^[a-f0-9]{64}$' and function_url is null and enabled from lumen_ops.alert_settings), 'settings start with a generated secret and no function URL');

\set UA '''00000000-0000-4000-8000-0000000000a1'''
\set UB '''00000000-0000-4000-8000-0000000000b1'''
\set UC '''00000000-0000-4000-8000-0000000000c1'''
\set UD '''00000000-0000-4000-8000-0000000000d1'''
\set UE '''00000000-0000-4000-8000-0000000000e1'''
\set WA '''10000000-0000-4000-8000-00000000000a'''
\set WB '''10000000-0000-4000-8000-00000000000b'''
\set WC '''10000000-0000-4000-8000-00000000000c'''
\set WD '''10000000-0000-4000-8000-00000000000d'''
\set WE '''10000000-0000-4000-8000-00000000000e'''
insert into auth.users values (:UA,'a@example.test',now()),(:UB,'b@example.test',now()),(:UC,'c@example.test',now()),(:UD,'d@example.test',now()),(:UE,'e@example.test',now());

-- New church before the function URL is set: queued, nothing called.
insert into public.lumen_workspaces(id, owner_id, name, location) values (:WA, :UA, 'Grace Chapel', 'Accra');
select pg_temp.ok(pg_temp.last('church') = E'🆕 New church: “Grace Chapel” (Accra)\nFree plan with 24 h of Pro time.', 'new church alert names the church, location and Pro time');
select pg_temp.ok(pg_temp.calls() = 0, 'without a function URL nothing is called');
select pg_temp.ok(pg_temp.n('plan') = 0, 'a new church''s first plan is not reported as a plan change');

update lumen_ops.alert_settings set function_url = 'https://example.test/functions/v1/lumen-alerts';
select pg_temp.next_transaction();
insert into public.lumen_workspaces(id, owner_id, name) values (:WB, :UB, 'Bethel');
select pg_temp.ok(pg_temp.last('church') = E'🆕 New church: “Bethel”\nFree plan with 24 h of Pro time.', 'a church without a location');
select pg_temp.ok((select count(*) from net.calls c, lumen_ops.alert_settings s
  where c.url = s.function_url and c.headers->>'X-Lumen-Alerts-Secret' = s.wake_secret and c.timeout_milliseconds = 30000) = 1,
  'a queued alert wakes the function with the database secret');

-- Activations, still in the same transaction: no second wake.
insert into public.lumen_installations(id, workspace_id, secret_hash, label) values
  ('20000000-0000-4000-8000-00000000000a', :WA, repeat('a',64), 'Mac'),
  ('20000000-0000-4000-8000-00000000000b', :WB, repeat('b',64), 'PC');
select pg_temp.ok(pg_temp.calls() = 1, 'one wake per transaction however many alerts');
select pg_temp.ok((select message from lumen_ops.alerts where dedupe_key = 'activation:10000000-0000-4000-8000-00000000000a:' || (now() at time zone 'utc')::date) = '💻 “Grace Chapel” (Accra) activated Lumen on a computer.', 'first activation');
update public.lumen_installations set revoked_at = now() where id = '20000000-0000-4000-8000-00000000000a';
insert into public.lumen_installations(id, workspace_id, secret_hash, label) values ('20000000-0000-4000-8000-0000000000a2', :WA, repeat('c',64), 'New Mac');
select pg_temp.ok(pg_temp.n('activation') = 2, 'moving to another computer the same day adds no alert');
update lumen_ops.alerts set dedupe_key = dedupe_key || ':yesterday' where kind = 'activation';
update public.lumen_installations set revoked_at = now() where id = '20000000-0000-4000-8000-0000000000a2';
insert into public.lumen_installations(id, workspace_id, secret_hash, label) values ('20000000-0000-4000-8000-0000000000a3', :WA, repeat('c',64), 'Another Mac');
select pg_temp.ok(pg_temp.last('activation') = '💻 “Grace Chapel” (Accra) activated Lumen on a computer again (activation 3).', 'later activations are counted');
insert into public.lumen_installations(id, workspace_id, secret_hash, label) values ('20000000-0000-4000-8000-0000000000a3', :WA, repeat('c',64), 'Another Mac')
  on conflict (id) do update set renewed_at = now();
select pg_temp.ok(pg_temp.n('activation') = 3, 'a renewal is not a new activation');

-- Upgrade request: no email in the alert.
insert into public.lumen_upgrade_requests(workspace_id, owner_id, workspace_name, account_email) values (:WA, :UA, 'Grace Chapel', 'a@example.test');
select pg_temp.ok(pg_temp.last('upgrade-request') = E'🙋 Upgrade request from “Grace Chapel” (Accra).\nFree Pro time used: 0 h of 24 h.\nReview it in lumen_upgrade_requests, then set the church''s plan to pro.', 'upgrade request alert');
select pg_temp.ok((select count(*) from lumen_ops.alerts where message like '%@%') = 0, 'no alert contains an email address');

-- Plan changes.
update public.lumen_workspaces set plan = 'pro', pro_expires_at = '2027-01-19 12:00+00' where id = :WA;
select pg_temp.ok(pg_temp.last('plan') = '⭐ “Grace Chapel” (Accra) is now on Pro until 19 Jan 2027.', 'upgrade to Pro');
update public.lumen_workspaces set pro_expires_at = '2027-02-19 12:00+00' where id = :WA;
select pg_temp.ok(pg_temp.last('plan') = '📅 “Grace Chapel” (Accra)''s Pro now ends 19 Feb 2027.', 'Pro end date changed');
update public.lumen_workspaces set pro_expires_at = null where id = :WA;
select pg_temp.ok(pg_temp.last('plan') = '📅 “Grace Chapel” (Accra)''s Pro now has no end date.', 'Pro with no end date');
update public.lumen_workspaces set plan = 'free' where id = :WA;
select pg_temp.ok(pg_temp.last('plan') = '↩️ “Grace Chapel” (Accra) moved back to Free.', 'back to Free');
update public.lumen_workspaces set pro_expires_at = now() + interval '9 days' where id = :WB;
select pg_temp.ok(pg_temp.n('plan') = 4, 'an end date on a Free church is not reported');

-- Free Pro time levels: 75%, 90%, used up; each once.
select public.lumen_charge_pro_time(:WB, 57600, now());
select pg_temp.ok(pg_temp.n('pro-time') = 0, '16 of 24 h: no alert');
select public.lumen_charge_pro_time(:WB, 7200, now());
select pg_temp.ok(pg_temp.last('pro-time') = '⏳ “Bethel” has used 75% of its free Pro time (18 h of 24 h).', '75% alert');
select public.lumen_charge_pro_time(:WB, 12960, now());
select pg_temp.ok(pg_temp.last('pro-time') = '⚠️ “Bethel” has used 90% of its free Pro time (21.6 h of 24 h).', '90% alert');
select public.lumen_charge_pro_time(:WB, 10800, now());
select pg_temp.ok(pg_temp.last('pro-time') = E'🔒 “Bethel” has used all its free Pro time (24 h).\nPro features are locked until it upgrades.', 'used-up alert');
select public.lumen_charge_pro_time(:WB, 60, now());
select pg_temp.ok(pg_temp.n('pro-time') = 3, 'more use after running out adds nothing');
select public.lumen_charge_pro_time(:WA, 82080, now());
select pg_temp.ok((select count(*) from lumen_ops.alerts where dedupe_key like 'pro-time:10000000-0000-4000-8000-00000000000a:%') = 1
  and exists (select 1 from lumen_ops.alerts where dedupe_key = 'pro-time:10000000-0000-4000-8000-00000000000a:90'), 'a jump past two levels reports only the higher one');
select public.lumen_charge_pro_time(:WA, -3600, now());
select public.lumen_charge_pro_time(:WA, 3600, now());
select pg_temp.ok(pg_temp.n('pro-time') = 4, 'a refund and the same use again do not repeat an alert');

-- Sweep: the free budget. One church fills it here, so lift its own part.
update public.lumen_pro_time_settings set free_workspace_monthly_usd = 1000;
insert into public.lumen_usage_months(workspace_id, month, plan, cloud_listen_seconds) values (:WB, public.lumen_usage_month(now()), 'free', 90 * 3600);
select lumen_ops.sweep();
select pg_temp.ok(pg_temp.last('budget') = '💸 Free budget at 80%: $40.50 of $50.00 used this month.', 'budget at 80%');
update public.lumen_usage_months set cloud_listen_seconds = 112 * 3600 where workspace_id = :WB;
select lumen_ops.sweep();
select pg_temp.ok(pg_temp.last('budget') = E'🛑 Free budget reached: $50.40 of $50.00 this month.\nNew Cloud listening and AI on Free churches are paused until '
  || to_char(date_trunc('month', now() at time zone 'utc') + interval '1 month', 'FMDD Mon') || '. Local listening and Remote Control keep working.', 'budget reached');

-- Sweep: Pro ending, Pro ended, fair use.
insert into public.lumen_workspaces(id, owner_id, name) values (:WC, :UC, 'Zion'), (:WD, :UD, 'Shiloh');
update public.lumen_workspaces set plan = 'pro', pro_expires_at = now() + interval '2 days 23 hours' where id = :WC;
update public.lumen_workspaces set plan = 'pro', pro_expires_at = now() - interval '1 hour' where id = :WD;
insert into public.lumen_usage_months(workspace_id, month, plan, cloud_listen_seconds) values (:WC, public.lumen_usage_month(now()), 'pro', 40 * 3600);
select lumen_ops.sweep();
select pg_temp.ok(pg_temp.last('pro-ending') = '📅 “Zion”''s Pro ends in 3 days (' || lumen_ops.day(now() + interval '2 days 23 hours') || ').', 'Pro ending soon');
select pg_temp.ok(pg_temp.last('pro-ended') = '⌛ “Shiloh”''s Pro ended on ' || lumen_ops.day(now() - interval '1 hour') || '. It has Free features now.', 'Pro ended by date');
select pg_temp.ok(pg_temp.last('fair-use') = '🎧 “Zion” reached the Pro Cloud listening fair-use limit (40 h this month).', 'Pro fair use reached');
select lumen_ops.sweep();
select pg_temp.ok(pg_temp.n('budget') = 2 and pg_temp.n('pro-ending') = 1 and pg_temp.n('pro-ended') = 1 and pg_temp.n('fair-use') = 1, 'repeated sweeps add nothing');

-- Daily summary. Grace Chapel's request was fulfilled when it moved to Pro;
-- Bethel's is still waiting.
select pg_temp.ok((select status from public.lumen_upgrade_requests where workspace_id = :WA) = 'fulfilled', 'moving to Pro fulfilled the earlier request');
insert into public.lumen_upgrade_requests(workspace_id, owner_id, workspace_name, account_email) values (:WB, :UB, 'Bethel', 'b@example.test');
select lumen_ops.daily_summary();
select lumen_ops.daily_summary();
select pg_temp.ok(pg_temp.n('daily') = 1, 'one daily summary per day');
select pg_temp.ok(pg_temp.last('daily') = '☀️ Lumen daily summary · ' || to_char(now() at time zone 'utc', 'Dy FMDD Mon') || E'\n'
  || E'New churches (24 h): 4\nChurches: 4 (3 Free, 1 Pro)\nActive in the last 24 h: 2\nUpgrade requests waiting: 1\nFree Pro time: 1 used up, 1 above 75%\nFree budget this month: $50.40 of $50.00',
  'daily summary counts churches, activity, requests, Pro time and budget');
delete from lumen_ops.alerts where kind = 'daily';
update lumen_ops.alert_settings set daily_summary = false;
select lumen_ops.daily_summary();
select pg_temp.ok(pg_temp.n('daily') = 0, 'the daily summary can be turned off');

-- Claiming and settling, as the function does with the service role.
select wake_secret as s from lumen_ops.alert_settings \gset
set role service_role;
select pg_temp.ok(public.lumen_alerts_claim(repeat('0', 64))->>'status' = '401' and public.lumen_alerts_claim(null)->>'status' = '401', 'a wrong or missing secret claims nothing');
select pg_temp.ok(public.lumen_alerts_claim(:'s')->>'status' = '503', 'without Telegram settings nothing is claimed');
reset role;
select pg_temp.ok((select count(*) from lumen_ops.alerts where attempts > 0) = 0, 'refused claims leave every alert untouched');
insert into vault.decrypted_secrets values ('lumen_telegram_alert_bot', ' 123456:bot-token '), ('lumen_telegram_bot_chat_key', '987654');
set role service_role;
create temp table first_claim as select public.lumen_alerts_claim(:'s', 3) as j;
create temp table second_claim as select public.lumen_alerts_claim(:'s', 3) as j;
reset role;
select pg_temp.ok((select j->>'status' = '200' and j->>'token' = '123456:bot-token' and j->>'chat' = '987654' from first_claim), 'claim returns the trimmed Telegram destination');
select pg_temp.ok((select array_agg((a->>'id')::bigint order by ord) from first_claim, jsonb_array_elements(j->'alerts') with ordinality e(a, ord))
  = (select array_agg(id order by id) from (select id from lumen_ops.alerts where kind in ('budget','upgrade-request','plan') order by id limit 3) x), 'what the owner must act on goes first, oldest first');
select pg_temp.ok((select count(*) from first_claim f, second_claim s, jsonb_array_elements(f.j->'alerts') a, jsonb_array_elements(s.j->'alerts') b where a->>'id' = b->>'id') = 0, 'claimed alerts are not handed out twice');
select (j->'alerts'->0->>'id')::bigint as a1, (j->'alerts'->1->>'id')::bigint as a2, (j->'alerts'->2->>'id')::bigint as a3 from first_claim \gset
set role service_role;
select pg_temp.ok(public.lumen_alerts_finish(:'s', jsonb_build_array(
  jsonb_build_object('id', :a1, 'error', null),
  jsonb_build_object('id', :a2, 'error', 'Telegram rate limit', 'retry_after', 600),
  jsonb_build_object('id', :a3, 'error', 'Telegram HTTP 400: Bad Request'))) = 3, 'three results settled');
select pg_temp.ok(public.lumen_alerts_finish('wrong', '[]') = -1, 'a wrong secret settles nothing');
reset role;
select pg_temp.ok((select sent_at is not null and claimed_until is null and last_error is null from lumen_ops.alerts where id = :a1), 'a sent alert is marked sent');
select pg_temp.ok((select sent_at is null and claimed_until is null and last_error = 'Telegram rate limit' and next_attempt_at = now() + interval '10 minutes' from lumen_ops.alerts where id = :a2), 'a rate-limited alert waits as long as Telegram asked');
select pg_temp.ok((select next_attempt_at = now() + interval '2 minutes' and attempts = 1 from lumen_ops.alerts where id = :a3), 'a failed alert backs off');
set role service_role;
select pg_temp.ok(public.lumen_alerts_finish(:'s', jsonb_build_array(jsonb_build_object('id', :a1, 'error', 'late duplicate'))) = 0, 'a sent alert cannot be reopened');
reset role;

-- Privileges.
select pg_temp.ok(not has_function_privilege('anon', 'public.lumen_alerts_claim(text,integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.lumen_alerts_claim(text,integer)', 'execute')
  and not has_function_privilege('authenticated', 'public.lumen_alerts_finish(text,jsonb)', 'execute')
  and has_function_privilege('service_role', 'public.lumen_alerts_claim(text,integer)', 'execute'), 'only the service role can claim or settle');
select pg_temp.ok(not has_schema_privilege('anon', 'lumen_ops', 'usage') and not has_schema_privilege('authenticated', 'lumen_ops', 'usage')
  and not has_schema_privilege('service_role', 'lumen_ops', 'usage'), 'the alert queue and secret are not reachable through the API');
select pg_temp.ok(not has_function_privilege('authenticated', 'lumen_ops.sweep()', 'execute') and not has_function_privilege('anon', 'lumen_ops.queue(text,text,text)', 'execute'), 'clients cannot queue alerts');

-- Alerts never block the work that raised them.
select pg_temp.next_transaction();
select set_config('net.fail', 'yes', true);
insert into public.lumen_workspaces(id, owner_id, name) values (:WE, :UE, 'Ebenezer');
select pg_temp.ok(pg_temp.last('church') like '🆕 New church: “Ebenezer”%', 'an unreachable pg_net still queues the alert and keeps the new church');
select set_config('net.fail', '', true);
alter table lumen_ops.alerts add constraint block_test check (kind <> 'activation') not valid;
insert into public.lumen_installations(id, workspace_id, secret_hash, label) values ('20000000-0000-4000-8000-00000000000e', :WE, repeat('e',64), 'Laptop');
select pg_temp.ok(exists (select 1 from public.lumen_installations where id = '20000000-0000-4000-8000-00000000000e'), 'a failing alert does not undo an activation');
alter table lumen_ops.alerts drop constraint block_test;

-- Retries: the sweep wakes the function while alerts are due, unless sending is off.
select pg_temp.next_transaction();
select pg_temp.calls() as before_sweep \gset
select lumen_ops.sweep();
select pg_temp.ok(pg_temp.calls() = :before_sweep + 1, 'the sweep wakes the function for due alerts');
select pg_temp.next_transaction();
update lumen_ops.alert_settings set enabled = false;
select lumen_ops.sweep();
select pg_temp.ok(pg_temp.calls() = :before_sweep + 1, 'enabled = false stops all calls');
rollback;
