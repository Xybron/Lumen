-- Counters only; never store submitted notes, lyrics, transcripts or results.
create table public.lumen_authoring_limits (
  workspace_id uuid primary key references public.lumen_workspaces(id) on delete cascade,
  hour_started_at timestamptz not null default now(), hour_units integer not null default 0,
  day_started_at timestamptz not null default now(), day_units integer not null default 0,
  last_started_at timestamptz
);
alter table public.lumen_authoring_limits enable row level security;
revoke all on public.lumen_authoring_limits from anon, authenticated;
grant all on public.lumen_authoring_limits to service_role;

create function public.lumen_authoring_access(p_device uuid,p_hash text,p_cost integer default 0)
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
  if p_cost=0 then return jsonb_build_object('available',true); end if;
  insert into public.lumen_authoring_limits(workspace_id) values(workspace) on conflict do nothing;
  select * into limits from public.lumen_authoring_limits where workspace_id=workspace for update;
  if limits.hour_started_at<=stamp-interval '1 hour' then limits.hour_started_at:=stamp;limits.hour_units:=0;end if;
  if limits.day_started_at<=stamp-interval '1 day' then limits.day_started_at:=stamp;limits.day_units:=0;end if;
  -- One cleanup = one unit; a long transcript recap = eight. Failed attempts
  -- count too, so retries cannot evade the shared workspace budget.
  if limits.last_started_at>stamp-interval '2 seconds' or limits.hour_units+p_cost>60 or limits.day_units+p_cost>240
    then return jsonb_build_object('status',429,'error','Your workspace has reached its authoring limit. Please wait before trying again.'); end if;
  update public.lumen_authoring_limits set hour_started_at=limits.hour_started_at,hour_units=limits.hour_units+p_cost,
    day_started_at=limits.day_started_at,day_units=limits.day_units+p_cost,last_started_at=stamp where workspace_id=workspace;
  return jsonb_build_object('available',true);
end;
$$;
revoke all on function public.lumen_authoring_access(uuid,text,integer) from public,anon,authenticated;
grant execute on function public.lumen_authoring_access(uuid,text,integer) to service_role;

-- Narrow, server-only access to one encrypted Vault secret; never a client RPC.
create function public.lumen_authoring_key() returns text
language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name='lumen_authoring_api_key_v1' limit 1;
$$;
revoke all on function public.lumen_authoring_key() from public,anon,authenticated;
grant execute on function public.lumen_authoring_key() to service_role;
