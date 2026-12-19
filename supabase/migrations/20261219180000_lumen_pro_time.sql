-- Pro time: Free workspaces get an allowance of Pro time that only runs down
-- while Pro features work. Lumen Listen and Remote Control count by the
-- minute (reported by the app at each license renewal); AI jobs are charged
-- here, a fixed number of minutes each. When it is used up, Pro features lock
-- until the workspace upgrades; a session that is already running may continue
-- for the grace period so a service is never cut off.
--
-- A monthly budget bounds what free Pro time can cost in provider fees, and
-- Pro workspaces have a monthly fair-use limit on Cloud listening. Neither
-- limit stops a running session. All numbers live in one settings row that
-- can be edited in the Table Editor; apps pick changes up within 10 minutes.

create table public.lumen_pro_time_settings (
  id boolean primary key default true check (id),
  free_allowance_minutes integer not null default 1440 check (free_allowance_minutes between 0 and 525600),
  free_monthly_budget_usd numeric(10,2) not null default 50 check (free_monthly_budget_usd >= 0),
  pro_cloud_listen_hours integer not null default 40 check (pro_cloud_listen_hours between 0 and 744),
  listen_usd_per_hour numeric(8,4) not null default 0.45 check (listen_usd_per_hour >= 0),
  ai_usd_per_job numeric(8,4) not null default 0.01 check (ai_usd_per_job >= 0),
  ai_quick_minutes integer not null default 1 check (ai_quick_minutes between 0 and 1440),
  ai_long_minutes integer not null default 5 check (ai_long_minutes between 0 and 1440),
  grace_minutes integer not null default 180 check (grace_minutes between 0 and 1440),
  updated_at timestamptz not null default now()
);
comment on table public.lumen_pro_time_settings is 'One row. Free Pro time allowance, the monthly budget for free Pro time, the Pro Cloud listening fair-use limit and AI job charges. Apps pick up changes at their next license check (within 10 minutes).';
comment on column public.lumen_pro_time_settings.free_monthly_budget_usd is 'Estimated provider spend on Free workspaces per calendar month (UTC). When reached, new Cloud listening and AI jobs on Free pause until next month; Local listening and Remote Control keep working.';
comment on column public.lumen_pro_time_settings.ai_usd_per_job is 'Conservative estimate of one AI job, used only for the budget.';
insert into public.lumen_pro_time_settings default values;

create table public.lumen_pro_time (
  workspace_id uuid primary key references public.lumen_workspaces(id) on delete cascade,
  used_seconds bigint not null default 0 check (used_seconds >= 0),
  exhausted_at timestamptz,
  updated_at timestamptz not null default now()
);
comment on table public.lumen_pro_time is 'Free Pro time used by each workspace. exhausted_at starts the grace period for sessions that were running when time ran out. Lower used_seconds to give time back.';

-- Cumulative counters per installation make reports idempotent: a retried or
-- repeated renewal adds nothing.
create table public.lumen_usage_reports (
  installation_id uuid primary key references public.lumen_installations(id) on delete cascade,
  pro_seconds bigint not null default 0 check (pro_seconds >= 0),
  cloud_listen_seconds bigint not null default 0 check (cloud_listen_seconds >= 0),
  reported_at timestamptz not null default now()
);

create table public.lumen_usage_months (
  workspace_id uuid not null references public.lumen_workspaces(id) on delete cascade,
  month date not null,
  plan text not null check (plan in ('free','pro')),
  pro_seconds bigint not null default 0 check (pro_seconds >= 0),
  cloud_listen_seconds bigint not null default 0 check (cloud_listen_seconds >= 0),
  ai_jobs integer not null default 0 check (ai_jobs >= 0),
  primary key (workspace_id, month, plan)
);
create index lumen_usage_months_month on public.lumen_usage_months(month, plan);
comment on table public.lumen_usage_months is 'Usage per workspace per calendar month (UTC), split by the plan at the time. Counts only: no content.';

alter table public.lumen_pro_time_settings enable row level security;
alter table public.lumen_pro_time enable row level security;
alter table public.lumen_usage_reports enable row level security;
alter table public.lumen_usage_months enable row level security;
revoke all on public.lumen_pro_time_settings, public.lumen_pro_time, public.lumen_usage_reports, public.lumen_usage_months from public, anon, authenticated;
grant select, update on public.lumen_pro_time_settings to service_role;
grant all on public.lumen_pro_time, public.lumen_usage_reports, public.lumen_usage_months to service_role;

create function public.lumen_usage_month(p_at timestamptz) returns date
language sql immutable set search_path = '' as $$ select date_trunc('month', p_at at time zone 'utc')::date $$;

create function public.lumen_workspace_is_pro(p_plan text, p_expires timestamptz, p_at timestamptz) returns boolean
language sql immutable set search_path = '' as $$ select p_plan = 'pro' and (p_expires is null or p_expires > p_at) $$;

-- Estimated provider spend by Free workspaces in a month.
create function public.lumen_free_spend(p_month date) returns numeric
language sql stable security invoker set search_path = '' as $$
  select coalesce((select sum(m.cloud_listen_seconds) from public.lumen_usage_months m where m.month = p_month and m.plan = 'free'), 0) / 3600.0 * s.listen_usd_per_hour
       + coalesce((select sum(m.ai_jobs) from public.lumen_usage_months m where m.month = p_month and m.plan = 'free'), 0) * s.ai_usd_per_job
  from public.lumen_pro_time_settings s
$$;

-- Adds (or with a negative value, returns) free Pro time.
create function public.lumen_charge_pro_time(p_workspace uuid, p_seconds bigint, p_at timestamptz) returns void
language plpgsql security invoker set search_path = '' as $$
declare allowance bigint;
begin
  select free_allowance_minutes * 60 into allowance from public.lumen_pro_time_settings;
  insert into public.lumen_pro_time as t (workspace_id, used_seconds, exhausted_at, updated_at)
    values (p_workspace, greatest(p_seconds, 0), case when greatest(p_seconds, 0) >= allowance then p_at end, p_at)
  on conflict (workspace_id) do update set
    used_seconds = greatest(t.used_seconds + p_seconds, 0),
    exhausted_at = case when greatest(t.used_seconds + p_seconds, 0) >= allowance then coalesce(t.exhausted_at, p_at) end,
    updated_at = p_at;
end $$;

-- What the signed license tells the app. Times are Unix seconds.
create function public.lumen_pro_time_state(p_workspace uuid) returns jsonb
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
    'cloudPaused', public.lumen_free_spend(v_month) >= s.free_monthly_budget_usd,
    'resetsAt', resets);
end $$;

-- The app sends its cumulative counters at each renewal. Only the increase
-- since the last report counts, and never more than the time that has passed.
create function public.lumen_report_usage(p_device uuid, p_hash text, p_pro bigint, p_cloud bigint) returns boolean
language plpgsql security invoker set search_path = '' as $$
declare
  inst public.lumen_installations%rowtype;
  w public.lumen_workspaces%rowtype;
  r public.lumen_usage_reports%rowtype;
  stamp timestamptz := clock_timestamp();
  elapsed bigint;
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
  elapsed := greatest(extract(epoch from stamp - r.reported_at)::bigint, 0) + 300;
  d_pro := least(greatest(p_pro - r.pro_seconds, 0), elapsed);
  d_cloud := least(greatest(p_cloud - r.cloud_listen_seconds, 0), elapsed * 4);
  update public.lumen_usage_reports set pro_seconds = greatest(r.pro_seconds, p_pro),
    cloud_listen_seconds = greatest(r.cloud_listen_seconds, p_cloud), reported_at = stamp where installation_id = p_device;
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
-- that was already running may reconnect, until the grace period ends.
-- Returns null when allowed, otherwise the refusal.
create function public.lumen_pro_time_refusal(p_workspace uuid, p_feature text, p_continue boolean, p_at timestamptz) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  s public.lumen_pro_time_settings%rowtype;
  t public.lumen_pro_time%rowtype;
  v_month date := public.lumen_usage_month(p_at);
  resume text := to_char((v_month + interval '1 month')::date, 'FMDD FMMonth');
begin
  select * into s from public.lumen_pro_time_settings;
  select * into t from public.lumen_pro_time where workspace_id = p_workspace;
  if coalesce(t.used_seconds, 0) >= s.free_allowance_minutes * 60
    and not (p_continue and t.exhausted_at is not null and p_at < t.exhausted_at + make_interval(mins => s.grace_minutes)) then
    return jsonb_build_object('status', 402, 'error', format('Your free Pro time has been used. Upgrade to Lumen Pro to keep using %s. View your plan in Settings → Account & billing.', p_feature));
  end if;
  if not p_continue and public.lumen_free_spend(v_month) >= s.free_monthly_budget_usd then
    return jsonb_build_object('status', 429, 'error', format('%s on the Free plan is paused until %s. Your Pro time is unchanged.%s', p_feature, resume,
      case when p_feature = 'Cloud listening' then ' Local listening still works.' else '' end));
  end if;
  return null;
end $$;

drop function public.lumen_listening_access(uuid, text, boolean);
create function public.lumen_listening_access(p_device uuid, p_hash text, p_mint boolean default false, p_continue boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  workspace uuid;
  w public.lumen_workspaces%rowtype;
  limits public.lumen_listening_limits%rowtype;
  stamp timestamptz := clock_timestamp();
  v_month date := public.lumen_usage_month(stamp);
  refusal jsonb;
  cloud bigint;
  hours integer;
begin
  select workspace_id into workspace from public.lumen_installations
    where id = p_device and secret_hash = p_hash and revoked_at is null;
  if workspace is null then return jsonb_build_object('status',403,'error','This computer activation is no longer valid. Sign in to continue.'); end if;
  -- Match activation/release lock order and serialize concurrent token requests.
  select * into w from public.lumen_workspaces where id = workspace for update;
  if not exists(select 1 from public.lumen_installations where id=p_device and secret_hash=p_hash and revoked_at is null)
    or w.license_status <> 'approved' or (w.valid_until is not null and w.valid_until <= stamp)
    then return jsonb_build_object('status',403,'error','Cloud listening requires an active workspace. Contact Lumen.'); end if;
  if public.lumen_workspace_is_pro(w.plan, w.pro_expires_at, stamp) then
    if not coalesce(p_continue, false) then
      select pro_cloud_listen_hours into hours from public.lumen_pro_time_settings;
      select coalesce(sum(m.cloud_listen_seconds), 0) into cloud from public.lumen_usage_months m where m.workspace_id = workspace and m.month = v_month and m.plan = 'pro';
      if cloud >= hours * 3600 then return jsonb_build_object('status',429,'error',format('This month''s %s hours of Cloud listening are used. Local listening still works, and Cloud listening resets on %s.', hours, to_char((v_month + interval '1 month')::date, 'FMDD FMMonth'))); end if;
    end if;
  else
    refusal := public.lumen_pro_time_refusal(workspace, 'Cloud listening', coalesce(p_continue, false), stamp);
    if refusal is not null then return refusal; end if;
  end if;
  if not p_mint then return jsonb_build_object('available',true); end if;
  insert into public.lumen_listening_limits(workspace_id) values(workspace) on conflict do nothing;
  select * into limits from public.lumen_listening_limits where workspace_id=workspace for update;
  if limits.hour_started_at <= stamp - interval '1 hour' then limits.hour_started_at := stamp; limits.hour_starts := 0; end if;
  if limits.day_started_at <= stamp - interval '1 day' then limits.day_started_at := stamp; limits.day_starts := 0; end if;
  -- Counts issuance attempts, including provider failures, to bound retry storms.
  if limits.last_started_at > stamp - interval '5 seconds' or limits.hour_starts >= 30 or limits.day_starts >= 120
    then return jsonb_build_object('status',429,'error','Cloud listening has had too many starts. Please wait before trying again, or use Local.'); end if;
  update public.lumen_listening_limits set hour_started_at=limits.hour_started_at, hour_starts=limits.hour_starts+1,
    day_started_at=limits.day_started_at, day_starts=limits.day_starts+1, last_started_at=stamp where workspace_id=workspace;
  return jsonb_build_object('available',true);
end;
$$;

-- Completed edits may be followed immediately by another action. Atomic hourly
-- and daily budgets still limit every request, including concurrent requests.
-- Free workspaces pay for each job in Pro time when it is reserved; a job the
-- provider fails is refunded by lumen_authoring_refund.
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
  if p_cost is null or p_cost not in (0,1,8) then return jsonb_build_object('status',400,'error','Invalid authoring request.'); end if;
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
  if limits.day_started_at<=stamp-interval '1 day' then limits.day_started_at:=stamp;limits.day_units:=0;end if;
  -- One cleanup = one unit; a long transcript recap = eight. Failed attempts
  -- count too, so retries cannot evade the shared workspace budget.
  if limits.hour_units+p_cost>60 or limits.day_units+p_cost>240
    then return jsonb_build_object('status',429,'error','Your workspace has reached its authoring limit. Please wait before trying again.'); end if;
  update public.lumen_authoring_limits set hour_started_at=limits.hour_started_at,hour_units=limits.hour_units+p_cost,
    day_started_at=limits.day_started_at,day_units=limits.day_units+p_cost,last_started_at=stamp where workspace_id=workspace;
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

-- Gives back the Pro time and budget a failed job reserved. Rate-limit units
-- stay spent so retries remain bounded.
create function public.lumen_authoring_refund(p_device uuid, p_hash text, p_cost integer) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  workspace uuid;
  w public.lumen_workspaces%rowtype;
  stamp timestamptz := clock_timestamp();
  pro boolean;
  minutes integer;
begin
  if p_cost is null or p_cost not in (1,8) then return; end if;
  select workspace_id into workspace from public.lumen_installations where id=p_device and secret_hash=p_hash and revoked_at is null;
  if workspace is null then return; end if;
  select * into w from public.lumen_workspaces where id=workspace for update;
  pro := public.lumen_workspace_is_pro(w.plan, w.pro_expires_at, stamp);
  update public.lumen_usage_months set ai_jobs = greatest(ai_jobs - 1, 0)
    where workspace_id = workspace and month = public.lumen_usage_month(stamp) and plan = case when pro then 'pro' else 'free' end;
  if not pro then
    select case when p_cost = 8 then ai_long_minutes else ai_quick_minutes end into minutes from public.lumen_pro_time_settings;
    perform public.lumen_charge_pro_time(workspace, -minutes * 60, stamp);
  end if;
end $$;

-- Owner overview for the SQL editor: this month's usage and estimated cost.
create view public.lumen_usage_this_month with (security_invoker = true) as
  select w.name as workspace, w.plan, m.plan as usage_plan,
    round(m.pro_seconds / 3600.0, 2) as pro_hours,
    round(m.cloud_listen_seconds / 3600.0, 2) as cloud_listen_hours,
    m.ai_jobs,
    round(m.cloud_listen_seconds / 3600.0 * s.listen_usd_per_hour + m.ai_jobs * s.ai_usd_per_job, 2) as estimated_usd,
    round(coalesce(t.used_seconds, 0) / 3600.0, 2) as free_pro_hours_used_total
  from public.lumen_usage_months m
  join public.lumen_workspaces w on w.id = m.workspace_id
  cross join public.lumen_pro_time_settings s
  left join public.lumen_pro_time t on t.workspace_id = m.workspace_id
  where m.month = public.lumen_usage_month(now());
revoke all on public.lumen_usage_this_month from public, anon, authenticated;
grant select on public.lumen_usage_this_month to service_role;

do $$ declare f text; begin
  foreach f in array array[
    'public.lumen_usage_month(timestamptz)', 'public.lumen_workspace_is_pro(text,timestamptz,timestamptz)',
    'public.lumen_free_spend(date)', 'public.lumen_charge_pro_time(uuid,bigint,timestamptz)', 'public.lumen_pro_time_state(uuid)',
    'public.lumen_report_usage(uuid,text,bigint,bigint)', 'public.lumen_pro_time_refusal(uuid,text,boolean,timestamptz)',
    'public.lumen_listening_access(uuid,text,boolean,boolean)', 'public.lumen_authoring_access(uuid,text,integer)',
    'public.lumen_authoring_refund(uuid,text,integer)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
