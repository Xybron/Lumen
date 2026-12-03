-- One bounded counter row per workspace; no audio, transcripts or credentials.
create table public.lumen_listening_limits (
  workspace_id uuid primary key references public.lumen_workspaces(id) on delete cascade,
  hour_started_at timestamptz not null default now(),
  hour_starts integer not null default 0,
  day_started_at timestamptz not null default now(),
  day_starts integer not null default 0,
  last_started_at timestamptz
);
alter table public.lumen_listening_limits enable row level security;
revoke all on public.lumen_listening_limits from anon, authenticated;
grant all on public.lumen_listening_limits to service_role;

-- Only the authenticated Edge Function may call this. Check server-side
-- approval on every request; an offline license alone cannot incur cloud use.
create function public.lumen_listening_access(p_device uuid, p_hash text, p_mint boolean default false)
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

-- Same encrypted server Vault used for the existing license signing key.
-- Neither the public API key nor authenticated app users can read this function.
create function public.lumen_listening_key() returns text
language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name='lumen_listening_api_key_v1' limit 1;
$$;
revoke all on function public.lumen_listening_key() from public, anon, authenticated;
grant execute on function public.lumen_listening_key() to service_role;
