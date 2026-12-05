-- Plans are administrator-owned. Confirmed accounts create an active Free
-- workspace through the authenticated distribution service; clients cannot
-- insert, update or promote their own workspace through the Data API.
alter table public.lumen_workspaces
  add column plan text not null default 'free' check (plan in ('free', 'pro')),
  add column pro_expires_at timestamptz,
  alter column license_status set default 'approved',
  alter column approved_at set default now();
comment on column public.lumen_workspaces.plan is 'Administrator-managed Free or Pro plan. New and existing workspaces default to Free.';
comment on column public.lumen_workspaces.pro_expires_at is 'Optional Pro end date. Null means no scheduled end. Expired Pro falls back to Free without affecting core production.';
comment on column public.lumen_workspaces.valid_until is 'Legacy whole-account access limit. Use pro_expires_at for commercial plan expiry.';

create table public.lumen_plan_events (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.lumen_workspaces(id) on delete cascade,
  old_plan text,
  new_plan text not null,
  old_pro_expires_at timestamptz,
  new_pro_expires_at timestamptz,
  changed_at timestamptz not null default now(),
  changed_by text not null default current_user
);
create index lumen_plan_events_workspace on public.lumen_plan_events(workspace_id, changed_at desc);
alter table public.lumen_plan_events enable row level security;
revoke all on public.lumen_plan_events from public, anon, authenticated;
grant all on public.lumen_plan_events to service_role;
create function public.lumen_record_plan_change() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    insert into public.lumen_plan_events(workspace_id,new_plan,new_pro_expires_at)
      values(new.id,new.plan,new.pro_expires_at);
  elsif old.plan is distinct from new.plan or old.pro_expires_at is distinct from new.pro_expires_at then
    insert into public.lumen_plan_events(workspace_id,old_plan,new_plan,old_pro_expires_at,new_pro_expires_at)
      values(new.id,old.plan,new.plan,old.pro_expires_at,new.pro_expires_at);
  end if;
  return new;
end $$;
revoke all on function public.lumen_record_plan_change() from public, anon, authenticated;
grant execute on function public.lumen_record_plan_change() to service_role;
create trigger lumen_workspace_plan_changed after insert or update of plan, pro_expires_at
  on public.lumen_workspaces for each row execute function public.lumen_record_plan_change();

create or replace function public.lumen_listening_access(p_device uuid, p_hash text, p_mint boolean default false)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  workspace uuid;
  w public.lumen_workspaces%rowtype;
  limits public.lumen_listening_limits%rowtype;
  stamp timestamptz := clock_timestamp();
begin
  select workspace_id into workspace from public.lumen_installations
    where id = p_device and secret_hash = p_hash and revoked_at is null;
  if workspace is null then return jsonb_build_object('status',403,'error','This computer activation is no longer valid. Sign in to continue.'); end if;
  -- Match activation/release lock order and serialize concurrent token requests.
  select * into w from public.lumen_workspaces where id = workspace for update;
  if not exists(select 1 from public.lumen_installations where id=p_device and secret_hash=p_hash and revoked_at is null)
    or w.license_status <> 'approved' or (w.valid_until is not null and w.valid_until <= stamp)
    then return jsonb_build_object('status',403,'error','Cloud listening requires an active workspace. Contact Lumen.'); end if;
  if w.plan <> 'pro' or (w.pro_expires_at is not null and w.pro_expires_at <= stamp)
    then return jsonb_build_object('status',402,'error','Lumen Listen requires Lumen Pro. View your plan in Settings → Account & billing.'); end if;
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
revoke all on function public.lumen_listening_access(uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.lumen_listening_access(uuid,text,boolean) to service_role;


-- Completed edits may be followed immediately by another action. Atomic hourly
-- and daily budgets still limit every request, including concurrent requests.
create or replace function public.lumen_authoring_access(p_device uuid,p_hash text,p_cost integer default 0)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  workspace uuid;
  w public.lumen_workspaces%rowtype;
  limits public.lumen_authoring_limits%rowtype;
  stamp timestamptz := clock_timestamp();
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
  if w.plan <> 'pro' or (w.pro_expires_at is not null and w.pro_expires_at <= stamp)
    then return jsonb_build_object('status',402,'error','AI writing and Create & Share require Lumen Pro. View your plan in Settings → Account & billing.'); end if;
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
  return jsonb_build_object('available',true);
end;
$$;
revoke all on function public.lumen_authoring_access(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.lumen_authoring_access(uuid,text,integer) to service_role;
