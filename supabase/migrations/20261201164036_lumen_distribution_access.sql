-- Distribution authority is separate from the older shared-preparation schema.
create table public.lumen_workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete restrict,
  name text not null check (char_length(name) between 1 and 80),
  location text not null default '' check (char_length(location) <= 120),
  license_status text not null default 'pending' check (license_status in ('pending','approved','suspended')),
  approved_at timestamptz,
  valid_until timestamptz,
  created_at timestamptz not null default now()
);
create table public.lumen_installations (
  id uuid primary key,
  workspace_id uuid not null references public.lumen_workspaces(id) on delete cascade,
  secret_hash text not null check (secret_hash ~ '^[a-f0-9]{64}$'),
  label text not null check (char_length(label) between 1 and 80),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  renewed_at timestamptz not null default now()
);
create unique index lumen_one_active_installation on public.lumen_installations(workspace_id) where revoked_at is null;
create index lumen_installations_workspace on public.lumen_installations(workspace_id);
create table public.lumen_releases (
  platform text not null check (platform in ('darwin','win32')),
  arch text not null check (arch in ('arm64','x64')),
  channel text not null default 'stable' check (channel in ('stable','beta')),
  version text not null check (version ~ '^\d+\.\d+\.\d+$'),
  minimum_version text not null check (minimum_version ~ '^\d+\.\d+\.\d+$'),
  download_url text not null check (download_url ~ '^https://'),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  notes text not null default '' check (char_length(notes) <= 4000),
  published_at timestamptz not null default now(),
  primary key (platform, arch, channel)
);
alter table public.lumen_workspaces enable row level security;
alter table public.lumen_installations enable row level security;
alter table public.lumen_releases enable row level security;
revoke all on public.lumen_workspaces, public.lumen_installations, public.lumen_releases from anon, authenticated;
grant select on public.lumen_workspaces to authenticated;
create policy lumen_workspace_owner_read on public.lumen_workspaces for select to authenticated using (owner_id = (select auth.uid()));
grant all on public.lumen_workspaces, public.lumen_installations, public.lumen_releases to service_role;

-- Only the authenticated Edge Function can register or bind a machine.
-- The row lock and unique index make concurrent activations deterministic.
create function public.lumen_activate(p_owner uuid, p_device uuid, p_hash text, p_label text)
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
    raise exception 'This workspace is activated on another computer. Contact Lumen to transfer it.';
  end if;
  insert into public.lumen_installations(id, workspace_id, secret_hash, label)
    values (p_device, w.id, p_hash, p_label)
    on conflict (id) do update set renewed_at = now()
    where lumen_installations.workspace_id = w.id and lumen_installations.secret_hash = p_hash and lumen_installations.revoked_at is null;
  if not found then raise exception 'This computer activation was revoked. Contact Lumen.'; end if;
  return to_jsonb(w);
end $$;
revoke all on function public.lumen_activate(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.lumen_activate(uuid, uuid, text, text) to service_role;

-- Vault holds the signing key. No signing material is part of this migration
-- or shipped with the app. The wrapper is service-role-only.
create function public.lumen_signing_key() returns text
language sql security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'lumen_license_ed25519_v1' limit 1
$$;
revoke all on function public.lumen_signing_key() from public, anon, authenticated;
grant execute on function public.lumen_signing_key() to service_role;
