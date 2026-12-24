-- Limits that hold even when the app is modified. Until now the server trusted
-- the app for every number: Cloud listening use, a "this session was already
-- running" flag, and how often a computer activates.
--
--  * Every Cloud listening token is recorded here when it is issued (a grant).
--    Reported use counts only as far as grants could have produced it, and a
--    Free church's grants are limited by the hours they allow.
--  * One Free church can use only part of the shared monthly budget. Past its
--    part, only that church pauses.
--  * A session may continue past a limit only after a recent grant, and only
--    for the grace period.
--  * Activations, repeat AI refunds and operator alerts are bounded.
--
-- Installed apps need no change. This can be applied before or after the Edge
-- Functions are deployed; applying it first is preferred.

alter table public.lumen_pro_time_settings
  add column free_workspace_monthly_usd numeric(10,2) not null default 12 check (free_workspace_monthly_usd >= 0),
  add column free_daily_grant_hours integer not null default 180 check (free_daily_grant_hours between 0 and 360),
  add column free_total_grant_hours integer not null default 360 check (free_total_grant_hours between 0 and 1000000),
  add column free_monthly_grant_hours integer not null default 120 check (free_monthly_grant_hours between 0 and 1000000),
  add column free_grant_assumed_share numeric(4,3) not null default 0.1 check (free_grant_assumed_share between 0 and 1);
comment on column public.lumen_pro_time_settings.free_workspace_monthly_usd is 'The most one Free workspace can use of free_monthly_budget_usd each month: about 24 hours of Cloud listening plus some AI. Past it, only that workspace pauses.';
comment on column public.lumen_pro_time_settings.free_daily_grant_hours is 'Cloud listening hours a Free workspace may be granted in 24 hours. Each start grants up to 3 hours, so 180 is 60 starts.';
comment on column public.lumen_pro_time_settings.free_total_grant_hours is 'Cloud listening hours a Free workspace may be granted in total, before the monthly addition. 360 is 120 starts.';
comment on column public.lumen_pro_time_settings.free_monthly_grant_hours is 'Added to free_total_grant_hours for every 30 days since the workspace was created, so many short sessions never lock a church out for good. 120 is 40 starts.';
comment on column public.lumen_pro_time_settings.free_grant_assumed_share is 'Share of granted Cloud listening time assumed to be used when less is reported. Budget only: it never uses up Pro time.';

-- One row per issued token. Times and limits only: no audio, words or tokens.
create table public.lumen_listening_grants (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.lumen_workspaces(id) on delete cascade,
  installation_id uuid not null references public.lumen_installations(id) on delete cascade,
  plan text not null check (plan in ('free','pro')),
  granted_at timestamptz not null default now(),
  max_seconds integer not null default 10800 check (max_seconds between 60 and 10800)
);
create index lumen_listening_grants_workspace on public.lumen_listening_grants(workspace_id, granted_at);
create index lumen_listening_grants_installation on public.lumen_listening_grants(installation_id, granted_at);
create index lumen_listening_grants_free on public.lumen_listening_grants(granted_at) where plan = 'free';
comment on table public.lumen_listening_grants is 'Cloud listening tokens issued. Reported use is checked against these, and they limit what a Free workspace can start.';

-- When a workspace was first seen past a budget or fair-use limit. A session
-- already running may reconnect until the grace period after this ends.
create table public.lumen_limit_windows (
  workspace_id uuid primary key references public.lumen_workspaces(id) on delete cascade,
  reached_at timestamptz not null default now()
);

alter table public.lumen_listening_grants enable row level security;
alter table public.lumen_limit_windows enable row level security;
revoke all on public.lumen_listening_grants, public.lumen_limit_windows from public, anon, authenticated;
grant all on public.lumen_listening_grants, public.lumen_limit_windows to service_role;

-- Unused allowance for clock and network delays. It refills only with time
-- that passed, so frequent reports cannot add it up.
alter table public.lumen_usage_reports add column slack_seconds integer not null default 300 check (slack_seconds between 0 and 300);
-- Counters used to be stored as claimed even when less was counted, which
-- stopped later use from counting. Bring them back to what was counted.
update public.lumen_usage_reports r set
  pro_seconds = least(r.pro_seconds, u.pro), cloud_listen_seconds = least(r.cloud_listen_seconds, u.cloud)
from (select i.id, coalesce(sum(m.pro_seconds), 0) as pro, coalesce(sum(m.cloud_listen_seconds), 0) as cloud
  from public.lumen_installations i left join public.lumen_usage_months m on m.workspace_id = i.workspace_id group by i.id) u
where u.id = r.installation_id;

-- Tokens issued before this migration: sessions running now may reconnect, and
-- use not reported yet still counts. The old counters hold one day of starts.
insert into public.lumen_listening_grants(workspace_id, installation_id, plan, granted_at)
select w.id, i.id, case when public.lumen_workspace_is_pro(w.plan, w.pro_expires_at, now()) then 'pro' else 'free' end,
  case when n = 1 then l.last_started_at else greatest(l.day_started_at, l.last_started_at - interval '1 day') end
from public.lumen_listening_limits l
join public.lumen_workspaces w on w.id = l.workspace_id
join public.lumen_installations i on i.workspace_id = w.id and i.revoked_at is null
cross join lateral generate_series(1, least(l.day_starts, 8)) n
where l.last_started_at is not null;

-- Estimated provider cost of each Free workspace in a month: what was
-- reported, or a share of the granted time when that is more.
create function public.lumen_free_costs(p_month date, p_workspace uuid default null) returns table (workspace_id uuid, usd numeric)
language sql stable security invoker set search_path = '' as $$
  select coalesce(r.workspace_id, g.workspace_id),
    greatest(coalesce(r.cloud_listen_seconds, 0), coalesce(g.seconds, 0) * s.free_grant_assumed_share) / 3600.0 * s.listen_usd_per_hour
      + coalesce(r.ai_jobs, 0) * s.ai_usd_per_job
  from (select m.workspace_id, m.cloud_listen_seconds, m.ai_jobs from public.lumen_usage_months m
      where m.month = p_month and m.plan = 'free' and (p_workspace is null or m.workspace_id = p_workspace)) r
  full join (select l.workspace_id, sum(least(l.max_seconds, greatest(extract(epoch from clock_timestamp() - l.granted_at), 0))) as seconds
      from public.lumen_listening_grants l
      where l.plan = 'free' and (p_workspace is null or l.workspace_id = p_workspace)
        and l.granted_at >= p_month::timestamp at time zone 'utc' and l.granted_at < (p_month + interval '1 month') at time zone 'utc'
      group by l.workspace_id) g on g.workspace_id = r.workspace_id
  cross join public.lumen_pro_time_settings s
$$;

create or replace function public.lumen_free_spend(p_month date) returns numeric
language sql stable security invoker set search_path = '' as $$
  select coalesce(sum(least(c.usd, s.free_workspace_monthly_usd)), 0)
  from public.lumen_free_costs(p_month) c cross join public.lumen_pro_time_settings s
$$;

-- Notes when a limit was first reached; true while a running session may still
-- reconnect.
create function public.lumen_limit_grace(p_workspace uuid, p_at timestamptz) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare since timestamptz;
begin
  insert into public.lumen_limit_windows(workspace_id, reached_at) values (p_workspace, p_at) on conflict do nothing;
  select reached_at into since from public.lumen_limit_windows where workspace_id = p_workspace;
  return p_at < since + make_interval(mins => (select grace_minutes from public.lumen_pro_time_settings));
end $$;

-- Unchanged except that cloudPaused also covers this church's own limit.
create or replace function public.lumen_pro_time_state(p_workspace uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  w public.lumen_workspaces%rowtype;
  s public.lumen_pro_time_settings%rowtype;
  t public.lumen_pro_time%rowtype;
  stamp timestamptz := clock_timestamp();
  v_month date := public.lumen_usage_month(stamp);
  resets bigint := extract(epoch from ((v_month + interval '1 month')::timestamp at time zone 'utc'))::bigint;
  cloud bigint;
  allowance bigint;
begin
  select * into w from public.lumen_workspaces where id = p_workspace;
  if not found then return null; end if;
  select * into s from public.lumen_pro_time_settings;
  if public.lumen_workspace_is_pro(w.plan, w.pro_expires_at, stamp) then
    select coalesce(sum(m.cloud_listen_seconds), 0) into cloud from public.lumen_usage_months m where m.workspace_id = p_workspace and m.month = v_month and m.plan = 'pro';
    return jsonb_build_object('cloudListenSeconds', cloud, 'cloudListenLimitSeconds', s.pro_cloud_listen_hours * 3600, 'resetsAt', resets);
  end if;
  select * into t from public.lumen_pro_time where workspace_id = p_workspace;
  allowance := s.free_allowance_minutes * 60;
  return jsonb_build_object(
    'allowanceSeconds', allowance,
    'usedSeconds', coalesce(t.used_seconds, 0),
    'graceSeconds', s.grace_minutes * 60,
    'graceUntil', case when coalesce(t.used_seconds, 0) >= allowance and t.exhausted_at is not null
      then extract(epoch from t.exhausted_at + make_interval(mins => s.grace_minutes))::bigint end,
    'aiQuickSeconds', s.ai_quick_minutes * 60,
    'aiLongSeconds', s.ai_long_minutes * 60,
    'cloudPaused', public.lumen_free_spend(v_month) >= s.free_monthly_budget_usd
      or coalesce((select c.usd from public.lumen_free_costs(v_month, p_workspace) c), 0) >= s.free_workspace_monthly_usd,
    'resetsAt', resets);
end $$;

-- The app sends its cumulative counters at each renewal. Pro time counts up to
-- the time that has passed since the last report. Cloud listening counts up to
-- what the tokens issued to this computer could have produced in that time, at
-- most four streams at once. The stored counters are what was counted, so an
-- inflated or early report cannot switch off counting later.
create or replace function public.lumen_report_usage(p_device uuid, p_hash text, p_pro bigint, p_cloud bigint) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  inst public.lumen_installations%rowtype;
  w public.lumen_workspaces%rowtype;
  r public.lumen_usage_reports%rowtype;
  stamp timestamptz := clock_timestamp();
  elapsed bigint;
  streamed bigint;
  d_pro bigint;
  d_cloud bigint;
  v_plan text;
begin
  if p_pro is null or p_cloud is null or p_pro < 0 or p_cloud < 0 or p_pro > 1000000000 or p_cloud > 4000000000 then return false; end if;
  select * into inst from public.lumen_installations where id = p_device and secret_hash = p_hash and revoked_at is null;
  if not found then return false; end if;
  -- Same lock order as activation and the access checks.
  select * into w from public.lumen_workspaces where id = inst.workspace_id for update;
  insert into public.lumen_usage_reports(installation_id, reported_at) values (p_device, inst.created_at) on conflict do nothing;
  select * into r from public.lumen_usage_reports where installation_id = p_device for update;
  elapsed := greatest(floor(extract(epoch from stamp - r.reported_at)), 0)::bigint;
  d_pro := least(greatest(p_pro - r.pro_seconds, 0), elapsed + r.slack_seconds);
  -- The app counts in 15-second steps, so allow a little either side of a token.
  select coalesce(sum(greatest(extract(epoch from
      least(g.granted_at + make_interval(secs => g.max_seconds + 60), stamp) - greatest(g.granted_at - interval '30 seconds', r.reported_at)), 0)), 0)::bigint
    into streamed from public.lumen_listening_grants g
    where g.installation_id = p_device and g.granted_at > r.reported_at - interval '181 minutes';
  d_cloud := least(greatest(p_cloud - r.cloud_listen_seconds, 0), d_pro * 4 + 8, streamed);
  update public.lumen_usage_reports set pro_seconds = r.pro_seconds + d_pro, cloud_listen_seconds = r.cloud_listen_seconds + d_cloud,
    slack_seconds = least(300, elapsed + r.slack_seconds - d_pro),
    reported_at = r.reported_at + make_interval(secs => elapsed) where installation_id = p_device;
  if d_pro = 0 and d_cloud = 0 then return true; end if;
  v_plan := case when public.lumen_workspace_is_pro(w.plan, w.pro_expires_at, stamp) then 'pro' else 'free' end;
  insert into public.lumen_usage_months as m (workspace_id, month, plan, pro_seconds, cloud_listen_seconds)
    values (w.id, public.lumen_usage_month(stamp), v_plan, d_pro, d_cloud)
  on conflict (workspace_id, month, plan) do update set
    pro_seconds = m.pro_seconds + excluded.pro_seconds, cloud_listen_seconds = m.cloud_listen_seconds + excluded.cloud_listen_seconds;
  if v_plan = 'free' and d_pro > 0 then perform public.lumen_charge_pro_time(w.id, d_pro, stamp); end if;
  return true;
end $$;

-- Free workspaces with Pro time left may use Pro; at zero, only a session
-- that was already running may reconnect, until the grace period ends. The
-- church's own monthly limit and the shared budget work the same way.
-- p_continue is the server's own finding, never the app's word.
-- Returns null when allowed, otherwise the refusal.
create or replace function public.lumen_pro_time_refusal(p_workspace uuid, p_feature text, p_continue boolean, p_at timestamptz) returns jsonb
language plpgsql volatile security invoker set search_path = '' as $$
declare
  s public.lumen_pro_time_settings%rowtype;
  t public.lumen_pro_time%rowtype;
  v_month date := public.lumen_usage_month(p_at);
  resume text := to_char((v_month + interval '1 month')::date, 'FMDD FMMonth');
  local_works text := case when p_feature = 'Cloud listening' then ' Local listening still works.' else '' end;
  message text;
  in_grace boolean;
begin
  select * into s from public.lumen_pro_time_settings;
  select * into t from public.lumen_pro_time where workspace_id = p_workspace;
  if coalesce(t.used_seconds, 0) >= s.free_allowance_minutes * 60
    and not (p_continue and t.exhausted_at is not null and p_at < t.exhausted_at + make_interval(mins => s.grace_minutes)) then
    return jsonb_build_object('status', 402, 'error', format('Your free Pro time has been used. Upgrade to Lumen Pro to keep using %s. View your plan in Settings → Account & billing.', p_feature));
  end if;
  if coalesce((select c.usd from public.lumen_free_costs(v_month, p_workspace) c), 0) >= s.free_workspace_monthly_usd then
    message := format('Your church has used this month''s %s on the Free plan. It is available again on %s, and your Pro time is unchanged.%s', p_feature, resume, local_works);
  elsif public.lumen_free_spend(v_month) >= s.free_monthly_budget_usd then
    message := format('%s on the Free plan is paused until %s. Your Pro time is unchanged.%s', p_feature, resume, local_works);
  end if;
  if message is null then
    delete from public.lumen_limit_windows where workspace_id = p_workspace;
    return null;
  end if;
  in_grace := public.lumen_limit_grace(p_workspace, p_at);
  if p_continue and in_grace then return null; end if;
  return jsonb_build_object('status', 429, 'error', message);
end $$;

create or replace function public.lumen_listening_access(p_device uuid, p_hash text, p_mint boolean default false, p_continue boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  workspace uuid;
  w public.lumen_workspaces%rowtype;
  s public.lumen_pro_time_settings%rowtype;
  t public.lumen_pro_time%rowtype;
  limits public.lumen_listening_limits%rowtype;
  stamp timestamptz := clock_timestamp();
  v_month date := public.lumen_usage_month(stamp);
  refusal jsonb;
  cloud bigint;
  granted bigint;
  granted_today bigint;
  pro boolean;
  continuing boolean;
  in_grace boolean;
  in_grace_seconds integer;
  -- One token never lasts longer than the provider's 3 hours.
  session_seconds integer := 10800;
begin
  select workspace_id into workspace from public.lumen_installations
    where id = p_device and secret_hash = p_hash and revoked_at is null;
  if workspace is null then return jsonb_build_object('status',403,'error','This computer activation is no longer valid. Sign in to continue.'); end if;
  -- Match activation/release lock order and serialize concurrent token requests.
  select * into w from public.lumen_workspaces where id = workspace for update;
  if not exists(select 1 from public.lumen_installations where id=p_device and secret_hash=p_hash and revoked_at is null)
    or w.license_status <> 'approved' or (w.valid_until is not null and w.valid_until <= stamp)
    then return jsonb_build_object('status',403,'error','Cloud listening requires an active workspace. Contact Lumen.'); end if;
  select * into s from public.lumen_pro_time_settings;
  pro := public.lumen_workspace_is_pro(w.plan, w.pro_expires_at, stamp);
  -- A session can only continue if this computer was given a token that could
  -- still have been in use a moment ago (3 hours, plus time to reconnect). The
  -- app's own word (p_continue) is ignored: a modified app can always say yes,
  -- and an honest one starts a new session after its connection drops.
  continuing := exists(select 1 from public.lumen_listening_grants
    where installation_id = p_device and granted_at > stamp - interval '190 minutes');
  if pro then
    select coalesce(sum(m.cloud_listen_seconds), 0) into cloud from public.lumen_usage_months m where m.workspace_id = workspace and m.month = v_month and m.plan = 'pro';
    if cloud >= s.pro_cloud_listen_hours * 3600 then
      in_grace := public.lumen_limit_grace(workspace, stamp);
      if not (continuing and in_grace) then return jsonb_build_object('status',429,'error',format('This month''s %s hours of Cloud listening are used. Local listening still works, and Cloud listening resets on %s.', s.pro_cloud_listen_hours, to_char((v_month + interval '1 month')::date, 'FMDD FMMonth'))); end if;
    else
      delete from public.lumen_limit_windows where workspace_id = workspace;
    end if;
  else
    refusal := public.lumen_pro_time_refusal(workspace, 'Cloud listening', continuing, stamp);
    if refusal is not null then return refusal; end if;
    select coalesce(sum(max_seconds), 0), coalesce(sum(max_seconds) filter (where granted_at > stamp - interval '1 day'), 0)
      into granted, granted_today from public.lumen_listening_grants where workspace_id = workspace and plan = 'free';
    if granted_today >= s.free_daily_grant_hours * 3600 then
      return jsonb_build_object('status',429,'error','Cloud listening has been started many times today. Local listening still works, and Cloud listening is available again tomorrow.'); end if;
    if granted >= (s.free_total_grant_hours + floor(extract(epoch from stamp - w.created_at) / 2592000) * s.free_monthly_grant_hours) * 3600 then
      return jsonb_build_object('status',429,'error','Your church has used its Cloud listening starts on the Free plan for now. More are added every month, and Local listening still works. Upgrade to Lumen Pro in Settings → Account & billing to keep using Cloud listening.'); end if;
    select * into t from public.lumen_pro_time where workspace_id = workspace;
    session_seconds := greatest(60, least(session_seconds, case when coalesce(t.used_seconds, 0) >= s.free_allowance_minutes * 60
      then extract(epoch from t.exhausted_at - stamp) else s.free_allowance_minutes * 60 - coalesce(t.used_seconds, 0) end + s.grace_minutes * 60))::integer;
  end if;
  -- Past a budget or fair-use limit (a window exists only then), a token lasts
  -- no longer than the grace period.
  select least(session_seconds, greatest(60, extract(epoch from reached_at + make_interval(mins => s.grace_minutes) - stamp)))::integer
    into in_grace_seconds from public.lumen_limit_windows where workspace_id = workspace;
  session_seconds := coalesce(in_grace_seconds, session_seconds);
  if not p_mint then return jsonb_build_object('available',true,'plan',case when pro then 'pro' else 'free' end); end if;
  insert into public.lumen_listening_limits(workspace_id) values(workspace) on conflict do nothing;
  select * into limits from public.lumen_listening_limits where workspace_id=workspace for update;
  if limits.hour_started_at <= stamp - interval '1 hour' then limits.hour_started_at := stamp; limits.hour_starts := 0; end if;
  if limits.day_started_at <= stamp - interval '1 day' then limits.day_started_at := stamp; limits.day_starts := 0; end if;
  -- Counts issuance attempts, including provider failures, to bound retry storms.
  if limits.last_started_at > stamp - interval '5 seconds' or limits.hour_starts >= 30 or limits.day_starts >= 120
    then return jsonb_build_object('status',429,'error','Cloud listening has had too many starts. Please wait before trying again, or use Local.'); end if;
  update public.lumen_listening_limits set hour_started_at=limits.hour_started_at, hour_starts=limits.hour_starts+1,
    day_started_at=limits.day_started_at, day_starts=limits.day_starts+1, last_started_at=stamp where workspace_id=workspace;
  -- Free grants count towards the total for good; old Pro grants have no use.
  delete from public.lumen_listening_grants where workspace_id = workspace and plan = 'pro' and granted_at < stamp - interval '90 days';
  insert into public.lumen_listening_grants(workspace_id, installation_id, plan, granted_at, max_seconds)
    values (workspace, p_device, case when pro then 'pro' else 'free' end, stamp, session_seconds);
  return jsonb_build_object('available',true,'plan',case when pro then 'pro' else 'free' end,'maxSessionSeconds',session_seconds);
end;
$$;

-- Free listening can use its own provider key, in a provider project with its
-- own hard spending limit: add lumen_listening_free_api_key_v1 to Vault. Until
-- then Free uses the same key as Pro.
create function public.lumen_listening_key_for(p_plan text) returns text
language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets
  where coalesce(trim(decrypted_secret), '') <> ''
    and (name = 'lumen_listening_api_key_v1' or (p_plan = 'free' and name = 'lumen_listening_free_api_key_v1'))
  order by (name = 'lumen_listening_free_api_key_v1') desc limit 1
$$;

-- AI jobs -------------------------------------------------------------------

alter table public.lumen_authoring_limits add column day_refunds integer not null default 0;

create or replace function public.lumen_authoring_access(p_device uuid,p_hash text,p_cost integer default 0)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  workspace uuid;
  w public.lumen_workspaces%rowtype;
  limits public.lumen_authoring_limits%rowtype;
  stamp timestamptz := clock_timestamp();
  pro boolean;
  refusal jsonb;
  minutes integer;
begin
  if p_cost is null or p_cost not in (0,1,4,8) then return jsonb_build_object('status',400,'error','Invalid authoring request.'); end if;
  select workspace_id into workspace from public.lumen_installations
    where id=p_device and secret_hash=p_hash and revoked_at is null;
  if workspace is null then return jsonb_build_object('status',403,'error','This computer activation is no longer valid. Sign in to continue.'); end if;
  -- Use the activation/release lock order; recheck proof after acquiring it.
  select * into w from public.lumen_workspaces where id=workspace for update;
  if not exists(select 1 from public.lumen_installations where id=p_device and secret_hash=p_hash and revoked_at is null)
    or w.license_status<>'approved' or (w.valid_until is not null and w.valid_until<=stamp)
    then return jsonb_build_object('status',403,'error','Intelligent authoring requires an active workspace. Contact Lumen.'); end if;
  pro := public.lumen_workspace_is_pro(w.plan, w.pro_expires_at, stamp);
  if not pro then
    refusal := public.lumen_pro_time_refusal(workspace, 'AI writing and Create & Share', false, stamp);
    if refusal is not null then return refusal; end if;
  end if;
  if p_cost=0 then return jsonb_build_object('available',true); end if;
  insert into public.lumen_authoring_limits(workspace_id) values(workspace) on conflict do nothing;
  select * into limits from public.lumen_authoring_limits where workspace_id=workspace for update;
  if limits.hour_started_at<=stamp-interval '1 hour' then limits.hour_started_at:=stamp;limits.hour_units:=0;end if;
  if limits.day_started_at<=stamp-interval '1 day' then limits.day_started_at:=stamp;limits.day_units:=0;limits.day_refunds:=0;end if;
  -- One cleanup = one unit; a social set = four (it reads a whole recap, but
  -- uses the Pro time of a quick job); a long transcript recap = eight. Failed attempts
  -- count too, so retries cannot evade the shared workspace budget.
  if limits.hour_units+p_cost>60 or limits.day_units+p_cost>240
    then return jsonb_build_object('status',429,'error','Your workspace has reached its authoring limit. Please wait before trying again.'); end if;
  update public.lumen_authoring_limits set hour_started_at=limits.hour_started_at,hour_units=limits.hour_units+p_cost,
    day_started_at=limits.day_started_at,day_units=limits.day_units+p_cost,day_refunds=limits.day_refunds,last_started_at=stamp where workspace_id=workspace;
  insert into public.lumen_usage_months as m (workspace_id, month, plan, ai_jobs)
    values (workspace, public.lumen_usage_month(stamp), case when pro then 'pro' else 'free' end, 1)
  on conflict (workspace_id, month, plan) do update set ai_jobs = m.ai_jobs + 1;
  if not pro then
    select case when p_cost = 8 then ai_long_minutes else ai_quick_minutes end into minutes from public.lumen_pro_time_settings;
    perform public.lumen_charge_pro_time(workspace, minutes * 60, stamp);
  end if;
  return jsonb_build_object('available',true);
end;
$$;

-- Gives back the Pro time a failed job reserved. A job the provider never ran
-- also leaves the budget. One it did run (p_spent) stays in the budget, because
-- it was billed, and is given back at most 10 times a day. Rate-limit units
-- stay spent so retries remain bounded.
drop function public.lumen_authoring_refund(uuid, text, integer);
create function public.lumen_authoring_refund(p_device uuid, p_hash text, p_cost integer, p_spent boolean default false) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  workspace uuid;
  w public.lumen_workspaces%rowtype;
  stamp timestamptz := clock_timestamp();
  pro boolean;
  minutes integer;
begin
  if p_cost is null or p_cost not in (1,4,8) then return; end if;
  select workspace_id into workspace from public.lumen_installations where id=p_device and secret_hash=p_hash and revoked_at is null;
  if workspace is null then return; end if;
  select * into w from public.lumen_workspaces where id=workspace for update;
  pro := public.lumen_workspace_is_pro(w.plan, w.pro_expires_at, stamp);
  if coalesce(p_spent, false) then
    -- The day was started or renewed when the job was reserved.
    update public.lumen_authoring_limits set day_refunds = day_refunds + 1 where workspace_id = workspace and day_refunds < 10;
    if not found then return; end if;
  else
    update public.lumen_usage_months set ai_jobs = greatest(ai_jobs - 1, 0)
      where workspace_id = workspace and month = public.lumen_usage_month(stamp) and plan = case when pro then 'pro' else 'free' end;
  end if;
  if not pro then
    select case when p_cost = 8 then ai_long_minutes else ai_quick_minutes end into minutes from public.lumen_pro_time_settings;
    perform public.lumen_charge_pro_time(workspace, -minutes * 60, stamp);
  end if;
end $$;

-- Activations ---------------------------------------------------------------

create or replace function public.lumen_activate(p_owner uuid, p_device uuid, p_hash text, p_label text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare w public.lumen_workspaces; d public.lumen_installations;
begin
  select * into w from public.lumen_workspaces where owner_id = p_owner for update;
  if not found then raise exception 'Create your church workspace first.'; end if;
  if w.license_status <> 'approved' or (w.valid_until is not null and w.valid_until <= now()) then
    raise exception 'Your workspace is waiting for license approval.';
  end if;
  select * into d from public.lumen_installations where workspace_id = w.id and revoked_at is null;
  if found and (d.id <> p_device or d.secret_hash <> p_hash) then
    raise exception 'This workspace is active on another computer. On that computer, open Settings > Workspace license and choose Sign out & release this computer. Then try again here.';
  end if;
  -- Moving computers a few times a day is normal; a script doing it is not.
  -- Activating the same computer again never counts.
  if not exists (select 1 from public.lumen_installations where id = p_device)
    and (select count(*) from public.lumen_installations where workspace_id = w.id and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'This workspace has been activated on many computers today. Please try again tomorrow, or contact Lumen for help now.';
  end if;
  insert into public.lumen_installations(id, workspace_id, secret_hash, label)
    values (p_device, w.id, p_hash, p_label)
    on conflict (id) do update set renewed_at = now()
    where lumen_installations.workspace_id = w.id and lumen_installations.secret_hash = p_hash and lumen_installations.revoked_at is null;
  if not found then raise exception 'This computer activation was revoked. Contact Lumen.'; end if;
  return to_jsonb(w);
end $$;

-- Operator alerts -------------------------------------------------------------

-- Church names are typed by anyone who signs up. Quote them, so they cannot
-- pass for Lumen's own words, drop characters that reorder or break a line, and
-- put an invisible joiner after . / @ : so Telegram does not make links of them.
-- The stored name is unchanged.
create or replace function lumen_ops.church(p_name text, p_location text) returns text
language sql immutable set search_path = '' as $$
  select regexp_replace(regexp_replace('“' || translate(p_name, '“”"', repeat('''', 3)) || '”'
      || case when coalesce(p_location, '') <> '' then ' (' || translate(p_location, '“”"', repeat('''', 3)) || ')' else '' end,
    '[\u0001-\u001F\u007F-\u009F\u200B\u200E\u200F\u2028-\u202E\u2060-\u2069\uFEFF]', '', 'g'),
    '([./@:\u3002\uFF0E])(?=[^[:space:]])', '\1' || chr(8288), 'g')
$$;

-- One activation alert per church per day, however many computers it moves to.
create or replace function lumen_ops.on_computer_activated() returns trigger
language plpgsql security definer set search_path = '' as $$
declare w public.lumen_workspaces; activations integer;
begin
  begin
    select * into w from public.lumen_workspaces where id = new.workspace_id;
    select count(*) into activations from public.lumen_installations where workspace_id = new.workspace_id;
    perform lumen_ops.queue('activation', 'activation:' || new.workspace_id || ':' || (now() at time zone 'utc')::date,
      '💻 ' || lumen_ops.church(w.name, w.location) || ' activated Lumen on a computer'
      || case when activations > 1 then ' again (activation ' || activations || ').' else '.' end);
  exception when others then raise warning 'lumen alerts: % failed (%)', tg_name, sqlstate;
  end;
  return null;
end $$;

create or replace function lumen_ops.sweep() returns void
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

  -- One church past its own part of the budget: worth a look.
  if s.free_workspace_monthly_usd > 0 then
    for r in select w.id, w.name, w.location, c.usd from public.lumen_free_costs(this_month) c join public.lumen_workspaces w on w.id = c.workspace_id
      where c.usd >= s.free_workspace_monthly_usd loop
      perform lumen_ops.queue('budget-share', 'budget-share:' || r.id || ':' || this_month,
        '📊 ' || lumen_ops.church(r.name, r.location) || ' has used its part of the Free budget: ' || lumen_ops.usd(r.usd) || E' this month.\n'
        || 'Its new Cloud listening and AI are paused until ' || to_char(this_month + interval '1 month', 'FMDD Mon') || '. Other churches are not affected.');
    end loop;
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

-- What the owner must act on goes first, then the rest oldest first, so a
-- flood of sign-ups cannot hold back a budget warning or an upgrade request.
create function lumen_ops.alert_rank(p_kind text) returns integer
language sql immutable set search_path = '' as $$
  select case when p_kind in ('budget', 'budget-share', 'upgrade-request', 'plan') then 0 when p_kind in ('church', 'activation') then 2 else 1 end
$$;

create or replace function public.lumen_alerts_claim(p_secret text, p_limit integer default 25) returns jsonb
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
    order by lumen_ops.alert_rank(kind), id limit greatest(1, least(coalesce(p_limit, 25), 50))
    for update skip locked
  ), claimed as (
    update lumen_ops.alerts a set claimed_until = now() + interval '2 minutes', attempts = a.attempts + 1
    from picked where a.id = picked.id
    returning a.id, a.kind, a.message
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'message', message) order by lumen_ops.alert_rank(kind), id), '[]'::jsonb) into items from claimed;
  return jsonb_build_object('status', 200, 'token', token, 'chat', chat, 'alerts', items);
end $$;

-- Waiting for Telegram's rate limit is not a failed attempt: only real
-- failures count towards the 10 after which an alert is given up.
create or replace function public.lumen_alerts_finish(p_secret text, p_results jsonb) returns integer
language plpgsql security definer set search_path = '' as $$
declare changed integer;
begin
  if not lumen_ops.secret_ok(p_secret) or jsonb_typeof(p_results) <> 'array' then return -1; end if;
  update lumen_ops.alerts a set
    sent_at = case when r.error is null then now() end,
    last_error = case when r.error is null then null else left(r.error, 300) end,
    claimed_until = null,
    attempts = a.attempts - case when r.error is not null and r.retry_after is not null then 1 else 0 end,
    next_attempt_at = case when r.error is null then a.next_attempt_at
      else now() + greatest(least(interval '1 minute' * power(2, a.attempts), interval '1 hour'),
                            make_interval(secs => least(greatest(coalesce(r.retry_after, 0), 0), 3600))) end
  from jsonb_to_recordset(p_results) as r(id bigint, error text, retry_after integer)
  where a.id = r.id and a.sent_at is null;
  get diagnostics changed = row_count;
  return changed;
end $$;

-- Owner overview: also shows tokens issued and each church's part of the budget.
create or replace view public.lumen_usage_this_month with (security_invoker = true) as
  select w.name as workspace, w.plan, coalesce(m.plan, g.plan) as usage_plan,
    round(coalesce(m.pro_seconds, 0) / 3600.0, 2) as pro_hours,
    round(coalesce(m.cloud_listen_seconds, 0) / 3600.0, 2) as cloud_listen_hours,
    coalesce(m.ai_jobs, 0) as ai_jobs,
    round(coalesce(m.cloud_listen_seconds, 0) / 3600.0 * s.listen_usd_per_hour + coalesce(m.ai_jobs, 0) * s.ai_usd_per_job, 2) as estimated_usd,
    round(coalesce(t.used_seconds, 0) / 3600.0, 2) as free_pro_hours_used_total,
    coalesce(g.starts, 0)::integer as cloud_starts,
    round(coalesce(g.seconds, 0) / 3600.0, 2) as cloud_hours_granted,
    round(c.usd, 2) as free_budget_usd
  from (select * from public.lumen_usage_months where month = public.lumen_usage_month(now())) m
  full join (select workspace_id, plan, count(*) as starts, sum(max_seconds) as seconds from public.lumen_listening_grants
      where granted_at >= public.lumen_usage_month(now())::timestamp at time zone 'utc' group by workspace_id, plan) g
    on g.workspace_id = m.workspace_id and g.plan = m.plan
  join public.lumen_workspaces w on w.id = coalesce(m.workspace_id, g.workspace_id)
  cross join public.lumen_pro_time_settings s
  left join public.lumen_pro_time t on t.workspace_id = w.id
  left join public.lumen_free_costs(public.lumen_usage_month(now())) c on c.workspace_id = w.id and coalesce(m.plan, g.plan) = 'free';
revoke all on public.lumen_usage_this_month from public, anon, authenticated;
grant select on public.lumen_usage_this_month to service_role;

do $$ declare f text; begin
  foreach f in array array[
    'public.lumen_free_costs(date,uuid)', 'public.lumen_limit_grace(uuid,timestamptz)', 'public.lumen_listening_key_for(text)',
    'public.lumen_authoring_refund(uuid,text,integer,boolean)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
  revoke all on function lumen_ops.alert_rank(text) from public, anon, authenticated;
end $$;
