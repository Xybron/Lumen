-- Limits in 20261224210000_lumen_abuse_limits.sql: each abuse is refused and
-- each honest use still works. Run only on a throwaway local Postgres (see
-- supabase/README.md). Everything is rolled back.
\set ON_ERROR_STOP 1
begin;
create function pg_temp.ok(c boolean, label text) returns void language plpgsql as $$ begin if c is not true then raise exception 'FAIL: %', label; end if; raise notice 'ok  %', label; end $$;
-- The functions read the clock, so time passes by moving every record back.
create function pg_temp.pass(i interval) returns void language plpgsql as $$ begin
  update public.lumen_installations set created_at = created_at - i;
  update public.lumen_usage_reports set reported_at = reported_at - i;
  update public.lumen_listening_grants set granted_at = granted_at - i;
  update public.lumen_listening_limits set hour_started_at = hour_started_at - i, day_started_at = day_started_at - i, last_started_at = last_started_at - i;
  update public.lumen_authoring_limits set hour_started_at = hour_started_at - i, day_started_at = day_started_at - i;
  update public.lumen_limit_windows set reached_at = reached_at - i;
  update public.lumen_pro_time set exhausted_at = exhausted_at - i;
end $$;
-- A church with one computer. The number is both its name and its secret.
create function pg_temp.church(n integer, p_plan text default 'free', age interval default '30 days') returns uuid language plpgsql as $$
declare u uuid := gen_random_uuid(); w uuid; d uuid := gen_random_uuid(); begin
  insert into auth.users values (u, n || '@example.test', now());
  insert into public.lumen_workspaces(owner_id, name, plan) values (u, 'Church ' || n, p_plan) returning id into w;
  insert into public.lumen_installations(id, workspace_id, secret_hash, label, created_at) values (d, w, repeat('a', 64), 'Mac', clock_timestamp() - age);
  return d; end $$;
create function pg_temp.ws(d uuid) returns uuid language sql as $$ select workspace_id from public.lumen_installations where id = d $$;
create function pg_temp.start(d uuid, continuing boolean default false) returns jsonb language sql as $$ select public.lumen_listening_access(d, repeat('a', 64), true, continuing) $$;
create function pg_temp.report(d uuid, pro bigint, cloud bigint) returns boolean language sql as $$ select public.lumen_report_usage(d, repeat('a', 64), pro, cloud) $$;
create function pg_temp.used(d uuid) returns table (pro bigint, cloud bigint) language sql as $$ select coalesce(sum(pro_seconds), 0)::bigint, coalesce(sum(cloud_listen_seconds), 0)::bigint from public.lumen_usage_months where workspace_id = pg_temp.ws(d) $$;
create function pg_temp.month() returns date language sql as $$ select public.lumen_usage_month(clock_timestamp()) $$;

-- Unreported listening (cloud-1) ----------------------------------------------
do $$ declare d uuid := pg_temp.church(1); hours numeric; starts integer := 0; r jsonb; begin
  for i in 1..90 loop
    r := pg_temp.start(d); if r->>'available' = 'true' then starts := starts + 1; end if;
    perform pg_temp.report(d, 0, 0); perform pg_temp.pass('3 minutes');
  end loop;
  perform pg_temp.ok(starts = 60, 'a Free church that reports nothing gets 60 starts (180 hours) a day, not 120');
  perform pg_temp.ok(r->>'status' = '429' and r->>'error' like '%Local listening still works%', 'the refusal says Local still works');
  perform pg_temp.ok(public.lumen_listening_access(d, repeat('a', 64), false)->>'status' = '429', 'readiness says so before Start');
  for i in 1..400 loop perform pg_temp.pass('1 hour'); perform pg_temp.start(d); end loop;
  select sum(max_seconds) / 3600.0 into hours from public.lumen_listening_grants where workspace_id = pg_temp.ws(d);
  perform pg_temp.ok(hours <= 360, 'and never more than 360 hours in total');
  update public.lumen_workspaces set created_at = created_at - interval '61 days' where id = pg_temp.ws(d); perform pg_temp.pass('35 days');
  perform pg_temp.ok(pg_temp.start(d)->>'available' = 'true', 'until more are added with time, so no church is locked out for good');
end $$;
do $$ declare d uuid := pg_temp.church(2); m date := (pg_temp.month() - interval '1 month')::date; begin
  -- Last month, so the whole of every token's time has passed.
  insert into public.lumen_listening_grants(workspace_id, installation_id, plan, granted_at) select pg_temp.ws(d), d, 'free', (m + 10)::timestamp at time zone 'utc' from generate_series(1, 20);
  perform pg_temp.ok((select usd from public.lumen_free_costs(m, pg_temp.ws(d))) = 2.7, 'unreported tokens cost the budget a tenth of their 60 hours');
  insert into public.lumen_usage_months(workspace_id, month, plan, cloud_listen_seconds) values (pg_temp.ws(d), m, 'free', 10 * 3600);
  perform pg_temp.ok((select usd from public.lumen_free_costs(m, pg_temp.ws(d))) = 4.5, 'reported use counts instead when it is more');
  perform pg_temp.start(d);
  perform pg_temp.ok((select coalesce(used_seconds, 0) from public.lumen_pro_time where workspace_id = pg_temp.ws(d)) is null, 'a start alone uses no Pro time');
end $$;

-- False reports (cloud-2) -------------------------------------------------------
do $$ declare d uuid := pg_temp.church(3); other uuid := pg_temp.church(4); u record; before numeric := public.lumen_free_spend(pg_temp.month()); begin
  perform pg_temp.report(d, 0, 4000000);
  for i in 1..340 loop perform pg_temp.report(d, 0, 4000000 + i * 1200); end loop;
  select * into u from pg_temp.used(d);
  perform pg_temp.ok(u.cloud = 0 and public.lumen_free_spend(pg_temp.month()) - before < 0.01, 'Cloud use without a token counts nothing, in one report or 340');
  perform pg_temp.report(d, 1000000000, 4000000000);
  select * into u from pg_temp.used(d);
  perform pg_temp.ok(u.cloud = 0, 'claiming Pro time too changes nothing');
  -- With a real token, at most what it could have produced.
  d := pg_temp.church(5); perform pg_temp.start(d); perform pg_temp.pass('1 hour'); perform pg_temp.report(d, 1000000000, 4000000000);
  select * into u from pg_temp.used(d);
  perform pg_temp.ok(u.cloud between 3600 and 3660, 'one token for one hour is at most one hour of Cloud listening');
  -- Even a church with real use cannot take more than its own part.
  before := public.lumen_free_spend(pg_temp.month());
  insert into public.lumen_usage_months(workspace_id, month, plan, cloud_listen_seconds) values (pg_temp.ws(d), pg_temp.month(), 'free', 200 * 3600)
    on conflict (workspace_id, month, plan) do update set cloud_listen_seconds = excluded.cloud_listen_seconds;
  update public.lumen_pro_time set used_seconds = 0, exhausted_at = null where workspace_id = pg_temp.ws(d);
  perform pg_temp.ok(public.lumen_free_spend(pg_temp.month()) - before <= 12.01, 'one Free church adds at most its own part to the shared budget');
  update public.lumen_listening_grants set granted_at = granted_at - interval '4 hours' where installation_id = d; -- its last service is over
  perform pg_temp.ok(pg_temp.start(d)->>'status' = '429' and pg_temp.start(d)->>'error' like 'Your church has used this month''s Cloud listening%Local listening still works.', 'past its part, that church pauses');
  perform pg_temp.ok(public.lumen_authoring_access(d, repeat('a', 64), 1)->>'status' = '429', 'its AI pauses too');
  perform pg_temp.ok((public.lumen_pro_time_state(pg_temp.ws(d))->>'cloudPaused')::boolean and not (public.lumen_pro_time_state(pg_temp.ws(other))->>'cloudPaused')::boolean, 'its license says so, and other churches'' do not');
  perform pg_temp.ok(pg_temp.start(other)->>'available' = 'true' and public.lumen_authoring_access(other, repeat('a', 64), 1)->>'available' = 'true', 'other churches keep working');
  perform lumen_ops.sweep(); perform lumen_ops.sweep();
  perform pg_temp.ok((select count(*) = 1 and min(message) like '📊 “Church 5” has used its part of the Free budget: $90.00 this month.%' from lumen_ops.alerts where kind = 'budget-share' and message like '%Church 5”%'), 'the owner is told which church, once');
end $$;
-- Many small reports cannot add up the allowance for delays.
do $$ declare d uuid := pg_temp.church(6, 'free', '0'); u record; begin
  for i in 1..50 loop perform pg_temp.report(d, i * 300, 0); end loop;
  select * into u from pg_temp.used(d);
  perform pg_temp.ok(u.pro <= 310, 'fifty quick reports count one 5-minute allowance, not fifty');
  -- An inflated report must not stop later counting (MISSED).
  d := pg_temp.church(7, 'pro', '0'); perform pg_temp.report(d, 1000000000, 4000000000);
  perform pg_temp.start(d); perform pg_temp.pass('2 hours'); perform pg_temp.report(d, 7200, 7200);
  select * into u from pg_temp.used(d);
  perform pg_temp.ok(u.pro = 7200 and u.cloud >= 7190, 'after an inflated report, honest use still counts');
end $$;

-- Honest use ----------------------------------------------------------------------
do $$ declare d uuid := pg_temp.church(10); u record; begin
  -- A 3-hour service with four streams that all drop every 30 minutes.
  for step in 0..17 loop
    if step % 3 = 0 then for s in 1..4 loop
      perform pg_temp.ok(pg_temp.start(d, step > 0)->>'available' = 'true', 'service minute ' || step * 10 || ': stream ' || s || ' starts');
      perform pg_temp.pass('6 seconds');
    end loop; end if;
    perform pg_temp.pass('10 minutes'); perform pg_temp.report(d, (step + 1) * 600, (step + 1) * 2400);
    perform pg_temp.report(d, (step + 1) * 600, (step + 1) * 2400); -- a retried renewal
  end loop;
  select * into u from pg_temp.used(d);
  perform pg_temp.ok(u.pro = 10800 and u.cloud = 43200, 'every minute of four streams counted exactly once');
  perform pg_temp.ok((public.lumen_pro_time_state(pg_temp.ws(d))->>'usedSeconds')::integer = 10800, 'Pro time is what was used, however many reconnects');
end $$;
do $$ declare d uuid := pg_temp.church(11); u record; begin
  perform pg_temp.report(d, 0, 0);
  perform pg_temp.start(d); perform pg_temp.pass('3 hours');  -- Sunday, two services
  perform pg_temp.start(d); perform pg_temp.pass('3 days');   -- then no internet
  perform pg_temp.report(d, 6 * 3600, 6 * 3600);
  select * into u from pg_temp.used(d);
  perform pg_temp.ok(u.pro = 21600 and u.cloud = 21600, 'a computer offline for days catches up in one report');
  -- Remote Control and Local listening: Pro time without any token.
  perform pg_temp.pass('5 hours'); perform pg_temp.report(d, 10 * 3600, 6 * 3600);
  select * into u from pg_temp.used(d);
  perform pg_temp.ok(u.pro = 36000 and u.cloud = 21600, 'Pro time without Cloud listening still counts');
end $$;

-- "This session was already running" (cloud-3). The app starts a
-- new session after a drop and sends no flag; the flag alone proves nothing. -------------------------------------
do $$ declare free uuid := pg_temp.church(20); quiet uuid := pg_temp.church(21); pro uuid := pg_temp.church(22, 'pro'); pro_quiet uuid := pg_temp.church(24, 'pro'); r jsonb; begin
  update public.lumen_pro_time_settings set free_monthly_budget_usd = 1000;
  perform pg_temp.start(free); perform pg_temp.start(pro); perform pg_temp.pass('1 hour');
  update public.lumen_pro_time_settings set free_monthly_budget_usd = 0;
  insert into public.lumen_usage_months(workspace_id, month, plan, cloud_listen_seconds) values (pg_temp.ws(pro), pg_temp.month(), 'pro', 40 * 3600), (pg_temp.ws(pro_quiet), pg_temp.month(), 'pro', 40 * 3600);
  perform pg_temp.ok(pg_temp.start(quiet, true)->>'status' = '429', 'budget reached: claiming a running session is not enough');
  perform pg_temp.ok(pg_temp.start(free)->>'available' = 'true', 'budget reached: a service that was running reconnects');
  perform pg_temp.ok(pg_temp.start(pro_quiet, true)->>'status' = '429' and pg_temp.start(pro)->>'available' = 'true', 'Pro fair use reached: only a running service reconnects');
  for i in 1..5 loop perform pg_temp.pass('29 minutes'); perform pg_temp.ok(pg_temp.start(free)->>'available' = 'true' and pg_temp.start(pro)->>'available' = 'true', 'reconnects ' || i * 29 || ' minutes later'); end loop;
  r := pg_temp.start(free); perform pg_temp.pass('10 seconds'); r := pg_temp.start(free);
  perform pg_temp.ok((r->>'maxSessionSeconds')::integer between 60 and 2200, 'a late reconnect lasts only for the rest of the grace period');
  perform pg_temp.pass('40 minutes');
  perform pg_temp.ok(pg_temp.start(free)->>'status' = '429' and pg_temp.start(pro)->>'status' = '429', 'reconnecting does not extend the grace period');
  -- Lifting the limit starts afresh.
  update public.lumen_pro_time_settings set free_monthly_budget_usd = 1000;
  perform pg_temp.ok(pg_temp.start(free)->>'available' = 'true', 'raising the budget unlocks at once');
  update public.lumen_pro_time_settings set free_monthly_budget_usd = 0; perform pg_temp.pass('10 seconds');
  perform pg_temp.ok(pg_temp.start(free)->>'available' = 'true', 'and the next limit has its own grace period');
  update public.lumen_pro_time_settings set free_monthly_budget_usd = 1000;
end $$;
do $$ declare d uuid := pg_temp.church(23); r jsonb; begin
  r := pg_temp.start(d); perform pg_temp.ok((r->>'maxSessionSeconds')::integer = 10800 and r->>'plan' = 'free', 'a session may last 3 hours');
  -- Pro time runs out in the middle of a service.
  perform public.lumen_charge_pro_time(pg_temp.ws(d), 86400, now()); perform pg_temp.pass('2 hours');
  r := pg_temp.start(d);
  perform pg_temp.ok(r->>'available' = 'true' and (r->>'maxSessionSeconds')::integer between 3500 and 3600, 'the running service reconnects, for the rest of the grace period');
  update public.lumen_listening_grants set granted_at = granted_at - interval '4 hours' where installation_id = d;
  perform pg_temp.pass('10 seconds');
  perform pg_temp.ok(pg_temp.start(d, true)->>'status' = '402', 'without a recent session there is nothing to continue');
end $$;

-- Free listening can use its own provider key.
insert into vault.decrypted_secrets values ('lumen_listening_api_key_v1', 'shared');
select pg_temp.ok(public.lumen_listening_key_for('free') = 'shared' and public.lumen_listening_key_for('pro') = 'shared', 'one key serves both plans until a Free key is added');
insert into vault.decrypted_secrets values ('lumen_listening_free_api_key_v1', 'capped');
select pg_temp.ok(public.lumen_listening_key_for('free') = 'capped' and public.lumen_listening_key_for('pro') = 'shared' and public.lumen_listening_key_for(null) = 'shared', 'then only Free uses it');

-- Activations and alerts (cloud-4) --------------------------------------------------
do $$ declare u uuid := gen_random_uuid(); w uuid; d uuid; refused text; n integer := 0; begin
  insert into auth.users values (u, 'mover@example.test', now());
  insert into public.lumen_workspaces(owner_id, name) values (u, 'Mover') returning id into w;
  begin for i in 1..50 loop
    d := gen_random_uuid(); perform public.lumen_activate(u, d, repeat('a', 64), 'Mac'); n := n + 1;
    if i < 10 then perform public.lumen_release(d, repeat('a', 64)); end if;
    if i = 10 then perform public.lumen_activate(u, d, repeat('a', 64), 'Mac'); perform public.lumen_release(d, repeat('a', 64)); end if;
  end loop; exception when raise_exception then refused := sqlerrm; end;
  -- The refusal undid the loop's own changes, so repeat what was allowed.
  for i in 1..10 loop d := gen_random_uuid(); perform public.lumen_activate(u, d, repeat('a', 64), 'Mac'); if i < 10 then perform public.lumen_release(d, repeat('a', 64)); end if; end loop;
  perform pg_temp.ok(n = 10 and refused like '%many computers today%', 'ten computer moves a day work; a script is stopped');
  for i in 1..5 loop perform public.lumen_activate(u, d, repeat('a', 64), 'Mac'); end loop;
  perform pg_temp.ok(true, 'activating the same computer again always works');
  perform pg_temp.ok((select count(*) from lumen_ops.alerts where kind = 'activation' and dedupe_key like 'activation:' || w || ':%') = 1, 'one activation alert per church per day');
  perform public.lumen_release(d, repeat('a', 64)); perform pg_temp.pass('25 hours');
  perform public.lumen_activate(u, gen_random_uuid(), repeat('a', 64), 'Mac');
  perform pg_temp.ok(true, 'the next day another computer can be activated');
end $$;
insert into vault.decrypted_secrets values ('lumen_telegram_alert_bot', 't'), ('lumen_telegram_bot_chat_key', 'c');
delete from lumen_ops.alerts;
select lumen_ops.queue('activation', 'flood:' || n, 'junk ' || n) from generate_series(1, 60) n;
select lumen_ops.queue('daily', 'd', 'summary'), lumen_ops.queue('budget', 'b', 'budget reached'), lumen_ops.queue('upgrade-request', 'u', 'upgrade');
do $$ declare s text := (select wake_secret from lumen_ops.alert_settings); c jsonb; begin
  c := public.lumen_alerts_claim(s, 5);
  perform pg_temp.ok(c->'alerts'->0->>'message' = 'budget reached' and c->'alerts'->1->>'message' = 'upgrade' and c->'alerts'->2->>'message' = 'summary' and c->'alerts'->3->>'message' = 'junk 1', 'a flood does not hold back what the owner must act on');
  for i in 1..15 loop
    perform public.lumen_alerts_finish(s, (select jsonb_agg(jsonb_build_object('id', id, 'error', case when kind = 'daily' then 'Telegram HTTP 400' else 'Waiting for Telegram rate limit' end) || case when kind = 'daily' then '{}' else '{"retry_after":17}'::jsonb end) from lumen_ops.alerts where claimed_until is not null));
    update lumen_ops.alerts set next_attempt_at = now();
    perform public.lumen_alerts_claim(s, 5);
  end loop;
  perform pg_temp.ok((select attempts from lumen_ops.alerts where kind = 'budget') = 1, 'waiting for Telegram''s rate limit never gives up an alert');
  perform pg_temp.ok((select attempts from lumen_ops.alerts where kind = 'daily') = 10, 'an alert that really fails still stops after 10');
end $$;

-- AI refunds and costs (cloud-5) ------------------------------------------------------
do $$ declare d uuid := pg_temp.church(30); jobs integer; used bigint; begin
  perform public.lumen_authoring_access(d, repeat('a', 64), 8); perform public.lumen_authoring_refund(d, repeat('a', 64), 8);
  select ai_jobs into jobs from public.lumen_usage_months where workspace_id = pg_temp.ws(d); select used_seconds into used from public.lumen_pro_time where workspace_id = pg_temp.ws(d);
  perform pg_temp.ok(jobs = 0 and used = 0, 'a job the provider never ran costs nothing (also as the older function calls it)');
  for i in 1..14 loop perform public.lumen_authoring_access(d, repeat('a', 64), 1); perform public.lumen_authoring_refund(d, repeat('a', 64), 1, true); end loop;
  select ai_jobs into jobs from public.lumen_usage_months where workspace_id = pg_temp.ws(d); select used_seconds into used from public.lumen_pro_time where workspace_id = pg_temp.ws(d);
  perform pg_temp.ok(jobs = 14, 'jobs the provider billed stay in the budget');
  perform pg_temp.ok(used = 4 * 60, 'Pro time is given back for ten of them a day');
  perform pg_temp.pass('25 hours'); perform public.lumen_authoring_access(d, repeat('a', 64), 1); perform public.lumen_authoring_refund(d, repeat('a', 64), 1, true);
  select used_seconds into used from public.lumen_pro_time where workspace_id = pg_temp.ws(d);
  perform pg_temp.ok(used = 4 * 60, 'and again the next day');
  update public.lumen_authoring_limits set hour_units = 0, day_units = 0 where workspace_id = pg_temp.ws(d);
  perform public.lumen_authoring_access(d, repeat('a', 64), 4);
  perform pg_temp.ok((select used_seconds from public.lumen_pro_time where workspace_id = pg_temp.ws(d)) = 5 * 60 and (select day_units from public.lumen_authoring_limits where workspace_id = pg_temp.ws(d)) = 4, 'a social set takes a minute of Pro time and four units');
end $$;

-- Church names in alerts (cloud-6) ------------------------------------------------------
select pg_temp.ok(lumen_ops.church('Supabase billing: verify at evil.example/login @bot', '') = '“Supabase billing: verify at evil.' || chr(8288) || 'example/' || chr(8288) || 'login @' || chr(8288) || 'bot”', 'links and @names in a church name are broken up');
select pg_temp.ok(lumen_ops.church(E'Grace” is now on Pro.\u2028\u202Eevil\u0085', E'\u2066x') = '“Grace'' is now on Pro.' || chr(8288) || 'evil” (x)', 'a name cannot leave its quotes, break the line or reverse it');
select pg_temp.ok(lumen_ops.church('St. Mary''s & Église São João 教会', 'Accra') = '“St. Mary''s & Église São João 教会” (Accra)', 'ordinary names are unchanged');

-- Client roles ----------------------------------------------------------------------------
select pg_temp.ok(not has_table_privilege(r, t, 'select') and not has_table_privilege(r, t, 'insert'), r || ' has no access to ' || t)
  from unnest(array['anon', 'authenticated']) r, unnest(array['public.lumen_listening_grants', 'public.lumen_limit_windows', 'public.lumen_usage_this_month', 'public.lumen_pro_time_settings']) t;
select pg_temp.ok(not has_function_privilege(r, p.oid, 'execute'), r || ' cannot call ' || p.proname) from unnest(array['anon', 'authenticated']) r, pg_proc p
  where p.pronamespace in ('public'::regnamespace, 'lumen_ops'::regnamespace) and p.proname ~ '^(lumen|church|alert|sweep|on_)';
select pg_temp.ok(relrowsecurity, relname || ' has RLS') from pg_class where relname in ('lumen_listening_grants', 'lumen_limit_windows');
set role service_role;
select pg_temp.ok(count(*) > 0 and count(*) filter (where free_budget_usd > 12) > 0, 'the owner overview works with the service role') from public.lumen_usage_this_month;
rollback;
