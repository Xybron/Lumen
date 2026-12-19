-- Operator alerts: tell the people running Lumen, by Telegram, about new
-- churches, activations, upgrade requests, plan changes, free Pro time running
-- out, Pro ending, Pro fair use and the free monthly budget, plus a daily
-- summary.
--
-- Database triggers queue an alert and wake the lumen-alerts function at once
-- (pg_net sends the call after the transaction commits). A sweep every 10
-- minutes adds alerts that depend on time passing and retries failed sends.
-- Alerts carry church names and plans only, never account emails.
--
-- A broken alert path never blocks sign-up, activation or metering: every
-- trigger catches its own errors.
--
-- Setup per project (see supabase/README.md): set alert_settings.function_url
-- and add the Vault secrets lumen_telegram_alert_bot and
-- lumen_telegram_bot_chat_key. Until then alerts wait in the queue.

create schema if not exists lumen_ops;
revoke all on schema lumen_ops from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_net') then
    if exists (select 1 from pg_namespace where nspname = 'extensions') then
      create extension if not exists pg_net with schema extensions;
    else
      create extension if not exists pg_net;
    end if;
  end if;
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
  end if;
end $$;

create table lumen_ops.alert_settings (
  id boolean primary key default true check (id),
  enabled boolean not null default true,
  -- https://<project-ref>.supabase.co/functions/v1/lumen-alerts
  function_url text check (function_url is null or function_url ~ '^https?://\S+/lumen-alerts$'),
  -- Sent by the database with each wake call; the function proves it back to
  -- claim alerts. Generated here, so no one has to copy it anywhere.
  wake_secret text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '')
    check (wake_secret ~ '^[a-f0-9]{64}$'),
  daily_summary boolean not null default true,
  updated_at timestamptz not null default now()
);
comment on table lumen_ops.alert_settings is 'One row. Set function_url once per project; enabled=false stops all sending (alerts still queue). daily_summary turns the 07:00 UTC summary on or off.';
insert into lumen_ops.alert_settings default values;

create table lumen_ops.alerts (
  id bigint generated always as identity primary key,
  kind text not null,
  -- One alert per event: a repeated trigger, sweep or summary adds nothing.
  dedupe_key text unique,
  message text not null check (char_length(message) between 1 and 4000),
  created_at timestamptz not null default now(),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_until timestamptz,
  sent_at timestamptz,
  last_error text
);
create index alerts_due on lumen_ops.alerts (next_attempt_at) where sent_at is null;
comment on table lumen_ops.alerts is 'Operator alerts sent to Telegram by the lumen-alerts function. Unsent rows with last_error show delivery problems; sending stops after 10 attempts.';
revoke all on all tables in schema lumen_ops from public, anon, authenticated;

-- Formatting -----------------------------------------------------------------

create function lumen_ops.hours(p_seconds numeric) returns text
language sql immutable set search_path = '' as $$
  select rtrim(rtrim(to_char(round(p_seconds / 3600.0, 1), 'FM99999990.0'), '0'), '.') || ' h'
$$;

create function lumen_ops.usd(p_amount numeric) returns text
language sql immutable set search_path = '' as $$ select '$' || to_char(p_amount, 'FM99999990.00') $$;

create function lumen_ops.day(p_at timestamptz) returns text
language sql immutable set search_path = '' as $$ select to_char(p_at at time zone 'utc', 'FMDD Mon YYYY') $$;

create function lumen_ops.church(p_name text, p_location text) returns text
language sql immutable set search_path = '' as $$
  select p_name || case when coalesce(p_location, '') <> '' then ' (' || p_location || ')' else '' end
$$;

-- Queue and wake -------------------------------------------------------------

create function lumen_ops.wake() returns void
language plpgsql security definer set search_path = '' as $$
declare s lumen_ops.alert_settings;
begin
  -- One call per transaction is enough: the function drains the whole queue.
  if current_setting('lumen_ops.woken', true) = 'yes' then return; end if;
  select * into s from lumen_ops.alert_settings;
  if not found or not s.enabled or s.function_url is null then return; end if;
  perform net.http_post(
    url := s.function_url,
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'X-Lumen-Alerts-Secret', s.wake_secret),
    timeout_milliseconds := 30000);
  perform set_config('lumen_ops.woken', 'yes', true);
exception when others then
  -- No pg_net, or the call could not be queued: the sweep retries later.
  raise warning 'lumen alerts: wake failed (%)', sqlstate;
end $$;

create function lumen_ops.queue(p_kind text, p_key text, p_message text) returns void
language plpgsql security definer set search_path = '' as $$
declare added bigint;
begin
  insert into lumen_ops.alerts (kind, dedupe_key, message) values (p_kind, p_key, left(p_message, 4000))
    on conflict (dedupe_key) do nothing returning id into added;
  if added is not null then perform lumen_ops.wake(); end if;
end $$;

-- Event triggers -------------------------------------------------------------

create function lumen_ops.on_church_created() returns trigger
language plpgsql security definer set search_path = '' as $$
declare allowance integer;
begin
  begin
    select free_allowance_minutes into allowance from public.lumen_pro_time_settings;
    perform lumen_ops.queue('church', 'church:' || new.id,
      '🆕 New church: ' || lumen_ops.church(new.name, new.location) || E'\n'
      || initcap(new.plan) || ' plan'
      || case when new.plan = 'free' and coalesce(allowance, 0) > 0
           then ' with ' || lumen_ops.hours(allowance * 60) || ' of Pro time.' else '.' end);
  exception when others then raise warning 'lumen alerts: % failed (%)', tg_name, sqlstate;
  end;
  return null;
end $$;

create function lumen_ops.on_computer_activated() returns trigger
language plpgsql security definer set search_path = '' as $$
declare w public.lumen_workspaces; activations integer;
begin
  begin
    select * into w from public.lumen_workspaces where id = new.workspace_id;
    select count(*) into activations from public.lumen_installations where workspace_id = new.workspace_id;
    perform lumen_ops.queue('activation', 'activation:' || new.id,
      '💻 ' || lumen_ops.church(w.name, w.location) || ' activated Lumen on a computer'
      || case when activations > 1 then ' again (activation ' || activations || ').' else '.' end);
  exception when others then raise warning 'lumen alerts: % failed (%)', tg_name, sqlstate;
  end;
  return null;
end $$;

create function lumen_ops.on_upgrade_requested() returns trigger
language plpgsql security definer set search_path = '' as $$
declare w public.lumen_workspaces; used bigint; allowance integer;
begin
  begin
    select * into w from public.lumen_workspaces where id = new.workspace_id;
    select used_seconds into used from public.lumen_pro_time where workspace_id = new.workspace_id;
    select free_allowance_minutes into allowance from public.lumen_pro_time_settings;
    perform lumen_ops.queue('upgrade-request', 'upgrade-request:' || new.id,
      '🙋 Upgrade request from ' || lumen_ops.church(coalesce(w.name, new.workspace_name), w.location) || E'.\n'
      || 'Free Pro time used: ' || lumen_ops.hours(coalesce(used, 0)) || ' of ' || lumen_ops.hours(coalesce(allowance, 0) * 60) || E'.\n'
      || 'Review it in lumen_upgrade_requests, then set the church''s plan to pro.');
  exception when others then raise warning 'lumen alerts: % failed (%)', tg_name, sqlstate;
  end;
  return null;
end $$;

create function lumen_ops.on_plan_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare w public.lumen_workspaces; message text;
begin
  begin
    -- A new church records its first plan too; the church alert covers that.
    if new.old_plan is null then return null; end if;
    select * into w from public.lumen_workspaces where id = new.workspace_id;
    if new.old_plan = 'free' and new.new_plan = 'pro' then
      message := '⭐ ' || lumen_ops.church(w.name, w.location) || ' is now on Pro'
        || case when new.new_pro_expires_at is not null then ' until ' || lumen_ops.day(new.new_pro_expires_at) else '' end || '.';
    elsif new.old_plan = 'pro' and new.new_plan = 'free' then
      message := '↩️ ' || lumen_ops.church(w.name, w.location) || ' moved back to Free.';
    elsif new.new_plan = 'pro' and new.old_pro_expires_at is distinct from new.new_pro_expires_at then
      message := '📅 ' || lumen_ops.church(w.name, w.location) || '''s Pro now '
        || case when new.new_pro_expires_at is null then 'has no end date.' else 'ends ' || lumen_ops.day(new.new_pro_expires_at) || '.' end;
    end if;
    if message is not null then perform lumen_ops.queue('plan', 'plan:' || new.id, message); end if;
  exception when others then raise warning 'lumen alerts: % failed (%)', tg_name, sqlstate;
  end;
  return null;
end $$;

create function lumen_ops.on_pro_time_used() returns trigger
language plpgsql security definer set search_path = '' as $$
declare w public.lumen_workspaces; allowance bigint; before bigint; label text;
begin
  begin
    select free_allowance_minutes * 60 into allowance from public.lumen_pro_time_settings;
    if coalesce(allowance, 0) <= 0 then return null; end if;
    select * into w from public.lumen_workspaces where id = new.workspace_id;
    if public.lumen_workspace_is_pro(w.plan, w.pro_expires_at, now()) then return null; end if;
    before := case when tg_op = 'UPDATE' then old.used_seconds else 0 end;
    label := lumen_ops.church(w.name, w.location);
    -- Only the highest level crossed by this change is reported.
    if new.used_seconds >= allowance and before < allowance then
      perform lumen_ops.queue('pro-time', 'pro-time:' || new.workspace_id || ':out:' || extract(epoch from coalesce(new.exhausted_at, now()))::bigint,
        '🔒 ' || label || ' has used all its free Pro time (' || lumen_ops.hours(allowance) || E').\n'
        || 'Pro features are locked until it upgrades.');
    elsif new.used_seconds >= allowance * 0.9 and before < allowance * 0.9 then
      perform lumen_ops.queue('pro-time', 'pro-time:' || new.workspace_id || ':90',
        '⚠️ ' || label || ' has used 90% of its free Pro time (' || lumen_ops.hours(new.used_seconds) || ' of ' || lumen_ops.hours(allowance) || ').');
    elsif new.used_seconds >= allowance * 0.75 and before < allowance * 0.75 then
      perform lumen_ops.queue('pro-time', 'pro-time:' || new.workspace_id || ':75',
        '⏳ ' || label || ' has used 75% of its free Pro time (' || lumen_ops.hours(new.used_seconds) || ' of ' || lumen_ops.hours(allowance) || ').');
    end if;
  exception when others then raise warning 'lumen alerts: % failed (%)', tg_name, sqlstate;
  end;
  return null;
end $$;

create trigger lumen_alert_church_created after insert on public.lumen_workspaces
  for each row execute function lumen_ops.on_church_created();
create trigger lumen_alert_computer_activated after insert on public.lumen_installations
  for each row execute function lumen_ops.on_computer_activated();
create trigger lumen_alert_upgrade_requested after insert on public.lumen_upgrade_requests
  for each row execute function lumen_ops.on_upgrade_requested();
create trigger lumen_alert_plan_changed after insert on public.lumen_plan_events
  for each row execute function lumen_ops.on_plan_changed();
create trigger lumen_alert_pro_time_started after insert on public.lumen_pro_time
  for each row execute function lumen_ops.on_pro_time_used();
-- Pro time changes every few minutes while Pro runs; only growth can cross a level.
create trigger lumen_alert_pro_time_used after update of used_seconds on public.lumen_pro_time
  for each row when (new.used_seconds > old.used_seconds) execute function lumen_ops.on_pro_time_used();

-- Time-based alerts and retries (every 10 minutes) -----------------------------

create function lumen_ops.sweep() returns void
language plpgsql security definer set search_path = '' as $$
declare s public.lumen_pro_time_settings; this_month date := public.lumen_usage_month(now()); spend numeric; r record; days integer;
begin
  select * into s from public.lumen_pro_time_settings;
  if s.free_monthly_budget_usd > 0 then
    spend := public.lumen_free_spend(this_month);
    if spend >= s.free_monthly_budget_usd then
      perform lumen_ops.queue('budget', 'budget:' || this_month || ':100',
        '🛑 Free budget reached: ' || lumen_ops.usd(spend) || ' of ' || lumen_ops.usd(s.free_monthly_budget_usd) || E' this month.\n'
        || 'New Cloud listening and AI on Free churches are paused until ' || to_char(this_month + interval '1 month', 'FMDD Mon')
        || '. Local listening and Remote Control keep working.');
    elsif spend >= s.free_monthly_budget_usd * 0.8 then
      perform lumen_ops.queue('budget', 'budget:' || this_month || ':80',
        '💸 Free budget at 80%: ' || lumen_ops.usd(spend) || ' of ' || lumen_ops.usd(s.free_monthly_budget_usd) || ' used this month.');
    end if;
  end if;

  for r in select * from public.lumen_workspaces
    where plan = 'pro' and pro_expires_at > now() and pro_expires_at <= now() + interval '7 days' loop
    days := ceil(extract(epoch from r.pro_expires_at - now()) / 86400)::integer;
    perform lumen_ops.queue('pro-ending', 'pro-ending:' || r.id || ':' || extract(epoch from r.pro_expires_at)::bigint,
      '📅 ' || lumen_ops.church(r.name, r.location) || '''s Pro ends in ' || days || case when days = 1 then ' day' else ' days' end
      || ' (' || lumen_ops.day(r.pro_expires_at) || ').');
  end loop;

  -- Pro that ran out by date: no plan change is recorded, so look for it.
  for r in select * from public.lumen_workspaces
    where plan = 'pro' and pro_expires_at <= now() and pro_expires_at > now() - interval '2 days' loop
    perform lumen_ops.queue('pro-ended', 'pro-ended:' || r.id || ':' || extract(epoch from r.pro_expires_at)::bigint,
      '⌛ ' || lumen_ops.church(r.name, r.location) || '''s Pro ended on ' || lumen_ops.day(r.pro_expires_at) || '. It has Free features now.');
  end loop;

  if s.pro_cloud_listen_hours > 0 then
    for r in select w.id, w.name, w.location from public.lumen_usage_months m join public.lumen_workspaces w on w.id = m.workspace_id
      where m.month = this_month and m.plan = 'pro' and m.cloud_listen_seconds >= s.pro_cloud_listen_hours * 3600 loop
      perform lumen_ops.queue('fair-use', 'fair-use:' || r.id || ':' || this_month,
        '🎧 ' || lumen_ops.church(r.name, r.location) || ' reached the Pro Cloud listening fair-use limit ('
        || s.pro_cloud_listen_hours || ' h this month).');
    end loop;
  end if;

  if exists (select 1 from lumen_ops.alerts where sent_at is null and attempts < 10 and next_attempt_at <= now()
      and (claimed_until is null or claimed_until < now())) then
    perform lumen_ops.wake();
  end if;
end $$;

create function lumen_ops.daily_summary() returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.lumen_pro_time_settings; allowance bigint; this_month date := public.lumen_usage_month(now());
  new_churches integer; free_count integer; pro_count integer; active integer; waiting integer; used_up integer; low integer;
begin
  if not coalesce((select daily_summary from lumen_ops.alert_settings), false) then return; end if;
  select * into s from public.lumen_pro_time_settings;
  allowance := s.free_allowance_minutes * 60;
  select count(*) into new_churches from public.lumen_workspaces where created_at > now() - interval '24 hours';
  select count(*) filter (where not public.lumen_workspace_is_pro(plan, pro_expires_at, now())),
         count(*) filter (where public.lumen_workspace_is_pro(plan, pro_expires_at, now()))
    into free_count, pro_count from public.lumen_workspaces;
  select count(distinct workspace_id) into active from public.lumen_installations
    where revoked_at is null and renewed_at > now() - interval '24 hours';
  select count(*) into waiting from public.lumen_upgrade_requests where status = 'pending';
  select count(*) filter (where t.used_seconds >= allowance),
         count(*) filter (where t.used_seconds >= allowance * 0.75 and t.used_seconds < allowance)
    into used_up, low
    from public.lumen_pro_time t join public.lumen_workspaces w on w.id = t.workspace_id
    where allowance > 0 and not public.lumen_workspace_is_pro(w.plan, w.pro_expires_at, now());
  perform lumen_ops.queue('daily', 'daily:' || (now() at time zone 'utc')::date,
    '☀️ Lumen daily summary · ' || to_char(now() at time zone 'utc', 'Dy FMDD Mon') || E'\n'
    || 'New churches (24 h): ' || new_churches || E'\n'
    || 'Churches: ' || (free_count + pro_count) || ' (' || free_count || ' Free, ' || pro_count || E' Pro)\n'
    || 'Active in the last 24 h: ' || active || E'\n'
    || 'Upgrade requests waiting: ' || waiting || E'\n'
    || 'Free Pro time: ' || used_up || ' used up, ' || low || E' above 75%\n'
    || 'Free budget this month: ' || lumen_ops.usd(public.lumen_free_spend(this_month)) || ' of ' || lumen_ops.usd(s.free_monthly_budget_usd));
end $$;

-- What the lumen-alerts function calls ----------------------------------------

create function lumen_ops.secret_ok(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  -- Compare digests so the comparison time says nothing about the secret.
  select p_secret is not null and exists (select 1 from lumen_ops.alert_settings s
    where sha256(convert_to(s.wake_secret, 'UTF8')) = sha256(convert_to(p_secret, 'UTF8')))
$$;

-- Claims due alerts for two minutes and returns them with the Telegram
-- destination. Unconfigured Telegram leaves alerts queued and unclaimed.
create function public.lumen_alerts_claim(p_secret text, p_limit integer default 25) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare token text; chat text; items jsonb;
begin
  if not lumen_ops.secret_ok(p_secret) then return jsonb_build_object('status', 401); end if;
  select trim(decrypted_secret) into token from vault.decrypted_secrets where name = 'lumen_telegram_alert_bot' limit 1;
  select trim(decrypted_secret) into chat from vault.decrypted_secrets where name = 'lumen_telegram_bot_chat_key' limit 1;
  if coalesce(token, '') = '' or coalesce(chat, '') = '' then
    return jsonb_build_object('status', 503, 'error', 'Telegram is not configured.');
  end if;
  with picked as (
    select id from lumen_ops.alerts
    where sent_at is null and attempts < 10 and next_attempt_at <= now() and (claimed_until is null or claimed_until < now())
    order by id limit greatest(1, least(coalesce(p_limit, 25), 50))
    for update skip locked
  ), claimed as (
    update lumen_ops.alerts a set claimed_until = now() + interval '2 minutes', attempts = a.attempts + 1
    from picked where a.id = picked.id
    returning a.id, a.message
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'message', message) order by id), '[]'::jsonb) into items from claimed;
  return jsonb_build_object('status', 200, 'token', token, 'chat', chat, 'alerts', items);
end $$;

-- Records each send. Failures back off (2, 4, 8 ... minutes, at most an hour),
-- or wait as long as Telegram asked.
create function public.lumen_alerts_finish(p_secret text, p_results jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare changed integer;
begin
  if not lumen_ops.secret_ok(p_secret) or jsonb_typeof(p_results) <> 'array' then return -1; end if;
  update lumen_ops.alerts a set
    sent_at = case when r.error is null then now() end,
    last_error = case when r.error is null then null else left(r.error, 300) end,
    claimed_until = null,
    next_attempt_at = case when r.error is null then a.next_attempt_at
      else now() + greatest(least(interval '1 minute' * power(2, a.attempts), interval '1 hour'),
                            make_interval(secs => least(greatest(coalesce(r.retry_after, 0), 0), 3600))) end
  from jsonb_to_recordset(p_results) as r(id bigint, error text, retry_after integer)
  where a.id = r.id and a.sent_at is null;
  get diagnostics changed = row_count;
  return changed;
end $$;

do $$ declare f text; begin
  foreach f in array array[
    'lumen_ops.hours(numeric)', 'lumen_ops.usd(numeric)', 'lumen_ops.day(timestamptz)', 'lumen_ops.church(text,text)',
    'lumen_ops.wake()', 'lumen_ops.queue(text,text,text)', 'lumen_ops.on_church_created()', 'lumen_ops.on_computer_activated()',
    'lumen_ops.on_upgrade_requested()', 'lumen_ops.on_plan_changed()', 'lumen_ops.on_pro_time_used()',
    'lumen_ops.sweep()', 'lumen_ops.daily_summary()', 'lumen_ops.secret_ok(text)',
    'public.lumen_alerts_claim(text,integer)', 'public.lumen_alerts_finish(text,jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
  grant execute on function public.lumen_alerts_claim(text, integer), public.lumen_alerts_finish(text, jsonb) to service_role;
end $$;

-- Schedules (pg_cron runs them as the migration owner).
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule('lumen-alerts-sweep', '*/10 * * * *', 'select lumen_ops.sweep()');
    perform cron.schedule('lumen-alerts-daily', '0 7 * * *', 'select lumen_ops.daily_summary()');
  else
    raise notice 'pg_cron is not available: the lumen alerts sweep and daily summary are not scheduled';
  end if;
end $$;
